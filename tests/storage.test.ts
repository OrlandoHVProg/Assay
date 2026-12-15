import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Storage } from '../src/storage.ts';

test('persiste y reemplaza el mundo después de reabrir una ruta nueva', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-storage-'));
  const path = join(dir, 'nested', 'world.sqlite');
  try {
    const first = new Storage(path);
    assert.equal(first.loadWorld(), null);
    first.saveWorld({ clock: 60, residents: [{ name: 'Ada', energy: 0.25 }] });
    first.saveWorld({ clock: 120, residents: [{ name: 'Ada', energy: 0.5 }] });
    first.close();
    const second = new Storage(path);
    assert.deepEqual(second.loadWorld(), { clock: 120, residents: [{ name: 'Ada', energy: 0.5 }] });
    assert.equal(second.db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('un snapshot inválido conserva el snapshot anterior', () => {
  const storage = new Storage(':memory:');
  try {
    storage.saveWorld({ stable: true });
    assert.throws(() => storage.saveWorld(undefined), /JSON/);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.throws(() => storage.saveWorld(circular));
    assert.deepEqual(storage.loadWorld(), { stable: true });
  } finally {
    storage.close();
  }
});

test('guardar el mundo participa en una transacción del llamador sin anidarla', () => {
  const storage = new Storage(':memory:');
  try {
    storage.db.exec('BEGIN');
    storage.saveWorld({ temporary: true });
    storage.db.exec('ROLLBACK');
    assert.equal(storage.loadWorld(), null);
  } finally {
    storage.close();
  }
});
