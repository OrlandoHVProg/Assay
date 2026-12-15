// Manual copy of the database before a restart: `npm run backup -- <etiqueta>`. It can run while the service is
// up (VACUUM INTO reads a consistent snapshot) and, like the copy the start makes before a migration, it keeps only
// the five most recent copies in data/backups (src/backups.ts).
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { BACKUP_KEEP, backupDatabase } from '../src/backups.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(process.env.ASSAY_DATA_DIR || join(root, 'data'));
const database = join(dataDir, 'world.sqlite');
const label = process.argv.slice(2).join(' ').trim() || 'reinicio';

if (!existsSync(database)) {
  console.error(`No hay base que copiar en ${database}.`);
  process.exit(1);
}
const db = new DatabaseSync(database, { readOnly: true });
try {
  const { path, removed } = backupDatabase(db, join(dataDir, 'backups'), label);
  console.log(`Copia: ${path}`);
  console.log(removed.length
    ? `Se borraron ${removed.length} copias antiguas (se conservan las ${BACKUP_KEEP} más recientes):\n  ${removed.join('\n  ')}`
    : `No había copias que borrar (se conservan las ${BACKUP_KEEP} más recientes).`);
} catch (error) {
  console.error(`No se pudo copiar la base: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  db.close();
}
