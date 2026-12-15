import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const maxBytes = 5 * 1024 * 1024;
const archives = 2;

/** Reopen the current file for each chunk so rotation also works on a running service. */
export function writeBackgroundLog(path, chunk, limit = maxBytes) {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  if (size > 0 && size + chunk.length > limit) {
    for (let older = archives; older >= 1; older--) {
      try { renameSync(older === 1 ? path : `${path}.${older - 1}`, `${path}.${older}`); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  appendFileSync(path, chunk, { mode: 0o600 });
  chmodSync(path, 0o600);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const directory = resolve(process.env.ASSAY_DATA_DIR || join(root, 'data'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(root, 'src/server.ts')], { stdio: ['ignore', 'pipe', 'pipe'] });
  for (const [stream, filename] of [[child.stdout, 'background.log'], [child.stderr, 'background-error.log']]) {
    let reported = false;
    stream.on('data', chunk => {
      try { writeBackgroundLog(join(directory, filename), chunk); }
      catch {
        if (!reported) console.error(`No se pudo escribir el registro ${filename}.`);
        reported = true;
      }
    });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('error', () => { console.error('No se pudo iniciar el proceso de Assay.'); process.exitCode = 1; });
  child.on('close', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
}
