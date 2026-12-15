// OpenCLI: a program installed on this machine that searches a site inside the owner's own Chrome, with the session
// that is open there. Assay only ever asks it for one thing, a Reddit search (the Reddit source in sources.ts fixes
// the two words of the command). This file is the plumbing: where the program is, how it is started and how its
// answer is read. What it prints is untrusted data: bounded, parsed defensively and never executed.
import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export type OpenCliRunOptions = { timeoutMs: number; maxBytes: number; signal?: AbortSignal };
/**
 * What one order left behind. `code` is the exit code, null when the process never ended on its own.
 * `failure` says why there is no usable output: the program is not there, it printed more than allowed,
 * or it could not be started at all.
 */
export type OpenCliRun = { code: number | null; stdout: string; stderr: string; timedOut: boolean; failure: 'missing' | 'overflow' | 'spawn' | null };
/** Starts the program with these arguments and waits for it. Never throws. Tests inject a stand-in. */
export type OpenCliExec = (file: string, args: readonly string[], options: OpenCliRunOptions) => Promise<OpenCliRun>;
/** `ok` with the rows of the answer, or the error the program reported: its code and its message, both cut to size. */
export type OpenCliAnswer = { ok: true; data: unknown[] } | { ok: false; code: string; message: string } | null;

// The only variables the program gets. It never sees the key of Claude nor anything else this process holds.
const PASSED_VARIABLES: readonly string[] = Object.freeze(['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR']);
const FALLBACK_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
// After the time limit the process gets a polite signal; if it is still there this much later, it is killed.
const KILL_GRACE_MS = 5000;
// Once the program has ended, what it printed is read for this long at most. A helper it left running may keep
// its output open for good; the output is then closed from this side.
const EXIT_DRAIN_MS = 1500;

/**
 * Where the program is expected: next to the node binary that runs Assay, which is where a global install puts
 * it. ASSAY_OPENCLI_PATH replaces it, for tests and unusual installs.
 */
export function openCliPath(environment: Record<string, string | undefined> = process.env): string {
  const given = environment.ASSAY_OPENCLI_PATH;
  return typeof given === 'string' && given.trim() ? given.trim() : join(dirname(process.execPath), 'opencli');
}

/** True when there is a file at that absolute path. A relative path never counts: the program runs from another folder. */
export function openCliInstalled(path: unknown): boolean {
  if (typeof path !== 'string' || !isAbsolute(path)) return false;
  try { return statSync(path).isFile(); } catch { return false; }
}

/**
 * The environment of the program. It is a Node script found through PATH, and the service runs with the short
 * PATH launchd gives it: the folder of this very node goes first.
 */
function childEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && (PASSED_VARIABLES.includes(name) || name.startsWith('OPENCLI_'))) environment[name] = value;
  }
  environment.PATH = [dirname(process.execPath), process.env.PATH || FALLBACK_PATH].join(delimiter);
  return environment;
}

/**
 * The real thing: one process, no shell, arguments as an array, a neutral working folder, a time limit and a bound
 * on what it may print. Refuses to start anything under the test runner: a test must never drive the owner's Chrome.
 */
export const runOpenCli: OpenCliExec = (file, args, options) => new Promise(resolve => {
  const nothing = (failure: OpenCliRun['failure']): OpenCliRun => ({ code: null, stdout: '', stderr: '', timedOut: false, failure });
  if (process.env.NODE_TEST_CONTEXT) { resolve(nothing('spawn')); return; }
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (work: () => void, milliseconds: number) => { const timer = setTimeout(work, milliseconds); timer.unref(); timers.push(timer); };
  try {
    const child = execFile(file, [...args], {
      cwd: tmpdir(), env: childEnvironment(), shell: false, windowsHide: true, encoding: 'utf8',
      timeout: options.timeoutMs, maxBuffer: options.maxBytes, ...(options.signal ? { signal: options.signal } : {}),
    }, (error, stdout, stderr) => {
      for (const timer of timers) clearTimeout(timer);
      const text = (value: unknown) => typeof value === 'string' ? value : '';
      if (!error) { resolve({ code: 0, stdout: text(stdout), stderr: text(stderr), timedOut: false, failure: null }); return; }
      const code: unknown = (error as { code?: unknown }).code;
      const overflow = code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      const aborted = error.name === 'AbortError';
      resolve({
        code: typeof code === 'number' ? code : null, stdout: text(stdout), stderr: text(stderr),
        timedOut: (error as { killed?: unknown }).killed === true && !overflow && !aborted,
        failure: code === 'ENOENT' ? 'missing' : overflow ? 'overflow' : aborted || typeof code === 'string' ? 'spawn' : null,
      });
    });
    child.stdin?.end();
    const closeOutput = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
    child.once('exit', () => later(closeOutput, EXIT_DRAIN_MS));
    later(() => {
      try { child.kill('SIGKILL'); } catch { /* Already gone. */ }
      closeOutput();
      // Whatever is left of it, the wait ends here: an order never holds a search for longer than this.
      later(() => resolve({ ...nothing(null), timedOut: true }), 1000);
    }, options.timeoutMs + KILL_GRACE_MS);
  } catch { resolve(nothing('spawn')); }
});

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function envelope(text: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(text);
    return record(data) && typeof data.ok === 'boolean' ? data : null;
  } catch { return null; }
}

/** The answer of the program inside whatever it printed: loose lines around it (an update notice) are skipped. */
function findEnvelope(output: string): Record<string, unknown> | null {
  const whole = envelope(output.trim());
  if (whole) return whole;
  const lines = output.split('\n');
  const starts = lines.flatMap((line, index) => line.trimStart().startsWith('{') ? [index] : []).slice(0, 4);
  const ends = lines.flatMap((line, index) => line.trimEnd().endsWith('}') ? [index] : []).slice(-4).reverse();
  for (const start of starts) {
    for (const end of ends) {
      if (end < start) continue;
      const found = envelope(lines.slice(start, end + 1).join('\n').trim());
      if (found) return found;
    }
  }
  return null;
}

/**
 * Reads `{"ok":true,"data":[…]}` or `{"ok":false,"error":{"code","message"}}` out of what the program printed.
 * Null when there is no such answer in it. The answer normally comes by stdout; stderr is only looked at when
 * stdout has none.
 */
export function parseOpenCliAnswer(stdout: unknown, stderr: unknown = ''): OpenCliAnswer {
  const found = (typeof stdout === 'string' ? findEnvelope(stdout) : null) ?? (typeof stderr === 'string' ? findEnvelope(stderr) : null);
  if (!found) return null;
  if (found.ok === true) return Array.isArray(found.data) ? { ok: true, data: found.data } : null;
  const error = record(found.error) ? found.error : {};
  const code = typeof error.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code.toUpperCase() : 'UNKNOWN';
  const message = typeof error.message === 'string' ? error.message.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return { ok: false, code, message };
}
