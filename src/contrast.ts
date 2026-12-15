import { conflictingTest, interviewRound } from '../public/validation.js';
import { randomUUID } from 'node:crypto';
import { isRealSignal } from './opportunities.ts';
import { isCurrentApproval, visibleReport } from './panel-state.ts';
import type { DismissalComparison, Opportunity } from './simulation/types.ts';

type Submission = Record<string, unknown>;

/** Update both ends within one engine draft. Links have no effect on either dossier's lifecycle. */
export function setRelated(cards: Opportunity[], id: string, body: Submission): void {
  const { targetId, linked } = body;
  if (typeof linked !== 'boolean' || typeof targetId !== 'string' || id === targetId)
    throw new Error('Selecciona otra ficha para relacionarla.');
  const current = cards.find(card => card.id === id);
  const target = cards.find(card => card.id === targetId);
  if (!current || !isRealSignal(current) || (target && !isRealSignal(target)))
    throw new Error('Solo puedes relacionar fichas de señales reales.');
  // A target may have disappeared after a merge. Its reference can still be removed.
  if (!target && (linked || !current.relatedIds?.includes(targetId))) throw new Error('La otra ficha ya no está disponible.');
  const update = (card: Opportunity, otherId: string) => {
    const ids = new Set(card.relatedIds);
    if (linked) ids.add(otherId);
    else ids.delete(otherId);
    if (ids.size) card.relatedIds = [...ids];
    else delete card.relatedIds;
  };
  update(current, targetId);
  if (target) update(target, id);
}

/** Match the dossier shown when opening the form, including changes while the clock is paused. */
export function contrastVersion(card: Opportunity): string {
  return JSON.stringify([card.status, card.signalsUpdatedAt, card.researchRevision,
    card.interviewReview?.reviewedAt, Array.isArray(card.reviewHistory) ? card.reviewHistory.length : 0,
    card.contrastTests?.at(-1)?.id, card.interviewNotes?.at(-1)?.id, card.signalEvidence?.map(item => item.id),
    card.dismissedAt, card.newSignalsSinceDismissal, card.dismissalComparison?.id, card.dismissalReason,
    card.contrastReviews?.at(-1)?.id, card.interviewDecisions?.at(-1)?.id, card.findings?.at(-1)?.id]);
}

function field(value: unknown, label: string, limit: number, required = false): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > limit)
    throw new Error(`Revisa el campo «${label}». Admite hasta ${limit} caracteres.`);
  return value.trim();
}

