import { AsyncLocalStorage } from 'node:async_hooks';
import type { Storage } from './storage.ts';

export type Category = 'life' | 'research' | 'margin';

type Reservation = { id: string; category: Category; maxUsd: number; model: string; purpose: string; trackDispatch?: boolean };
type Models = { lifeModel: string; researchModel: string };
export type OperationPhase = 'capture' | 'auto_research' | 'manual' | 'simulation';
export type OperationAccounting = {
  operationId: string;
  nicheId?: string;
  groupId?: string;
  phase: OperationPhase;
  capUsd?: number;
  researchFloorPercent?: number;
  firstRequestMaxUsd?: number;
};
export class BudgetAdmissionError extends Error {}
type Configuration = {
  limitUsd?: number;
  allocations?: { life: number; research: number; margin: number };
  cycleStart?: string;
  cycleEnd?: string;
  billingDay?: number | null;
  pilotEnabled?: boolean;
  pilotLimitUsd?: number;
  models?: Models;
};
type ConfigRow = {
  limit_micro: number;
  life_micro: number;
  research_micro: number;
  margin_micro: number;
  cycle_start: string | null;
  cycle_end: string | null;
  cycle_key: string | null;
  billing_day: number | null;
  pilot_enabled: number;
  pilot_micro: number;
  pilot_active_ms: number;
  life_model: string | null;
  research_model: string | null;
};
type RequestRow = {
  id: string;
  category: Category;
  max_micro: number;
  actual_micro: number | null;
  model: string;
  purpose: string;
  usage_json: string | null;
  status: 'reserved' | 'settled' | 'released';
  cycle_key: string;
  cycle_start: string;
  cycle_end: string;
  created_at: string;
  settled_at: string | null;
  under_reserved: number;
  charged_cycle_key: string | null;
  charge_attribution: 'origin' | 'current_conservative' | 'expired_conservative';
  charge_pending: number;
  is_pilot: number;
  operation_id: string | null;
  operation_group: string | null;
  operation_phase: OperationPhase | null;
  dispatch_state: 'unknown' | 'prepared' | 'dispatched';
  charged_cycle_start?: string | null;
  charged_cycle_end?: string | null;
};
type Totals = { spent: number; reserved: number };
type Exposure = { global: Totals; categories: Record<Category, Totals> };
type CategorySummary = {
  limitUsd: number;
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
  exhausted: boolean;
};

const MICRO = 1_000_000;
const PILOT_LIMIT_MS = 86_400_000;
const categories: Category[] = ['life', 'research', 'margin'];
const usd = (micro: number) => micro / MICRO;

