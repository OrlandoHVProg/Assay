import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { BACKUP_KEEP, backupBeforeMigration, backupDatabase, pendingMigrations, pruneBackups } from '../src/backups.ts';
import { BudgetLedger } from '../src/budget.ts';
import { OperationStore } from '../src/operations.ts';
import { createApplication } from '../src/server.ts';
import { SignalStore } from '../src/signals/store.ts';
import { Storage } from '../src/storage.ts';

async function directory(t: any): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'ideas-backups-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

/** A database on the current schema, as the start leaves it. */
function currentDatabase(path: string): Storage {
  const storage = new Storage(path);
  new BudgetLedger(storage);
  new SignalStore(storage.db).seedDefaultNiches();
  new OperationStore(storage.db);
  return storage;
}

function copyAt(dir: string, name: string, minutesAgo: number, companions = false) {
  const when = new Date(Date.UTC(2026, 10, 16, 12) - minutesAgo * 60_000);
  for (const suffix of companions ? ['', '-wal', '-shm'] : ['']) {
    writeFileSync(join(dir, name + suffix), 'copia');
    utimesSync(join(dir, name + suffix), when, when);
  }
}

test('la poda conserva las cinco copias más recientes con sus -wal y -shm y no toca otros ficheros', async t => {
  const dir = await directory(t);
  for (let index = 0; index < 8; index++) copyAt(dir, `world-before-paso-${index}-2026-11-16.sqlite`, index * 10, index % 2 === 0);
  writeFileSync(join(dir, 'notas.txt'), 'no es una copia');
  writeFileSync(join(dir, 'otra-base.sqlite'), 'tampoco');
  const removed = pruneBackups(dir);
  assert.equal(BACKUP_KEEP, 5);
  assert.deepEqual(removed, ['world-before-paso-5-2026-11-16.sqlite', 'world-before-paso-6-2026-11-16.sqlite', 'world-before-paso-7-2026-11-16.sqlite']);
  assert.deepEqual(readdirSync(dir).sort(), [
    'notas.txt', 'otra-base.sqlite',
    'world-before-paso-0-2026-11-16.sqlite', 'world-before-paso-0-2026-11-16.sqlite-shm', 'world-before-paso-0-2026-11-16.sqlite-wal',
    'world-before-paso-1-2026-11-16.sqlite',
    'world-before-paso-2-2026-11-16.sqlite', 'world-before-paso-2-2026-11-16.sqlite-shm', 'world-before-paso-2-2026-11-16.sqlite-wal',
    'world-before-paso-3-2026-11-16.sqlite',
    'world-before-paso-4-2026-11-16.sqlite', 'world-before-paso-4-2026-11-16.sqlite-shm', 'world-before-paso-4-2026-11-16.sqlite-wal',
  ]);
  assert.deepEqual(pruneBackups(join(dir, 'no-existe')), []);
  assert.throws(() => pruneBackups(dir, 0), /al menos una copia/);
});

test('una copia es una base completa, solo legible por su dueño, con nombre único por día, y poda al terminar', async t => {
  const dir = await directory(t);
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  using database = storage.db;
  const backups = join(dir, 'backups');
  const now = () => new Date(2026, 10, 16, 10, 30).getTime();
  const first = backupDatabase(storage.db, backups, 'Reglas v4 · señal', { now });
  assert.equal(first.path, join(backups, 'world-before-reglas-v4-senal-2026-11-16.sqlite'));
  // Windows uses ACLs inherited from the user profile. The mode bits below are POSIX-only.
  if (process.platform !== 'win32') assert.equal(statSync(first.path).mode & 0o777, 0o600);
  const copy = new DatabaseSync(first.path, { readOnly: true });
  const niches = (db: DatabaseSync) => Number(db.prepare('SELECT COUNT(*) AS total FROM signal_niches').get()?.total);
  assert.equal(niches(copy), niches(storage.db));
  assert.ok(niches(copy) > 0);
  copy.close();
  assert.ok(!existsSync(`${first.path}-wal`));
  const second = backupDatabase(storage.db, backups, 'reglas v4 señal', { now });
  assert.equal(second.path, join(backups, 'world-before-reglas-v4-senal-2026-11-16-2.sqlite'));
  for (let index = 0; index < 5; index++) copyAt(backups, `world-before-viejo-${index}-2026-11-10.sqlite`, 60 * 24 * 6 + index);
  const third = backupDatabase(storage.db, backups, 'reinicio', { now });
  assert.equal(third.removed.length, 3);
  assert.equal(readdirSync(backups).length, 5);
  assert.ok(existsSync(first.path) && existsSync(second.path) && existsSync(third.path));
  assert.throws(() => backupDatabase(storage.db, backups, ' ·· '), /etiqueta/);
});

