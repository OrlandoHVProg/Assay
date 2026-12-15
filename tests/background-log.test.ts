import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeBackgroundLog } from '../scripts/background-process.mjs';

test('el segundo plano rota sus registros y conserva dos copias privadas', () => {
  const directory = mkdtempSync(join(tmpdir(), 'assay-log-'));
  try {
    const path = join(directory, 'background.log');
    for (const content of ['aaaa', 'bbbb', 'cccc', 'dddd', 'e']) writeBackgroundLog(path, Buffer.from(content), 6);
    assert.deepEqual(readdirSync(directory).sort(), ['background.log', 'background.log.1', 'background.log.2']);
    assert.deepEqual(['', '.1', '.2'].map(suffix => readFileSync(path + suffix, 'utf8')), ['dddde', 'cccc', 'bbbb']);
    // Windows uses ACLs inherited from the user profile. The mode bits below are POSIX-only.
    if (process.platform !== 'win32') assert.ok(['', '.1', '.2'].every(suffix => (statSync(path + suffix).mode & 0o777) === 0o600));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