function amount(value: number, label: string, roundUp: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label}: el importe debe ser finito y no negativo.`);
  }
  const scaled = value * MICRO;
  // The decimal input 0.000123 scales to 123.00000000000001 in IEEE 754.
  // Preserve exact microdollars and round conservatively only for finer inputs.
  const nearest = Math.round(scaled);
  const rounded = usd(nearest) === value ? nearest : roundUp ? Math.ceil(scaled) : Math.floor(scaled);
  if (!Number.isSafeInteger(rounded)) throw new Error(`${label}: el importe supera el rango permitido.`);
  return rounded;
}

function text(value: string, label: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`${label}: se requiere texto no vacío de hasta ${maxLength} caracteres.`);
  }
  return value;
}

function date(value: string, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    throw new Error(`${label}: fecha inválida; utiliza ISO 8601 con zona horaria o AAAA-MM-DD.`);
  }
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || calendar.getUTCFullYear() !== year ||
      calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new Error(`${label}: fecha inválida.`);
  }
  return new Date(milliseconds).toISOString();
}

function usageJson(value: Record<string, unknown>): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('El uso debe ser un objeto JSON. La reserva se conserva.');
  }
  try {
    const serialized = JSON.stringify(value);
    if (!serialized || serialized === 'null') throw new Error('Objeto de uso inválido.');
    return serialized;
  } catch {
    throw new Error('El uso debe poder serializarse a JSON. La reserva se conserva.');
  }
}

function storedUsage(value: string | null): Record<string, unknown> {
  if (value === null) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* Keep the original record and avoid including its contents in the error. */ }
  throw new Error('El uso guardado no es un objeto JSON válido. Se conserva el registro.');
}

type PendingObserverRelease = {
  actor: 'observer';
  reason: string;
  releasedAt: string;
  reconciliationStatus: 'unconfirmed';
};

function pendingObserverRelease(usage: Record<string, unknown>, releasedAt: string | null): PendingObserverRelease | null {
  const value = usage.observerRelease;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const marker = value as Record<string, unknown>;
  if (marker.actor !== 'observer' || marker.reconciliationStatus !== 'unconfirmed' ||
      typeof marker.reason !== 'string' || !marker.reason.trim() || marker.reason.length > 2000 ||
      typeof marker.releasedAt !== 'string' || marker.releasedAt !== releasedAt || !Number.isFinite(Date.parse(marker.releasedAt))) return null;
  return { actor: 'observer', reason: marker.reason, releasedAt: marker.releasedAt, reconciliationStatus: 'unconfirmed' };
}

/** Calendar-month boundaries use the same midnight UTC convention as date-only setup. */
function monthlyCycle(now: number, day: number): { cycle_start: string; cycle_end: string; cycle_key: string } {
  const instant = new Date(now);
  const year = instant.getUTCFullYear();
  let month = instant.getUTCMonth();
  const boundary = (offset: number) => {
    const lastDay = new Date(Date.UTC(year, offset + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, offset, Math.min(day, lastDay))).toISOString();
  };
  if (now < Date.parse(boundary(month))) month -= 1;
  const cycle_start = boundary(month);
  const cycle_end = boundary(month + 1);
  return { cycle_start, cycle_end, cycle_key: `${cycle_start}/${cycle_end}` };
}

/** All money is integer micro-USD; remote calls must happen only after reserve succeeds. */
export class BudgetLedger {
  private storage: Storage;
  private clock: () => number;
  private operation = new AsyncLocalStorage<OperationAccounting>();

  constructor(storage: Storage, options: { now?: () => number } = {}) {
    this.storage = storage;
    this.clock = options.now ?? Date.now;
    if (typeof this.clock !== 'function') throw new Error('El reloj del presupuesto debe ser una función.');
    this.atomic(() => {
      storage.db.exec(`
      CREATE TABLE IF NOT EXISTS budget_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        limit_micro INTEGER NOT NULL CHECK (limit_micro >= 0),
        life_micro INTEGER NOT NULL CHECK (life_micro >= 0),
        research_micro INTEGER NOT NULL CHECK (research_micro >= 0),
        margin_micro INTEGER NOT NULL CHECK (margin_micro >= 0),
        cycle_start TEXT,
        cycle_end TEXT,
        cycle_key TEXT,
        pilot_enabled INTEGER NOT NULL CHECK (pilot_enabled IN (0, 1)),
        pilot_micro INTEGER NOT NULL CHECK (pilot_micro >= 0),
        pilot_active_ms INTEGER NOT NULL DEFAULT 0 CHECK (pilot_active_ms >= 0)
      );
      INSERT OR IGNORE INTO budget_config
        (id, limit_micro, life_micro, research_micro, margin_micro, cycle_start, cycle_end, cycle_key, pilot_enabled, pilot_micro)
        VALUES (1, 85000000, 55000000, 20000000, 10000000, NULL, NULL, NULL, 1, 5000000);
      CREATE TABLE IF NOT EXISTS budget_cycles (
        cycle_key TEXT PRIMARY KEY,
        cycle_start TEXT NOT NULL,
        cycle_end TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS budget_requests (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('life', 'research', 'margin')),
        max_micro INTEGER NOT NULL CHECK (max_micro > 0),
        actual_micro INTEGER CHECK (actual_micro >= 0),
        model TEXT NOT NULL,
        purpose TEXT NOT NULL,
        usage_json TEXT,
        status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'released')),
        cycle_key TEXT NOT NULL REFERENCES budget_cycles(cycle_key),
        cycle_start TEXT NOT NULL,
        cycle_end TEXT NOT NULL,
        created_at TEXT NOT NULL,
        settled_at TEXT,
        under_reserved INTEGER NOT NULL DEFAULT 0 CHECK (under_reserved IN (0, 1)),
        charged_cycle_key TEXT REFERENCES budget_cycles(cycle_key),
        charge_attribution TEXT NOT NULL DEFAULT 'origin',
        charge_pending INTEGER NOT NULL DEFAULT 0 CHECK (charge_pending IN (0, 1)),
        is_pilot INTEGER NOT NULL DEFAULT 0 CHECK (is_pilot IN (0, 1))
      );
      CREATE INDEX IF NOT EXISTS budget_requests_cycle ON budget_requests(cycle_key, status);
      CREATE TABLE IF NOT EXISTS budget_pauses (
        cycle_key TEXT PRIMARY KEY REFERENCES budget_cycles(cycle_key),
        reason TEXT NOT NULL
      );
      `);
      // Upgrade the previous schema inside the same write transaction as initialization.
      // Historical settled rows had already been attributed to their origin cycle.
      const configColumns = new Set(storage.db.prepare('PRAGMA table_info(budget_config)').all().map(row => row.name));
      if (!configColumns.has('pilot_active_ms')) {
        storage.db.exec('ALTER TABLE budget_config ADD COLUMN pilot_active_ms INTEGER NOT NULL DEFAULT 0 CHECK (pilot_active_ms >= 0)');
      }
      if (!configColumns.has('billing_day')) {
        storage.db.exec('ALTER TABLE budget_config ADD COLUMN billing_day INTEGER CHECK (billing_day BETWEEN 1 AND 31)');
      }
      if (!configColumns.has('life_model')) storage.db.exec('ALTER TABLE budget_config ADD COLUMN life_model TEXT');
      if (!configColumns.has('research_model')) storage.db.exec('ALTER TABLE budget_config ADD COLUMN research_model TEXT');
      const columns = new Set(storage.db.prepare('PRAGMA table_info(budget_requests)').all().map(row => row.name));
      if (!columns.has('charged_cycle_key')) {
        storage.db.exec('ALTER TABLE budget_requests ADD COLUMN charged_cycle_key TEXT REFERENCES budget_cycles(cycle_key)');
      }
      if (!columns.has('charge_attribution')) {
        storage.db.exec("ALTER TABLE budget_requests ADD COLUMN charge_attribution TEXT NOT NULL DEFAULT 'origin'");
      }
      if (!columns.has('charge_pending')) {
        storage.db.exec('ALTER TABLE budget_requests ADD COLUMN charge_pending INTEGER NOT NULL DEFAULT 0 CHECK (charge_pending IN (0, 1))');
      }
      if (!columns.has('is_pilot')) {
        // Older ledgers did not retain admission mode. Count historic life activity
        // conservatively instead of granting another initial experiment budget.
        storage.db.exec(`
          ALTER TABLE budget_requests ADD COLUMN is_pilot INTEGER NOT NULL DEFAULT 0 CHECK (is_pilot IN (0, 1));
          UPDATE budget_requests SET is_pilot = 1 WHERE category = 'life';
        `);
      }
      if (!columns.has('operation_id')) storage.db.exec('ALTER TABLE budget_requests ADD COLUMN operation_id TEXT');
      if (!columns.has('operation_group')) storage.db.exec('ALTER TABLE budget_requests ADD COLUMN operation_group TEXT');
      if (!columns.has('operation_phase')) storage.db.exec('ALTER TABLE budget_requests ADD COLUMN operation_phase TEXT');
      if (!columns.has('capture_niche')) storage.db.exec('ALTER TABLE budget_requests ADD COLUMN capture_niche TEXT');
      if (!columns.has('dispatch_state')) storage.db.exec("ALTER TABLE budget_requests ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'unknown'");
      storage.db.exec(`
        UPDATE budget_requests SET charged_cycle_key = cycle_key WHERE status = 'settled' AND charged_cycle_key IS NULL;
        CREATE INDEX IF NOT EXISTS budget_requests_charge_cycle ON budget_requests(charged_cycle_key, status);
        CREATE INDEX IF NOT EXISTS budget_requests_operation ON budget_requests(operation_id);
        CREATE INDEX IF NOT EXISTS budget_requests_group_phase ON budget_requests(operation_group, operation_phase);
        CREATE INDEX IF NOT EXISTS budget_capture_pending ON budget_requests(status) WHERE operation_phase = 'capture' AND status <> 'settled';
      `);
    });
  }

  private atomic<T>(operation: () => T): T {
    const db = this.storage.db;
    // Refuse nesting: never accidentally commit or roll back a caller's transaction.
    if (db.isTransaction) throw new Error('El presupuesto requiere su propia transacción; ya hay una transacción abierta.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  private config(): ConfigRow {
    return this.storage.db.prepare('SELECT * FROM budget_config WHERE id = 1').get() as ConfigRow;
  }

  private instant(): number {
    const value = this.clock();
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) {
      throw new Error('El reloj del presupuesto devolvió una fecha inválida.');
    }
    return value;
  }

  /** Called only under our write transaction; concurrent workers share one renewal. */
  private renewMonthlyCycle(now: number): ConfigRow {
    const current = this.config();
    if (current.billing_day === null || (current.cycle_end && now < Date.parse(current.cycle_end))) {
      this.attributePendingCharges(current, now);
      return current;
    }
    const next = { ...current, ...monthlyCycle(now, current.billing_day) };
    // A clock correction must never reopen a historic cycle or erase current spending.
    if (current.cycle_end && next.cycle_start < current.cycle_end) return current;
    this.storage.db.prepare('INSERT OR IGNORE INTO budget_cycles VALUES (?, ?, ?)')
      .run(next.cycle_key, next.cycle_start, next.cycle_end);
    this.storage.db.prepare('UPDATE budget_config SET cycle_start = ?, cycle_end = ?, cycle_key = ? WHERE id = 1')
      .run(next.cycle_start, next.cycle_end, next.cycle_key);
    this.attributePendingCharges(next, now);
    return next;
  }

  /** Carry unmatched charges into the first valid period, once, without changing their origin. */
  private attributePendingCharges(config: ConfigRow, now: number): void {
    if (this.cycleBlock(config, now) !== null) return;
    const changed = this.storage.db.prepare(`
      UPDATE budget_requests SET charged_cycle_key = ?, charge_pending = 0
      WHERE status = 'settled' AND charge_pending = 1
    `).run(config.cycle_key).changes;
    if (!changed) return;
    const overrun = this.storage.db.prepare(`
      SELECT id FROM budget_requests WHERE charged_cycle_key = ? AND under_reserved = 1 LIMIT 1
    `).get(config.cycle_key);
    if (overrun) this.storage.db.prepare('INSERT OR IGNORE INTO budget_pauses (cycle_key, reason) VALUES (?, ?)')
      .run(config.cycle_key, `Sobrecoste pendiente de conciliar en ${overrun.id}.`);
  }

  private cycleBlock(config: ConfigRow, now: number): string | null {
    if (!config.cycle_key || !config.cycle_start || !config.cycle_end) {
      return 'Configura las fechas del ciclo de facturación antes de realizar peticiones reales.';
    }
    if (now < Date.parse(config.cycle_start)) return 'El ciclo todavía no se ha iniciado; no está activo.';
    if (now >= Date.parse(config.cycle_end)) return 'El ciclo ha vencido; configura un ciclo activo antes de realizar peticiones reales.';
    return null;
  }

  private exposure(config: ConfigRow): Exposure {
    const result: Exposure = {
      global: { spent: 0, reserved: 0 },
      categories: { life: { spent: 0, reserved: 0 }, research: { spent: 0, reserved: 0 }, margin: { spent: 0, reserved: 0 } },
    };
    const rows = this.storage.db.prepare(`
      SELECT category,
        COALESCE(SUM(CASE WHEN status = 'settled' AND (charged_cycle_key = ? OR charge_pending = 1) THEN actual_micro ELSE 0 END), 0) AS spent,
        COALESCE(SUM(CASE WHEN status = 'reserved' THEN max_micro ELSE 0 END), 0) AS reserved
      FROM budget_requests WHERE status = 'reserved' OR charged_cycle_key = ? OR charge_pending = 1 GROUP BY category
    `).all(config.cycle_key, config.cycle_key) as Array<{ category: Category; spent: number; reserved: number }>;
    for (const row of rows) {
      result.categories[row.category] = { spent: row.spent, reserved: row.reserved };
      result.global.spent += row.spent;
      result.global.reserved += row.reserved;
    }
    return result;
  }

  private pauseReason(config: ConfigRow): string | null {
    if (!config.cycle_key) return null;
    const row = this.storage.db.prepare('SELECT reason FROM budget_pauses WHERE cycle_key = ?').get(config.cycle_key);
    return row ? row.reason as string : null;
  }

  private pilotExposure(): Totals {
    return this.storage.db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN status = 'settled' THEN actual_micro ELSE 0 END), 0) AS spent,
        COALESCE(SUM(CASE WHEN status = 'reserved' THEN max_micro ELSE 0 END), 0) AS reserved
      FROM budget_requests WHERE is_pilot = 1
    `).get() as Totals;
  }

  /** Real active wall time only; sleeping and disabled-pilot time are not added. */
  recordPilotActiveMs(ms: number): void {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || !Number.isSafeInteger(Math.ceil(ms))) {
      throw new Error('La duración del tiempo activo debe ser finita, no negativa y estar dentro del rango permitido.');
    }
    this.atomic(() => {
      const config = this.config();
      if (!config.pilot_enabled) return;
      const total = config.pilot_active_ms + Math.ceil(ms);
      if (!Number.isSafeInteger(total)) throw new Error('El tiempo activo acumulado supera el rango permitido.');
      this.storage.db.prepare('UPDATE budget_config SET pilot_active_ms = ? WHERE id = 1').run(total);
    });
  }

  withOperation<T>(scope: OperationAccounting, operation: () => T): T {
    return this.operation.run(scope, operation);
  }

  withCaptureNiche<T>(nicheId: string, operation: () => T): T {
    const scope = this.operation.getStore();
    if (!scope || scope.phase !== 'capture') throw new Error('Falta el encargo de captación.');
    return this.withOperation({ ...scope, nicheId }, operation);
  }

  /** A crash can land between settling a response and saving its results. */
  captureStarted(group: string, nicheId: string): boolean {
    return !!this.storage.db.prepare(`SELECT 1 FROM budget_requests WHERE operation_group = ? AND operation_phase = 'capture'
      AND capture_niche = ? AND (status <> 'released' OR usage_json IS NOT NULL) LIMIT 1`).get(group, nicheId);
  }

  /** A manual release frees budget but is not a verified zero charge. Older
   * reservations only recorded the niche name in the first-party purpose. */
  unresolvedCaptures(niches: readonly {id: string; name: string}[]): Set<string> {
    const blocked = new Set<string>();
    for (const row of this.storage.db.prepare(`SELECT capture_niche, purpose FROM budget_requests
      WHERE operation_phase = 'capture' AND status <> 'settled' AND ((status = 'reserved' AND
        NOT EXISTS (SELECT 1 FROM assay_operations o WHERE o.id=operation_id AND o.status='running'))
        OR (status = 'released' AND json_valid(usage_json)
        AND json_extract(usage_json, '$.observerRelease.reconciliationStatus') = 'unconfirmed'))`).all()) {
      if (row.capture_niche) blocked.add(String(row.capture_niche));
      else for (const niche of niches) {
        if (String(row.purpose).endsWith('(' + niche.name.slice(0, 80) + ')')) blocked.add(niche.id);
      }
    }
    return blocked;
  }

  /** Consumption and outstanding holds for one job, or for every job of a scheduled pass. */
  operationCost(id: string) {
    const rows = this.storage.db.prepare(`
      SELECT operation_phase AS phase,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN actual_micro ELSE 0 END), 0) AS spent,
        COALESCE(SUM(CASE WHEN status = 'reserved' THEN max_micro ELSE 0 END), 0) AS reserved
      FROM budget_requests WHERE operation_id = ? OR operation_group = ? GROUP BY operation_phase
    `).all(id, id) as Array<Totals & { phase: OperationPhase }>;
    const totals = (spent: number, reserved: number) => ({ knownUsd: usd(spent), reservedUsd: usd(reserved) });
    return { ...totals(rows.reduce((sum, row) => sum + row.spent, 0), rows.reduce((sum, row) => sum + row.reserved, 0)),
      byPhase: Object.fromEntries(rows.map(row => [row.phase, totals(row.spent, row.reserved)])) };
  }

  /** Card-only operations across cycles. Shared capture and pre-attribution charges stay outside this total. */
  subjectCost(subjectId: string) {
    const rows = this.storage.db.prepare(`
      SELECT operation.kind AS stage, COUNT(*) AS calls,
        SUM(CASE WHEN request.status = 'settled' THEN request.actual_micro ELSE 0 END) AS spent,
        SUM(CASE WHEN request.status = 'reserved' THEN request.max_micro ELSE 0 END) AS reserved,
        SUM(CASE WHEN request.status = 'released' AND json_valid(request.usage_json)
          THEN CASE WHEN json_extract(request.usage_json, '$.observerRelease.reconciliationStatus') = 'unconfirmed'
            THEN request.max_micro ELSE 0 END ELSE 0 END) AS unconfirmed
      FROM assay_operations operation JOIN budget_requests request ON request.operation_id = operation.id
      WHERE operation.subject_id = ?
      GROUP BY operation.kind
    `).all(subjectId) as Array<Totals & { stage: string; calls: number; unconfirmed: number }>;
    const totals = (spent: number, reserved: number, unconfirmed: number, calls: number) => ({
      knownUsd: usd(spent), reservedUsd: usd(reserved), unconfirmedUsd: usd(unconfirmed), requestCount: calls,
    });
    const sum = (field: 'spent' | 'reserved' | 'unconfirmed' | 'calls') => rows.reduce((total, row) => total + row[field], 0);
    return {
      ...totals(sum('spent'), sum('reserved'), sum('unconfirmed'), sum('calls')),
      byStage: Object.fromEntries(rows.map(row => [row.stage, totals(row.spent, row.reserved, row.unconfirmed, row.calls)])),
      scope: 'attributed_stages' as const, excludesSharedCapture: true, excludesUnlinkedHistory: true,
    };
  }

  reserve(input: Reservation): void {
    text(input.id, 'Identificador', 200);
    text(input.model, 'Modelo', 256);
    text(input.purpose, 'Propósito', 2000);
    if (!categories.includes(input.category)) throw new Error('Categoría de presupuesto inválida.');
    const maximum = amount(input.maxUsd, 'Reserva', true);
    if (maximum <= 0) throw new Error('La reserva debe tener un importe positivo.');
    const scope = this.operation.getStore();
    this.atomic(() => {
      const now = this.instant();
      const config = this.renewMonthlyCycle(now);
      const cycleBlock = this.cycleBlock(config, now);
      if (cycleBlock) throw new Error(cycleBlock);
      const existing = this.storage.db.prepare('SELECT * FROM budget_requests WHERE id = ?').get(input.id) as RequestRow | undefined;
      if (existing) {
        if (existing.category !== input.category || existing.max_micro !== maximum ||
            existing.model !== input.model || existing.purpose !== input.purpose) {
          throw new Error('El identificador ya existe con una petición distinta.');
        }
        return;
      }
      const pause = this.pauseReason(config);
      if (pause) throw new Error(`Presupuesto pausado: ${pause}`);
      const exposure = this.exposure(config);
      const total = exposure.global.spent + exposure.global.reserved;
      if (maximum > config.limit_micro - total) throw new Error('El presupuesto global no permite esta reserva.');
      const category = exposure.categories[input.category];
      const categoryLimit = config[`${input.category}_micro`];
      if (maximum > categoryLimit - category.spent - category.reserved) {
        throw new Error(`La categoría ${input.category} no permite esta reserva.`);
      }
      if (scope) {
        if (scope.phase !== 'simulation' && config.pilot_enabled) {
          throw new BudgetAdmissionError('El piloto está activo. Pausa el trabajo programado o desactiva el piloto para continuar.');
        }
        const group = scope.groupId ?? scope.operationId;
        if (scope.firstRequestMaxUsd !== undefined && !this.storage.db.prepare('SELECT 1 FROM budget_requests WHERE operation_id = ? LIMIT 1').get(scope.operationId)
          && maximum > amount(scope.firstRequestMaxUsd, 'Reserva confirmada', true)) {
          throw new BudgetAdmissionError('La reserva ha cambiado. Calcula el coste de nuevo antes de confirmar.');
        }
        if (scope.capUsd !== undefined) {
          const used = this.storage.db.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN max_micro WHEN status = 'settled' THEN actual_micro
              WHEN status = 'released' AND json_valid(usage_json) AND json_extract(usage_json, '$.observerRelease.reconciliationStatus') = 'unconfirmed'
              THEN max_micro ELSE 0 END), 0) AS total
            FROM budget_requests WHERE operation_group = ? AND operation_phase = ?
          `).get(group, scope.phase) as { total: number };
          if (maximum > amount(scope.capUsd, 'Tope de la ejecución', false) - used.total) {
            throw new BudgetAdmissionError(`La próxima reserva no cabe en el tope de ${scope.capUsd.toFixed(2).replace('.', ',')} USD de captación.`);
          }
        }
        if (input.category === 'research' && scope.researchFloorPercent !== undefined) {
          const floor = Math.ceil(config.research_micro * scope.researchFloorPercent / 100);
          if (maximum > config.research_micro - exposure.categories.research.spent - exposure.categories.research.reserved - floor) {
            throw new BudgetAdmissionError(`La próxima llamada usaría parte de la reserva de ${usd(floor).toFixed(2).replace('.', ',')} USD para investigación manual.`);
          }
        }
      }
      const isPilot = Boolean(config.pilot_enabled) && input.category === 'life';
      if (isPilot) {
        if (config.pilot_active_ms >= PILOT_LIMIT_MS) throw new Error('El piloto ha agotado sus 24 horas de tiempo activo.');
        const pilot = this.pilotExposure();
        if (maximum > config.pilot_micro - pilot.spent - pilot.reserved) {
          throw new Error('El presupuesto acumulado del piloto no permite esta reserva.');
        }
      }
      this.storage.db.prepare(`
        INSERT INTO budget_requests
        (id, category, max_micro, actual_micro, model, purpose, usage_json, status, cycle_key, cycle_start, cycle_end, created_at, is_pilot,
          operation_id, operation_group, operation_phase, dispatch_state, capture_niche)
        VALUES (?, ?, ?, NULL, ?, ?, NULL, 'reserved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(input.id, input.category, maximum, input.model, input.purpose, config.cycle_key,
        config.cycle_start, config.cycle_end, new Date(now).toISOString(), isPilot ? 1 : 0,
        scope?.operationId ?? null, scope?.groupId ?? scope?.operationId ?? null, scope?.phase ?? null,
        input.trackDispatch ? 'prepared' : 'unknown', scope?.nicheId ?? null);
    });
  }

  /** Stamp dispatch durably immediately before the transport is invoked. */
  markDispatched(id: string): void {
    this.atomic(() => {
      const marked = this.storage.db.prepare("UPDATE budget_requests SET dispatch_state = 'dispatched' WHERE id = ? AND status = 'reserved' AND dispatch_state = 'prepared'").run(id);
      if (!marked.changes) throw new Error('No se pudo registrar el envío de la petición.');
    });
  }

  /** The only writer has restarted. Preserve possible charges for reconciliation and release only proven unsent calls. */
  recoverInterrupted(): void {
    this.atomic(() => {
      const now = new Date(this.instant()).toISOString();
      this.storage.db.prepare("UPDATE budget_requests SET status = 'released', settled_at = ? WHERE status = 'reserved' AND dispatch_state = 'prepared'").run(now);
      const rows = this.storage.db.prepare("SELECT id, model, usage_json FROM budget_requests WHERE status = 'reserved'").all() as Array<Pick<RequestRow, 'id' | 'model' | 'usage_json'>>;
      const update = this.storage.db.prepare("UPDATE budget_requests SET usage_json = ? WHERE id = ? AND status = 'reserved'");
      for (const row of rows) {
        let usage: Record<string, unknown> = {};
        try { usage = storedUsage(row.usage_json); } catch { usage = { malformedPreviousUsage: true }; }
        const receipt = usage.providerReceipt as Record<string, unknown> | undefined;
        if (typeof receipt?.cause === 'string' && receipt.cause !== 'response_headers') continue;
        update.run(usageJson({ ...usage, providerReceipt: { ...receipt, model: row.model, cause: 'interrupted' } }), row.id);
      }
    });
  }

  /** Retain sanitized provider metadata for later reconciliation of an open reserve. */
  recordProviderReceipt(id: string, receipt: Record<string, unknown>): void {
    text(id, 'Identificador', 200);
    const usage = `{"providerReceipt":${usageJson(receipt)}}`;
    this.atomic(() => {
      const request = this.storage.db.prepare('SELECT status FROM budget_requests WHERE id = ?').get(id);
      if (!request) throw new Error('La petición no existe; no se puede registrar su recibo.');
      if (request.status !== 'reserved') return;
      this.storage.db.prepare("UPDATE budget_requests SET usage_json = ? WHERE id = ? AND status = 'reserved'")
        .run(usage, id);
    });
  }

  recordProviderHeader(id: string, receipt: { requestId: string; httpStatus: number; model: string }): void {
    this.recordProviderReceipt(id, { ...receipt, cause: 'response_headers' });
  }

  settle(id: string, result: { actualUsd: number; usage: Record<string, unknown> }): void {
    text(id, 'Identificador', 200);
    const actual = amount(result.actualUsd, 'Coste real', true);
    let usage = usageJson(result.usage);
    this.atomic(() => {
      const request = this.storage.db.prepare('SELECT * FROM budget_requests WHERE id = ?').get(id) as RequestRow | undefined;
      if (!request) throw new Error('La petición no existe; no se puede liquidar.');
      if (request.status === 'settled') {
        if (request.actual_micro !== actual) throw new Error('La petición ya está liquidada con otro coste real.');
        return;
      }
      const previousUsage = request.status === 'released' ? storedUsage(request.usage_json) : null;
      const manualRelease = previousUsage ? pendingObserverRelease(previousUsage, request.settled_at) : null;
      if (request.status === 'released' && (!manualRelease || request.actual_micro !== null)) {
        throw new Error('La petición fue liberada sin un cargo pendiente de conciliación; no se puede liquidar.');
      }
      const now = this.instant();
      const settledAt = new Date(now).toISOString();
      if (previousUsage && manualRelease) {
        usage = usageJson({
          ...previousUsage,
          ...storedUsage(usage),
          ...(Object.hasOwn(previousUsage, 'providerReceipt') ? { providerReceipt: previousUsage.providerReceipt } : {}),
          observerRelease: { ...manualRelease, reconciliationStatus: 'confirmed', reconciledAt: settledAt },
        });
      }
      const config = this.renewMonthlyCycle(now);
      // The provider's billing attribution is unknown. A late settlement consumes
      // the current configured cycle instead of silently freeing all carried exposure.
      const chargePending = this.cycleBlock(config, now) !== null;
      const chargedCycle = config.cycle_key ?? request.cycle_key;
      const attribution = chargePending ? 'expired_conservative' :
        chargedCycle === request.cycle_key ? 'origin' : 'current_conservative';
      const underReserved = actual > request.max_micro;
      this.storage.db.prepare(`
        UPDATE budget_requests SET actual_micro = ?, usage_json = ?, status = 'settled', settled_at = ?, under_reserved = ?,
          charged_cycle_key = ?, charge_attribution = ?, charge_pending = ? WHERE id = ?
      `).run(actual, usage, settledAt, underReserved ? 1 : 0,
        chargedCycle, attribution, chargePending ? 1 : 0, id);
      if (underReserved) {
        const reason = `Sobrecoste en ${id}: el coste real (${usd(actual)} USD) supera la reserva (${usd(request.max_micro)} USD).`;
        const statement = this.storage.db.prepare('INSERT OR IGNORE INTO budget_pauses (cycle_key, reason) VALUES (?, ?)');
        statement.run(request.cycle_key, reason);
        if (config.cycle_key && config.cycle_key !== request.cycle_key) statement.run(config.cycle_key, reason);
      }
    });
  }

  /** Release only when a local preflight error proves that no provider request was sent. */
  release(id: string): void {
    text(id, 'Identificador', 200);
    this.atomic(() => {
      const request = this.storage.db.prepare('SELECT status FROM budget_requests WHERE id = ?').get(id);
      if (!request) throw new Error('La petición no existe; no se puede liberar.');
      if (request.status !== 'reserved') return;
      this.storage.db.prepare("UPDATE budget_requests SET status = 'released', settled_at = ? WHERE id = ?")
        .run(new Date(this.instant()).toISOString(), id);
    });
  }

  /** Remove the hold at the observer's request while retaining a possible later charge. */
  releaseByObserver(id: string, reason: string): void {
    text(id, 'Identificador', 200);
    const explanation = text(reason, 'Motivo de liberación', 2000).trim();
    this.atomic(() => {
      const request = this.storage.db.prepare('SELECT status, actual_micro, usage_json, settled_at FROM budget_requests WHERE id = ?')
        .get(id) as Pick<RequestRow, 'status' | 'actual_micro' | 'usage_json' | 'settled_at'> | undefined;
      if (!request) throw new Error('La petición no existe; no se puede liberar.');
      if (request.status === 'settled') throw new Error('La petición ya está liquidada.');
      const previousUsage = storedUsage(request.usage_json);
      if (request.status === 'released') {
        if (request.actual_micro === null && pendingObserverRelease(previousUsage, request.settled_at)) return;
        throw new Error('La petición ya fue liberada.');
      }
      if (request.actual_micro !== null) throw new Error('La reserva contiene un coste real; no se puede liberar manualmente.');
      const releasedAt = new Date(this.instant()).toISOString();
      const usage = usageJson({
        ...previousUsage,
        observerRelease: { actor: 'observer', reason: explanation, releasedAt, reconciliationStatus: 'unconfirmed' },
      });
      this.storage.db.prepare("UPDATE budget_requests SET status = 'released', settled_at = ?, usage_json = ? WHERE id = ? AND status = 'reserved'")
        .run(releasedAt, usage, id);
    });
  }

  /** Settle a stopped call against an amount explicitly verified in the provider's records. */
  reconcile(id: string, actualUsd: number, reason: string): void {
    const pending = this.uncertainReservations(id)[0] ?? this.unconfirmedReleases(id)[0];
    if (!pending) throw new Error('No hay una reserva conciliable con ese identificador.');
    const row = this.storage.db.prepare('SELECT usage_json FROM budget_requests WHERE id = ?').get(id) as Pick<RequestRow, 'usage_json'>;
    this.settle(id, { actualUsd, usage: { ...storedUsage(row.usage_json),
      observerReconciliation: { reason: text(reason, 'Motivo de conciliación', 500), reconciledAt: new Date(this.instant()).toISOString() } } });
  }

  /** In-flight requests with response headers are not eligible for observer reconciliation. */
  uncertainReservations(id?: string) {
    return this.pendingCosts('reserved', id);
  }

  /** Observer releases no longer hold funds but may still receive a verified charge. */
  unconfirmedReleases(id?: string) {
    return this.pendingCosts('released', id);
  }

  private pendingCosts(status: 'reserved' | 'released', id?: string) {
    const rows = this.storage.db.prepare(`
      SELECT * FROM budget_requests WHERE status = ? AND actual_micro IS NULL AND usage_json IS NOT NULL
        AND (? IS NULL OR id = ?)
        AND CASE WHEN json_valid(usage_json) THEN
          COALESCE(json_extract(usage_json, '$.providerReceipt.cause'), '') <> 'response_headers'
          AND CASE WHEN status = 'reserved' THEN json_type(usage_json, '$.providerReceipt') = 'object'
            ELSE json_extract(usage_json, '$.observerRelease.reconciliationStatus') = 'unconfirmed' END
        ELSE 0 END
      ORDER BY created_at DESC, rowid DESC LIMIT 100
    `).all(status, id ?? null, id ?? null) as RequestRow[];
    return rows.flatMap(row => {
      let usage;
      try { usage = storedUsage(row.usage_json); } catch { return []; }
      if (status === 'released' && !pendingObserverRelease(usage, row.settled_at)) return [];
      const receipt = usage.providerReceipt;
      const { cause, requestId } = (receipt && typeof receipt === 'object' && !Array.isArray(receipt) ? receipt : {}) as Record<string, unknown>;
      if (cause === 'response_headers') return [];
      return [{
        id: row.id, category: row.category, model: row.model, purpose: row.purpose, maxUsd: usd(row.max_micro),
        cycleStart: row.cycle_start, cycleEnd: row.cycle_end, released: status === 'released',
        cause: typeof cause === 'string' ? cause.slice(0, 60) : 'unknown', createdAt: row.created_at,
        requestId: typeof requestId === 'string' && /^req_[a-zA-Z0-9]{1,96}$/.test(requestId) ? requestId : null,
      }];
    });
  }

  models(): Models | null {
    const { life_model: lifeModel, research_model: researchModel } = this.config();
    return lifeModel && researchModel ? { lifeModel, researchModel } : null;
  }

  configure(options: Configuration, beforeCommit?: () => void): void {
    this.atomic(() => {
      const now = this.instant();
      const old = this.renewMonthlyCycle(now);
      const next = { ...old };
      if (options.limitUsd !== undefined) next.limit_micro = amount(options.limitUsd, 'Límite global', false);
      if (options.allocations !== undefined) {
        for (const category of categories) next[`${category}_micro`] = amount(options.allocations[category], `Asignación ${category}`, false);
      }
      if (options.pilotEnabled !== undefined) {
        if (typeof options.pilotEnabled !== 'boolean') throw new Error('La opción de piloto debe ser verdadera o falsa.');
        next.pilot_enabled = options.pilotEnabled ? 1 : 0;
      }
      if (options.pilotLimitUsd !== undefined) next.pilot_micro = amount(options.pilotLimitUsd, 'Límite del piloto', false);
      if (options.models) {
        next.life_model = text(options.models.lifeModel, 'Modelo de vida', 256);
        next.research_model = text(options.models.researchModel, 'Modelo de investigación', 256);
      }
      if (next.life_micro + next.research_micro + next.margin_micro > next.limit_micro) {
        throw new Error('La distribución de asignaciones no puede superar el límite global.');
      }
      const fixedDates = options.cycleStart !== undefined || options.cycleEnd !== undefined;
      if (options.billingDay !== undefined && options.billingDay !== null) {
        if (!Number.isInteger(options.billingDay) || options.billingDay < 1 || options.billingDay > 31) {
          throw new Error('El día de renovación debe ser un número entero entre 1 y 31.');
        }
        if (fixedDates) throw new Error('Elige renovación mensual o fechas fijas, no ambas opciones.');
        const monthly = monthlyCycle(now, options.billingDay);
        if (old.cycle_key && monthly.cycle_key !== old.cycle_key && monthly.cycle_start < old.cycle_end!) {
          throw new Error('El día mensual no coincide con el ciclo actual; no se permite reiniciar gasto con fechas solapadas.');
        }
        Object.assign(next, monthly, { billing_day: options.billingDay });
      } else if (options.billingDay === null) next.billing_day = null;
      if (fixedDates) {
        next.billing_day = null;
        if (options.cycleStart !== undefined) next.cycle_start = date(options.cycleStart, 'Inicio del ciclo');
        if (options.cycleEnd !== undefined) next.cycle_end = date(options.cycleEnd, 'Fin del ciclo');
      }
      if (Boolean(next.cycle_start) !== Boolean(next.cycle_end)) {
        throw new Error('Debes proporcionar las fechas de inicio y fin del ciclo juntas.');
      }
      if (next.cycle_start && next.cycle_end) {
        if (next.cycle_end <= next.cycle_start) throw new Error('La fecha final debe ser posterior a la fecha inicial.');
        next.cycle_key = `${next.cycle_start}/${next.cycle_end}`;
        if (old.cycle_key && next.cycle_key !== old.cycle_key && next.cycle_start < old.cycle_end!) {
          throw new Error('Un ciclo nuevo debe comenzar después del ciclo actual; no se permite reiniciar gasto con fechas solapadas.');
        }
      }
      const exposure = this.exposure(next);
      if (exposure.global.spent + exposure.global.reserved > next.limit_micro) {
        throw new Error('El límite global no puede quedar por debajo de gastos y reservas comprometidas.');
      }
      for (const category of categories) {
        const obligation = exposure.categories[category];
        if (obligation.spent + obligation.reserved > next[`${category}_micro`]) {
          throw new Error(`La asignación ${category} no puede quedar por debajo de gastos y reservas comprometidas.`);
        }
      }
      const pilot = this.pilotExposure();
      if ((next.pilot_enabled || options.pilotLimitUsd !== undefined) && pilot.spent + pilot.reserved > next.pilot_micro) {
        throw new Error('El límite del piloto no puede quedar por debajo de gastos y reservas acumuladas del experimento.');
      }
      if (next.cycle_key) {
        this.storage.db.prepare('INSERT OR IGNORE INTO budget_cycles VALUES (?, ?, ?)')
          .run(next.cycle_key, next.cycle_start, next.cycle_end);
      }
      this.attributePendingCharges(next, now);
      this.storage.db.prepare(`
        UPDATE budget_config SET limit_micro = ?, life_micro = ?, research_micro = ?, margin_micro = ?,
          cycle_start = ?, cycle_end = ?, cycle_key = ?, pilot_enabled = ?, pilot_micro = ?, billing_day = ?,
          life_model = ?, research_model = ? WHERE id = 1
      `).run(next.limit_micro, next.life_micro, next.research_micro, next.margin_micro,
        next.cycle_start, next.cycle_end, next.cycle_key, next.pilot_enabled, next.pilot_micro, next.billing_day,
        next.life_model, next.research_model);
      beforeCommit?.();
    });
  }

  summary() {
    // Renewal and exposure share one transaction so workers cannot produce a mixed snapshot.
    return this.atomic(() => {
      const now = this.instant();
      const config = this.renewMonthlyCycle(now);
      const exposure = this.exposure(config);
      const categorySummary = {} as Record<Category, CategorySummary>;
      const makeSummary = (limit: number, totals: Totals): CategorySummary => ({
        limitUsd: usd(limit), spentUsd: usd(totals.spent), reservedUsd: usd(totals.reserved),
        remainingUsd: usd(Math.max(0, limit - totals.spent - totals.reserved)),
        exhausted: totals.spent + totals.reserved >= limit,
      });
      for (const category of categories) categorySummary[category] = makeSummary(config[`${category}_micro`], exposure.categories[category]);
      const global = makeSummary(config.limit_micro, exposure.global);
      const pilot = makeSummary(config.pilot_micro, this.pilotExposure());
      const pilotTimeExhausted = config.pilot_active_ms >= PILOT_LIMIT_MS;
      const pause = this.pauseReason(config);
      const configured = Boolean(config.cycle_key);
      const cycleBlock = this.cycleBlock(config, now);
      const blockedReason = cycleBlock ?? pause ??
        (global.exhausted ? 'Presupuesto global agotado.' : null);
      const recent = this.storage.db.prepare(`
        SELECT r.*, c.cycle_start AS charged_cycle_start, c.cycle_end AS charged_cycle_end
        FROM budget_requests r LEFT JOIN budget_cycles c ON c.cycle_key = r.charged_cycle_key
        ORDER BY r.created_at DESC, r.rowid DESC LIMIT 50
      `).all() as RequestRow[];
      return {
        ...global,
        exhausted: global.exhausted || Boolean(pause),
        configured,
        cycleActive: configured && cycleBlock === null,
        cycleStart: config.cycle_start,
        cycleEnd: config.cycle_end,
        billingDay: config.billing_day,
        paused: Boolean(pause),
        blockedReason,
        categories: categorySummary,
        pilot: {
          enabled: Boolean(config.pilot_enabled), ...pilot,
          exhausted: pilot.exhausted || pilotTimeExhausted,
          activeMs: config.pilot_active_ms,
          limitMs: PILOT_LIMIT_MS,
          timeExhausted: pilotTimeExhausted,
        },
        recentRequests: recent.map(request => ({
          id: request.id,
          category: request.category,
          model: request.model,
          purpose: request.purpose,
          status: request.status,
          maxUsd: usd(request.max_micro),
          reservedUsd: request.status === 'reserved' ? usd(request.max_micro) : 0,
          actualUsd: request.actual_micro === null ? null : usd(request.actual_micro),
          usage: request.usage_json === null ? null : JSON.parse(request.usage_json) as Record<string, unknown>,
          cycleStart: request.cycle_start,
          cycleEnd: request.cycle_end,
          originCycleStart: request.cycle_start,
          originCycleEnd: request.cycle_end,
          chargedCycleStart: request.charged_cycle_start ?? null,
          chargedCycleEnd: request.charged_cycle_end ?? null,
          chargeAttribution: request.status === 'settled' ? request.charge_attribution : null,
          chargePending: Boolean(request.charge_pending),
          isPilot: Boolean(request.is_pilot),
          operationId: request.operation_id,
          operationGroup: request.operation_group,
          operationPhase: request.operation_phase,
          createdAt: request.created_at,
          settledAt: request.settled_at,
          underReserved: Boolean(request.under_reserved),
        })),
      };
    });
  }
}
