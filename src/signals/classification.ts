import { createHash } from 'node:crypto';
import { MODEL_PRICING } from '../claude.ts';
import { CLASSIFICATION_VERSION, CLASSIFY_BATCH_SIZE, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, classificationMaterial, classificationNiche } from './cluster.ts';
import { SignalInputError } from './types.ts';
import type { Cluster, Niche, Signal } from './types.ts';

// One local record for each decision. Keep the references rather than making
// another copy of the user's testimony. Absorbed IDs live on until a separation.
export const CLASSIFICATION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS signal_classifications (
    id INTEGER PRIMARY KEY,
    cluster_id TEXT NOT NULL, niche_id TEXT NOT NULL,
    source TEXT NOT NULL, phase TEXT NOT NULL,
    recorded_at INTEGER NOT NULL, version TEXT NOT NULL, model TEXT,
    input_hash TEXT NOT NULL, evidence_ids TEXT NOT NULL,
    concern TEXT, verdict TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signal_classifications_latest ON signal_classifications (cluster_id, source, id DESC);
`;

export type ClassificationScope = 'pending' | 'stale' | 'all';
/** Reject ambiguous legacy flags instead of interpreting them as a wider paid scope. */
export function classificationScope(options: {
  scope?: unknown; confirmAll?: unknown; includeInactive?: unknown; onlyPending?: unknown;
}): ClassificationScope {
  for (const key of ['onlyPending','confirmAll','includeInactive'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new SignalInputError(`«${key}» debe ser verdadero o falso.`);
    }
  }
  const scope = options.scope === undefined ? 'pending' : options.scope;
  if (scope !== 'pending' && scope !== 'stale' && scope !== 'all') throw new SignalInputError('Ámbito de reclasificación inválido.');
  if (options.onlyPending !== undefined && (options.onlyPending !== true || scope !== 'pending')) {
    throw new SignalInputError('«onlyPending» no concuerda con el ámbito de reclasificación.');
  }
  if (scope === 'all' && options.confirmAll !== true) throw new SignalInputError('Confirma que quieres reclasificar todos los problemas.');
  if (scope !== 'all' && options.confirmAll) throw new SignalInputError('La confirmación solo se admite al reclasificar todo.');
  if (scope !== 'all' && options.includeInactive) throw new SignalInputError('Los nichos inactivos solo se incluyen al revisar todos los problemas.');
  return scope;
}

export type ClassificationPhase = 'baseline' | 'group' | 'classify' | 'manual';
type Concern = 'uncertain' | 'conflict';
export type ClassificationReason = 'current' | 'manual' | 'pending' | 'evidence' | 'rules' | Concern;
export type ClassificationContext = { phase?: 'group' | 'classify'; signals?: readonly Signal[]; model?: string; niche?: Niche };

export function classificationInput(niche: Pick<Niche, 'name' | 'description'>,
  cluster: Pick<Cluster, 'id' | 'nicheId' | 'title' | 'problem'>, signals: readonly Signal[]) {
  const { payload, evidenceIds } = classificationMaterial(cluster, signals);
  // A second publication and a change of rank are not new instructions or new evidence.
  const sorted = (values: string[]) => values.map(value => value.normalize('NFKC').toLowerCase()).sort();
  const data = [payload.title, payload.description, sorted(payload.namedTools), sorted(payload.quotes)];
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  // A changed niche description is context for review, not new testimony.
  return { hash: hash(data) + '.' + hash(classificationNiche(niche)), evidenceIds };
}

/** These are review flags, not alternative verdicts. Only a clear mismatch
 * with the solver rules or explicit uncertainty should prompt a second look. */
export function classificationConcern(cluster: Pick<Cluster, 'nature' | 'solver' | 'natureReason'>): Concern | null {
  if (cluster.solver === 'third_party' && (cluster.nature === 'app_defect' || cluster.nature === 'pricing')) return 'conflict';
  const reason = cluster.natureReason.trim().toLowerCase();
  if (/^(?:acceso por comprobar|no queda claro|no se puede determinar|no hay evidencia suficiente|clasificación dudosa|faltan datos|uncertain|access not verified|access to verify|unclear|insufficient evidence|not enough evidence)\b/u.test(reason)) return 'uncertain';
  return null;
}

export type ReviewRow = {
  id: string; niche_id: string; enabled: number; nature_source: string | null;
  nature: string | null; solver: string | null; nature_attempts: number; classification_hash: string | null;
  decision: number | null; version: string | null; input_hash: string | null; phase: ClassificationPhase | null; concern: Concern | null;
};

export const REVIEW_ROWS = `SELECT c.id, c.niche_id, n.enabled, c.nature_source, c.nature, c.solver, c.nature_attempts, c.classification_hash,
  h.id AS decision, h.version, h.input_hash, h.phase, h.concern
  FROM signal_clusters c JOIN signal_niches n ON c.niche_id = n.id
  LEFT JOIN signal_classifications h ON h.id = (SELECT id FROM signal_classifications
    WHERE cluster_id = c.id AND source = COALESCE(c.nature_source,'model') ORDER BY id DESC LIMIT 1)`;

export function reviewReason(row: ReviewRow): ClassificationReason {
  if (row.nature_source === 'owner') return 'manual';
  if (!row.nature || !row.solver) return 'pending';
  if (row.input_hash && row.classification_hash !== row.input_hash) {
    return row.classification_hash?.split('.')[0] === row.input_hash.split('.')[0] ? 'rules' : 'evidence';
  }
  if (row.version && row.version !== CLASSIFICATION_VERSION) return 'rules';
  // A dedicated review consumes the flag. Even a persistent ambiguity cannot
  // generate the same paid call every day. It stays visible in the detail.
  if (row.concern && row.phase !== 'classify') return row.concern;
  return 'current';
}

export function matchesReview(row: ReviewRow, scope: ClassificationScope | 'automatic', maxAttempts: number) {
  const reason = reviewReason(row);
  if (reason === 'manual') return false;
  if (scope === 'all') return true;
  if (scope === 'pending') return reason === 'pending';
  if (scope === 'stale') return reason !== 'current' && reason !== 'pending';
  // No blanket paid migration on a prompt upgrade or on adoption of legacy
  // classifications. A user can inspect and request those explicitly.
  if (!row.enabled || row.nature_attempts >= maxAttempts) return false;
  if (reason === 'pending') {
    // Previously grouped without a solver? Give the dedicated classifier one
    // chance. Older incomplete answers are available in the manual queue.
    return !row.nature || row.phase === 'group' ||
      (!!row.input_hash && row.classification_hash?.split('.')[0] !== row.input_hash.split('.')[0]);
  }
  return reason === 'evidence' ||
    ((reason === 'uncertain' || reason === 'conflict') && row.phase === 'group');
}

const instructionTokens = Math.ceil(Buffer.byteLength(JSON.stringify([CLASSIFY_SYSTEM, CLASSIFY_SCHEMA])) / 3.5);
function estimate(perNiche: Map<string, number>, model: string) {
  if (!perNiche.size) return 0;
  if (!Object.hasOwn(MODEL_PRICING, model)) return null;
  const price = MODEL_PRICING[model];
  let batches = 0, items = 0;
  for (const n of perNiche.values()) { batches += Math.ceil(n / CLASSIFY_BATCH_SIZE); items += n; }
  // An indicative classification price, not a reservation. One short niche
  // context per batch, plus the excerpts and expected structured verdicts.
  const input = batches * (instructionTokens + 180) + items * 240;
  return Math.ceil(input * price.inputPerMillion + (items * 180) * price.outputPerMillion) / 1e6;
}

export function buildClassificationPlan(rows: ReviewRow[], model: string, lastRun: string) {
  const counts = { pending: 0, stale: 0, all: 0, inactive: 0, manual: 0 };
  const reasons = { evidence: 0, rules: 0, uncertain: 0, conflict: 0 };
  const scopes = { pending: new Map<string, number>(), stale: new Map<string, number>(),
    all: new Map<string, number>(), includingInactive: new Map<string, number>() };
  const token = createHash('sha256').update(JSON.stringify([CLASSIFICATION_VERSION, model, lastRun]));
  for (const row of rows) {
    const reason = reviewReason(row);
    const add = (name: keyof typeof scopes) => scopes[name].set(row.niche_id, (scopes[name].get(row.niche_id) ?? 0) + 1);
    // Bind approval to the inputs and verdicts, including changes with equal totals.
    token.update(JSON.stringify([row.id, row.niche_id, row.enabled, row.decision, row.classification_hash, reason]));
    if (reason === 'manual') { counts.manual++; continue; }
    add('includingInactive');
    if (!row.enabled) { counts.inactive++; continue; }
    counts.all++;
    add('all');
    if (reason === 'pending') { counts.pending++; add('pending'); }
    else if (reason !== 'current') { counts.stale++; reasons[reason]++; add('stale'); }
  }
  return { ...counts, reasons, version: CLASSIFICATION_VERSION, token: token.digest('hex'),
    estimates: { pending: estimate(scopes.pending,model), stale: estimate(scopes.stale,model),
      all: estimate(scopes.all,model), includingInactive: estimate(scopes.includingInactive,model) } };
}
