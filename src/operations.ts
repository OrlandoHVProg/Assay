import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

type Trigger = 'manual' | 'daily' | 'weekly' | 'automatic';
type Status = 'running' | 'completed' | 'partial' | 'failed' | 'interrupted';
type Operation = {
  id: string;
  kind: string;
  trigger: Trigger;
  subjectId: string | null;
  groupId: string | null;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
  status: Status;
  runId: string | null;
  detail: string | null;
  previousStatus: string | null;
  sources: string[];
};
type Begin = Pick<Operation, 'kind' | 'trigger'> & Partial<Pick<Operation, 'subjectId' | 'groupId' | 'previousStatus' | 'sources'>>;
type Finish = { status: Exclude<Status, 'running'>; runId?: string; detail?: string };
type OperationRow = Omit<Operation, 'sources'> & { sources: string };
const fromRow = (row: OperationRow): Operation => ({ ...row, sources: JSON.parse(row.sources) as string[] });

const rowColumns = `id, kind, trigger, subject_id AS subjectId, group_id AS groupId,
  started_at AS startedAt, updated_at AS updatedAt, finished_at AS finishedAt,
  status, run_id AS runId, detail, previous_status AS previousStatus, sources`;

/** Durable work admission and results. Model charges carry these IDs in the independent ledger. */
export class OperationStore {
  private db: DatabaseSync;
  private now: () => number;

  constructor(db: DatabaseSync, now = Date.now) {
    this.db = db;
    this.now = now;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS assay_operations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        trigger TEXT NOT NULL,
        subject_id TEXT,
        group_id TEXT,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER,
        status TEXT NOT NULL,
        run_id TEXT,
        detail TEXT,
        previous_status TEXT,
        sources TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS assay_operations_history ON assay_operations(trigger, kind, started_at);
      CREATE INDEX IF NOT EXISTS assay_operations_status ON assay_operations(status);
      CREATE INDEX IF NOT EXISTS assay_operations_subject ON assay_operations(subject_id);
      CREATE INDEX IF NOT EXISTS assay_operations_run ON assay_operations(run_id);
    `);
  }

  begin(input: Begin): string {
    const id = randomUUID();
    const now = Math.trunc(this.now());
    this.db.prepare(`
      INSERT INTO assay_operations (id, kind, trigger, subject_id, group_id, started_at, updated_at, status, previous_status, sources)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)
    `).run(id, input.kind, input.trigger, input.subjectId ?? null, input.groupId ?? null, now, now, input.previousStatus ?? null, JSON.stringify(input.sources ?? []));
    return id;
  }

  progress(id: string, detail: string): void {
    this.db.prepare(`
      UPDATE assay_operations SET updated_at = MAX(started_at, ?), detail = ? WHERE id = ? AND status = 'running'
    `).run(Math.trunc(this.now()), detail.slice(0, 300), id);
  }

  linkPipelineRun(id: string, runId: string, sources: string[]): void {
    this.db.prepare(`
      UPDATE assay_operations SET updated_at = MAX(started_at, ?), run_id = ?, sources = ?
      WHERE id = ? AND status = 'running'
    `).run(Math.trunc(this.now()), runId, JSON.stringify(sources), id);
  }

  finish(id: string, input: Finish): void {
    const now = Math.trunc(this.now());
    this.db.prepare(`
      UPDATE assay_operations SET status = ?, updated_at = MAX(started_at, ?), finished_at = MAX(started_at, ?),
        run_id = COALESCE(?, run_id), detail = ? WHERE id = ? AND status = 'running'
    `).run(input.status, now, now, input.runId ?? null, input.detail?.slice(0, 300) ?? null, id);
  }

  interruptRunning(): Operation[] {
    const running = (this.db.prepare(`SELECT ${rowColumns} FROM assay_operations WHERE status = 'running'`).all() as OperationRow[]).map(fromRow);
    const now = Math.trunc(this.now());
    this.db.prepare(`
      UPDATE assay_operations SET status = 'interrupted', finished_at = MAX(started_at, ?)
      WHERE status = 'running'
    `).run(now);
    return running;
  }

  get(id: string): Operation | null {
    const row = this.db.prepare(`SELECT ${rowColumns} FROM assay_operations WHERE id = ?`).get(id) as OperationRow | undefined;
    return row ? fromRow(row) : null;
  }

  history(options: { kind?: string; trigger?: Trigger; subjectId?: string; status?: Status; limit?: number } = {}): Operation[] {
    const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 10)));
    return (this.db.prepare(`
      SELECT ${rowColumns} FROM assay_operations
      WHERE (? IS NULL OR kind = ?) AND (? IS NULL OR trigger = ?) AND (? IS NULL OR subject_id = ?)
        AND (? IS NULL OR status = ?)
      ORDER BY started_at DESC, rowid DESC LIMIT ?
    `).all(options.kind ?? null, options.kind ?? null, options.trigger ?? null, options.trigger ?? null,
      options.subjectId ?? null, options.subjectId ?? null, options.status ?? null, options.status ?? null, limit) as OperationRow[]).map(fromRow);
  }
}
