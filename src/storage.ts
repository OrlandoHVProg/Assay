import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * An independent SQLite lock file holds a write transaction for the lifetime of the app.
 * The OS releases its lock on exit, including a forced stop. Never use the data DB for this lock.
 */
export function acquireWriterLock(path: string): () => void {
  const lock = new DatabaseSync(path, { timeout: 0 });
  try {
    chmodSync(path, 0o600);
    lock.exec('BEGIN IMMEDIATE');
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === 5) throw new Error('Assay ya está abierto con este directorio de datos.');
    throw error;
  }
  return () => lock.close();
}

/** SQLite owns durable snapshots; callers may include saveWorld in their own transaction. */
export class Storage {
  db: DatabaseSync;

  constructor(path: string) {
    if (typeof path !== 'string' || path.trim() === '') {
      throw new Error('La ruta de almacenamiento no puede estar vacía.');
    }
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS world_snapshot (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          snapshot TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  loadWorld<T>(): T | null {
    const row = this.db.prepare('SELECT snapshot FROM world_snapshot WHERE id = 1').get();
    return row ? JSON.parse(row.snapshot as string) as T : null;
  }

  saveWorld(value: unknown): void {
    const snapshot = JSON.stringify(value);
    if (snapshot === undefined) throw new Error('El mundo debe ser un valor JSON válido.');
    this.db.prepare(`
      INSERT INTO world_snapshot (id, snapshot, updated_at) VALUES (1, ?, ?)
      ON CONFLICT (id) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at
    `).run(snapshot, new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}