test('una base al día o nueva no tiene migraciones pendientes; a una antigua se le dice qué cambiará', async t => {
  const dir = await directory(t);
  const fresh = new DatabaseSync(':memory:');
  assert.deepEqual(pendingMigrations(fresh), []);
  fresh.close();
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  assert.deepEqual(pendingMigrations(storage.db), []);
  storage.db.exec('ALTER TABLE signal_clusters DROP COLUMN nature_reason; DROP TABLE signal_cluster_skips; DROP INDEX budget_requests_charge_cycle;');
  // Dropping a table drops its index too: both are announced.
  assert.deepEqual(pendingMigrations(storage.db).sort(), [
    'columna signal_clusters.nature_reason', 'tabla signal_cluster_skips',
    'índice budget_requests_charge_cycle', 'índice signal_cluster_skips_niche',
  ]);
  storage.db.close();
});

test('una tabla de señales con la lista de fuentes antigua se anuncia como reconstrucción', async t => {
  const dir = await directory(t);
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  using database = storage.db;
  const definition = String(storage.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'signal_raw_items'").get()?.sql);
  storage.db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  storage.db.exec(`ALTER TABLE signal_raw_items RENAME TO signal_raw_items_old; ${definition.replace(", 'stack_exchange'", '')};
    INSERT INTO signal_raw_items SELECT * FROM signal_raw_items_old; DROP TABLE signal_raw_items_old;`);
  assert.deepEqual(pendingMigrations(storage.db).filter(item => item.startsWith('reconstruir')), ['reconstruir signal_raw_items']);
});

test('el arranque copia la base antes de migrarla, poda, y no vuelve a copiar si ya está al día', async t => {
  const dir = await directory(t);
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  storage.db.exec('ALTER TABLE signal_clusters DROP COLUMN nature_reason');
  storage.db.close();
  const backups = join(dir, 'backups');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(backups);
  for (let index = 0; index < 5; index++) copyAt(backups, `world-before-viejo-${index}-2026-11-10.sqlite`, 60 * 24 * 6 + index, true);
  const logged: string[] = [];
  const log = t.mock.method(console, 'log', (message: string) => { logged.push(message); });
  const app = await createApplication({ dataDir: dir, tickEnabled: false });
  await app.close();
  log.mock.restore();
  const copies = readdirSync(backups).filter(name => name.endsWith('.sqlite'));
  assert.equal(copies.length, 5);
  const made = copies.find(name => name.startsWith('world-before-migracion-'));
  assert.ok(made, 'la copia de la migración está entre las cinco');
  assert.ok(!existsSync(join(backups, 'world-before-viejo-4-2026-11-10.sqlite-wal')));
  const before = new DatabaseSync(join(backups, made!), { readOnly: true });
  const columns = before.prepare('PRAGMA table_info(signal_clusters)').all().map(row => String(row.name));
  before.close();
  assert.ok(!columns.includes('nature_reason'), 'la copia es la base de antes de migrar');
  assert.match(logged.join('\n'), /Copia antes de migrar: .*world-before-migracion-.*columna signal_clusters\.nature_reason.*Se borraron 1 copias antiguas/s);
  const again = await createApplication({ dataDir: dir, tickEnabled: false });
  await again.close();
  assert.deepEqual(readdirSync(backups).filter(name => name.endsWith('.sqlite')).sort(), copies.sort());
  const migrated = new DatabaseSync(join(dir, 'world.sqlite'), { readOnly: true });
  assert.ok(migrated.prepare('PRAGMA table_info(signal_clusters)').all().some(row => row.name === 'nature_reason'));
  migrated.close();
});

test('si la copia previa a migrar falla, el arranque se detiene sin tocar la base', async t => {
  const dir = await directory(t);
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  storage.db.exec('ALTER TABLE signal_clusters DROP COLUMN nature_reason');
  storage.db.close();
  writeFileSync(join(dir, 'backups'), 'un fichero donde debería haber una carpeta');
  await assert.rejects(createApplication({ dataDir: dir, tickEnabled: false }), /No se pudo copiar la base antes de migrarla; no se ha cambiado nada/);
  const untouched = new DatabaseSync(join(dir, 'world.sqlite'), { readOnly: true });
  assert.ok(!untouched.prepare('PRAGMA table_info(signal_clusters)').all().some(row => row.name === 'nature_reason'));
  untouched.close();
  assert.equal(backupBeforeMigration(new DatabaseSync(':memory:'), join(dir, 'nada')), null);
});

test('npm run backup copia la base con su etiqueta y poda; sin base no hace nada', async t => {
  const dir = await directory(t);
  const run = promisify(execFile);
  const script = join(import.meta.dirname, '..', 'scripts', 'backup.mjs');
  const env = { ...process.env, ASSAY_DATA_DIR: dir };
  await assert.rejects(run(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'antes'], { env }), /No hay base que copiar/);
  const storage = currentDatabase(join(dir, 'world.sqlite'));
  using database = storage.db;
  const backups = join(dir, 'backups');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(backups);
  for (let index = 0; index < 6; index++) copyAt(backups, `world-before-viejo-${index}-2026-11-10.sqlite`, 60 * 24 * 6 + index);
  const { stdout } = await run(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'pause', 'turn'], { env });
  assert.match(stdout, /Copia: .*world-before-pause-turn-\d{4}-\d{2}-\d{2}\.sqlite/);
  assert.match(stdout, /Se borraron 2 copias antiguas \(se conservan las 5 más recientes\)/);
  assert.equal(readdirSync(backups).length, 5);
});