function source(value: unknown): string {
  const raw = field(value, 'Enlace de la prueba', 2048);
  if (!raw) return '';
  const url = URL.parse(raw);
  if (!url || !/^https?:\/\//i.test(raw) || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Introduce un enlace HTTP o HTTPS sin credenciales.');
  return url.href;
}

/** Purely local append. These records never count towards the external evidence threshold. */
export function observationPatch(card: Opportunity, action: string, body: Submission, now: number): Partial<Opportunity> {
  if (!isRealSignal(card)) throw new Error('Elige una ficha de señal real.');
  if (action !== 'dismissal-comparison' && (card.status === 'dismissed' || card.resolved))
    throw new Error('Reabre la ficha antes de registrar resultados.');
  if (card.status === 'researching') throw new Error('Espera a que termine la investigación en curso.');
  if (body.version !== contrastVersion(card)) throw new Error('La ficha cambió. Vuelve a abrir el formulario para revisar los datos antes de guardar.');
  const record = { id: randomUUID(), createdAt: now, researchRevision: card.researchRevision,
    evidenceIds: (card.signalEvidence ?? []).map(item => item.id) };

  if (action === 'dismissal-comparison') {
    const count = card.newSignalsSinceDismissal;
    if (card.status !== 'dismissed' || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1)
      throw new Error('Solo se puede comparar un descarte que haya recibido señales nuevas.');
    const { outcome, referenceId } = body;
    if (outcome !== 'contradicts' && outcome !== 'confirms' && outcome !== 'inconclusive')
      throw new Error('Indica cómo afectan las señales al motivo del descarte.');
    const quote = card.signalEvidence?.find(item => item.id === referenceId && item.quote);
    if (referenceId !== undefined && referenceId !== '' && !quote) throw new Error('Elige una cita de esta ficha.');
    const dismissalComparison: DismissalComparison = {
      ...record, outcome, note: field(body.note, 'Motivo de la comparación', 1200, true),
      reason: typeof card.dismissalReason === 'string' ? card.dismissalReason : '',
      dismissedAt: typeof card.dismissedAt === 'number' ? card.dismissedAt : undefined,
      signalsUpdatedAt: typeof card.signalsUpdatedAt === 'number' ? card.signalsUpdatedAt : undefined,
      newSignalsSinceDismissal: count,
      ...(quote ? { reference: { id: quote.id, quote: quote.quote, url: quote.url } } : {}),
    };
    return { dismissalComparison, dismissalComparisons: [...(card.dismissalComparisons ?? []), dismissalComparison] };
  }

  if (action === 'finding') {
    const { dimension, outcome, quoteId } = body;
    if (typeof dimension !== 'string' || !['cost','payment','access','distribution','solo'].includes(dimension))
      throw new Error('Elige qué has comprobado.');
    if (outcome !== 'positive' && outcome !== 'negative' && outcome !== 'uncertain')
      throw new Error('Indica si el resultado apoya la propuesta.');
    if (quoteId !== undefined && quoteId !== '' && (typeof quoteId !== 'string' || !card.signalEvidence?.some(item => item.id === quoteId)))
      throw new Error('Elige una cita de esta ficha.');
    const note = field(body.note, 'Observación', 900, true);
    if (dimension === 'payment' && outcome === 'positive' && body.paid !== 'yes')
      throw new Error('Para acreditar un pago hace falta una transacción observada.');
    return { findings: [...(card.findings ?? []), {
      ...record, dimension, outcome, note, ...(typeof quoteId === 'string' && quoteId && { quoteId }),
    }] };
  }
  if (action === 'contrast-review') {
    const test = conflictingTest(card);
    if (!test || test.id !== body.testId) throw new Error('Revisa la prueba que contradice al informe.');
    return { contrastReviews: [...(card.contrastReviews ?? []), {
      ...record, testId: test.id, note: field(body.note, 'Por qué se mantiene el criterio', 1200, true),
    }] };
  }
  if (action === 'contrast') {
    const { outcome } = body;
    if (outcome !== 'covered' && outcome !== 'gap' && outcome !== 'inconclusive' && outcome !== 'waiting')
      throw new Error('Selecciona el resultado de la prueba o define qué falta.');
    const performed = outcome !== 'waiting';
    const researchQuestion = field(body.researchQuestion ?? card.researchQuestion, 'Pregunta para investigar', 500);
    return {
      researchQuestion,
      contrastTests: [...(card.contrastTests ?? []), {
        ...record, outcome, researchQuestion,
        ...(performed && body.sameTask === 'yes' && (card.research?.decisiveEvidence as { criterion?: string } | undefined)?.criterion && !card.reviewRequired
          && visibleReport(card)?.assessment === 'supported' ? { sameTask: true } : {}),
        tool: field(body.tool, 'Alternativa', 140, performed),
        criterion: field(body.criterion, performed ? 'Criterio' : 'Condición de espera', 500, true),
        context: field(body.context, 'Condiciones de la prueba', 240),
        note: field(body.note, 'Observación', 1200, performed),
        sourceUrl: source(body.sourceUrl),
      }],
    };
  }

  if (action !== 'interview-notes' && action !== 'interview-decision') throw new Error('Registro desconocido.');
  const approval = card.interviewReview;
  if (!approval || !isCurrentApproval(card)) throw new Error('Hace falta una aprobación vigente para registrar conversaciones.');
  // Keep the approved task's provenance on each conversation and final decision.
  record.evidenceIds = [...approval.evidenceIds];
  const round = interviewRound(card);
  if (action === 'interview-decision') {
    const { outcome } = body;
    if (round.notes.size !== 5) throw new Error('Registra primero las cinco conversaciones.');
    if (outcome !== 'continue' && outcome !== 'stop' && outcome !== 'reframe')
      throw new Error('Elige si continuar, reformular o parar.');
    return { interviewDecisions: [...(card.interviewDecisions ?? []), {
      ...record, outcome, noteIds: round.ids, note: field(body.note, 'Motivo y siguiente prueba', 1200, true),
    }] };
  }
  const response = body.response === undefined ? 'unknown' : body.response;
  if (response !== 'accepted' && response !== 'declined' && response !== 'pending' && response !== 'unknown')
    throw new Error('Selecciona el resultado del compromiso.');
  const { slot } = body;
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > 5)
    throw new Error('Selecciona una conversación de la 1 a la 5.');
  const reviewNumber = round.number;
  const previous = round.notes.get(slot);
  if (previous?.id !== body.replacesId) throw new Error('Revisa la conversación que quieres corregir.');
  return { interviewNotes: [...(card.interviewNotes ?? []), {
    ...record, slot, reviewedAt: approval.reviewedAt, reviewNumber,
    ...(previous ? { replacesId: previous.id } : {}),
    profile: field(body.profile, 'Perfil', 180, true),
    note: field(body.note, 'Episodio', 1200, true),
    response, commitment: field(body.commitment, 'Acción aceptada', 360, response === 'accepted'),
  }] };
}
