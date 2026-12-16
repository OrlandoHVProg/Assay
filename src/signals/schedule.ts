import { randomUUID } from 'node:crypto';
import type { BudgetLedger } from '../budget.ts';
import { ClaudeError } from '../claude.ts';
import type { SignalStore } from './store.ts';
import type { SignalSource } from './types.ts';

export type Schedule = 'daily' | 'weekly';
const delays = [5, 15, 60].map(minutes => minutes * 60_000);

export type Pass = {
  group: string;
  schedule: Schedule;
  sources: SignalSource[];
  research: number;
  total: number;
  completed: number;
  pending: string[];
  current: string | null;
  attempt: number;
  state: 'running' | 'waiting' | 'partial' | 'complete';
  resumeAt: number | null;
  reason: 'connection' | 'restart' | 'billing' | 'stopped' | 'changed' | null;
};

export function newPass(schedule: Schedule, sources: SignalSource[], research: number, ids: string[], total: number): Pass {
  return { schedule, sources, research, total, completed: 0, pending: ids, current: null,
    group: randomUUID(), attempt: 0, state: 'running', resumeAt: null, reason: ids.length < total ? 'billing' : null };
}

export function canContinue(error: unknown): boolean {
  if (!(error instanceof ClaudeError)) return false;
  return error.code === 'not_sent' || error.code === 'uncertain_charge'
    || (error.code === 'preflight_failed' && (error.status == null || [408, 500, 502, 503, 504, 529].includes(error.status)));
}

/** The schedule owns a single durable work list. It can only shrink. Its
 * group, separate from the individual operation IDs, owns the capture cap. */
export class ScheduledSearches {
  private store: SignalStore;
  private ledger: BudgetLedger;
  private now: () => number;

  constructor(store: SignalStore, ledger: BudgetLedger, now: () => number) {
    this.store = store;
    this.ledger = ledger;
    this.now = now;
    for (const schedule of ['daily', 'weekly'] as const) {
      const pass = this.read(schedule);
      if (pass?.state === 'running') this.stop(pass, 'restart', true);
    }
  }

  read(schedule: Schedule): Pass | null {
    const saved = this.store.getSetting('schedule.pass.' + schedule);
    return saved ? JSON.parse(saved) as Pass : null;
  }

  save(pass: Pass) {
    this.store.setSetting('schedule.pass.' + pass.schedule, JSON.stringify(pass));
  }

  begin(pass: Pass) {
    if (pass.state === 'waiting') pass.attempt++;
    pass.state = 'running';
    pass.resumeAt = null;
    this.save(pass);
  }

  checkpoint(pass: Pass, id: string, step: 'start' | 'done' | 'failed') {
    if (step === 'start') pass.current = id;
    else {
      pass.pending = pass.pending.filter(niche => niche !== id);
      pass.current = null;
      if (step === 'done') pass.completed++;
    }
    this.save(pass);
  }

  stop(pass: Pass, reason: Pass['reason'], recoverable: boolean) {
    const id = pass.current;
    // A replay of this niche could repeat a paid web query or a batch that was
    // paid for immediately before a crash. Only untouched work is automatic.
    if (id && (reason === 'billing' || this.ledger.captureStarted(pass.group, id))) {
      pass.pending = pass.pending.filter(niche => niche !== id);
    }
    pass.current = null;
    pass.reason = reason;
    const delay = delays[pass.attempt];
    pass.resumeAt = recoverable && delay && pass.pending.length ? Math.trunc(this.now()) + delay : null;
    pass.state = pass.resumeAt ? 'waiting' : 'partial';
    this.save(pass);
  }

  finish(pass: Pass) {
    pass.state = pass.completed === pass.total ? 'complete' : 'partial';
    pass.resumeAt = null;
    if (pass.state === 'complete') pass.reason = null;
    this.save(pass);
  }

  /** Don't let an intervening manual search silently trigger the same work. */
  exclude(ids?: string[]) {
    for (const schedule of ['daily', 'weekly'] as const) {
      const pass = this.read(schedule);
      if (pass?.state !== 'waiting') continue;
      pass.pending = pass.pending.filter(id => ids && !ids.includes(id));
      if (!pass.pending.length) this.stop(pass, 'changed', false);
      else this.save(pass);
    }
  }

  coverage(schedule: Schedule) {
    const pass = this.read(schedule);
    if (!pass) return null;
    return { total: pass.total, completed: pass.completed, pending: pass.pending.length,
      interrupted: pass.total - pass.completed - pass.pending.length, state: pass.state,
      reason: pass.reason, attempt: pass.attempt, resumeAt: pass.resumeAt };
  }
}
