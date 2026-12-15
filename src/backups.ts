// Copies of the database before it changes. Before this module they were made by hand before each deploy and
// never pruned (239 MB and some 26 copies on 2026-11-16). Now the start makes one itself when a migration is
// about to change the schema, `npm run backup -- <etiqueta>` makes the manual one before a restart, and both
// keep only the BACKUP_KEEP most recent copies.
//
// A copy is `VACUUM INTO`: one consistent file, without -wal or -shm, that can be taken while the service runs.
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { BudgetLedger } from './budget.ts';
import { outdatedSourceTables, SignalStore } from './signals/store.ts';
import { Storage } from './storage.ts';
import { OperationStore } from './operations.ts';

/** Copies kept in data/backups. Decided by the owner on 2026-11-16. */
export const BACKUP_KEEP = 5;
const BACKUP_FILE = /^world-before-.+\.sqlite$/;
const COMPANIONS = ['-wal', '-shm', '-journal'];

/** `world-before-<label>-<date>`: the label as a lowercase slug, the date as the local day. */
function backupName(label: string, now: number): string {
  const slug = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!slug) throw new Error('La copia necesita una etiqueta con letras o números.');
  const day = new Date(now);
  const date = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
  return `world-before-${slug}-${date}`;
}

/**
 * Deletes every copy but the `keep` most recent, by modification time, with its -wal and -shm. Only files named
 * like a copy are touched. Returns the names of the copies removed.
 */
export function pruneBackups(directory: string, keep = BACKUP_KEEP): string[] {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error('Hay que conservar al menos una copia.');
  if (!existsSync(directory)) return [];
  const copies = readdirSync(directory).filter(name => BACKUP_FILE.test(name))
    .map(name => ({ name, mtime: statSync(join(directory, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  const removed = copies.slice(keep).map(copy => copy.name);
  for (const name of removed) {
    for (const suffix of ['', ...COMPANIONS]) rmSync(join(directory, name + suffix), { force: true });
  }
  return removed;
}

/**
 * Copies the open database into `directory` as world-before-<label>-<date>.sqlite (with -2, -3… if that name is
 * taken), readable only by its owner, and then prunes the directory.
 */
export function backupDatabase(db: DatabaseSync, directory: string, label: string, options: { now?: () => number; keep?: number } = {}):
  { path: string; removed: string[] } {
  const base = backupName(label, (options.now ?? Date.now)());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let path = join(directory, `${base}.sqlite`);
  for (let suffix = 2; existsSync(path); suffix++) path = join(directory, `${base}-${suffix}.sqlite`);
  db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
  chmodSync(path, 0o600);
  return { path, removed: pruneBackups(directory, options.keep) };
}

function tableNames(db: DatabaseSync): Set<string> {
  return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(row => String(row.name)));
}

function indexNames(db: DatabaseSync): Set<string> {
  return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all().map(row => String(row.name)));
}

function columnNames(db: DatabaseSync, table: string): Set<string> {
  return new Set(db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all().map(row => String(row.name)));
}

/**
 * What opening the stores would change in `db`, without changing it: tables, columns and indexes a fresh database
 * has and this one lacks, and signal tables whose source CHECK must be rebuilt. The reference is the schema the
 * current code creates in memory, so a new migration is detected without listing it here. Empty for a database on
 * the current schema, and for a new one, which holds nothing to protect.
 */
export function pendingMigrations(db: DatabaseSync): string[] {
  const reference = new Storage(':memory:');
  try {
    new BudgetLedger(reference);
    new SignalStore(reference.db);
    new OperationStore(reference.db);
    const tables = tableNames(db);
    const expected = [...tableNames(reference.db)];
    if (!expected.some(table => table !== 'world_snapshot' && tables.has(table))) return [];
    const pending: string[] = [];
    for (const table of expected) {
      if (!tables.has(table)) { pending.push(`tabla ${table}`); continue; }
      const present = columnNames(db, table);
      for (const column of columnNames(reference.db, table)) if (!present.has(column)) pending.push(`columna ${table}.${column}`);
    }
    const indexes = indexNames(db);
    for (const index of indexNames(reference.db)) if (!indexes.has(index)) pending.push(`índice ${index}`);
    for (const table of outdatedSourceTables(db)) pending.push(`reconstruir ${table}`);
    return pending;
  } finally {
    reference.db.close();
  }
}

/**
 * The first step of every start: if the stores are about to migrate this database, copy it first and prune.
 * Returns null when nothing is pending.
 */
export function backupBeforeMigration(db: DatabaseSync, directory: string, options: { now?: () => number; keep?: number } = {}):
  { path: string; pending: string[]; removed: string[] } | null {
  const pending = pendingMigrations(db);
  if (!pending.length) return null;
  return { ...backupDatabase(db, directory, 'migracion', options), pending };
}
