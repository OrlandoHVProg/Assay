import { randomUUID } from 'node:crypto';
import type { Opportunity, TaskFocus, TaskHypothesis } from './simulation/types.ts';
import { linkedEvidenceOrigins, researchBlockReason, supportsResearchVerdict } from './opportunities.ts';
import { currentFocus, evidenceHash, focusOf, selectedEvidence } from './task-focus.ts';
import { visibleReport } from './panel-state.ts';
import { conflictingTest, interviewRound } from '../public/validation.js';

function ensureOpen(card: Opportunity) {
  if (!card.provenance?.realSignal || card.resolved || card.status === 'dismissed' || card.status === 'researching') throw new Error('Elige una oportunidad real abierta.');
}

function field(value: unknown, label: string, limit = 500, min = 0): string {
  if (value === undefined && !min) return '';
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > limit) {
    throw new Error(`${label} debe tener entre ${min} y ${limit} caracteres.`);
  }
  return value.trim();
}

function findTask(card: Opportunity, id: unknown) {
  const item = card.hypotheses?.find(row => row.id === id);
  if (!item) throw new Error('No se encuentra la hipótesis en esta ficha.');
  return item;
}

function researchObstacle(card: Opportunity, item: TaskHypothesis) {
  if (item.archived) return 'Restaura la hipótesis para investigarla.';
  const evidence = selectedEvidence(card, item.evidenceIds);
  if (evidence.length !== item.evidenceIds.length) return 'Faltan citas de esta tarea. Revisa la selección antes de investigar.';
  return researchBlockReason({ ...card, signalEvidence: evidence }, []) ?? '';
}

function matchesSelection(card: Opportunity, item: TaskHypothesis) {
  const candidate = { signalEvidence: card.signalEvidence, research: item.report };
  const focus = focusOf(candidate);
  return focus?.hypothesisId === item.id && focus.task === item.task && currentFocus(candidate)
    && focus.evidenceIds.length === item.evidenceIds.length && focus.evidenceIds.every((id, i) => id === item.evidenceIds[i]);
}

function activationObstacle(card: Opportunity, item: TaskHypothesis) {
  if (!item.report || !item.reportRevision || item.archived) return 'Selecciona un informe de una hipótesis abierta.';
  if (card.researchRevision === item.reportRevision) return 'Este informe ya está seleccionado.';
  if (item.report.addressable === false) return 'La restricción detectada afecta a esta tarea. Puedes explorar otra por separado.';
  if (card.solver === 'owner_only') return 'La clasificación en Señales limita la solución al proveedor. Revísala antes de elegir una propuesta.';
  if (item.report.recommendation !== 'explore') return 'El informe aún no recomienda explorar esta tarea.';
  const candidate = { ...card, research: item.report };
  if (!matchesSelection(card, item)) return 'Las citas de la tarea han cambiado. Revisa su investigación.';
  if (!supportsResearchVerdict(candidate, 'gap')) return 'Falta una cita externa que acredite la carencia de esta tarea.';
  if (conflictingTest(card)) return 'Resuelve primero la contradicción del informe vigente.';
  const round = interviewRound(card).summary;
  if (round.completed === 5 && round.decision !== 'continue' && !(round.decision === 'reframe' && focusOf(card)?.hypothesisId !== item.id)) return 'Revisa primero la decisión tras las entrevistas.';
  if (card.reopenedAt && !(Number(item.report.researchedAt) >= Number(card.reopenedAt))) return 'Actualiza la investigación después de la reapertura.';
  return '';
}

/** The panel gets per-task counts and actions only on the detailed dossier. */
export function taskDetails(card: Opportunity) {
  if (!card.hypotheses?.length) return {};
  return { hypotheses: card.hypotheses.map(item => {
    const evidence = selectedEvidence(card, item.evidenceIds);
    const reason = researchObstacle(card, item);
    const activationReason = activationObstacle(card, item);
    const active = Boolean(item.reportRevision && card.researchRevision === item.reportRevision);
    return {
      ...item, ...(item.report && { report: visibleReport({ ...card, research: item.report }) }),
      originCount: linkedEvidenceOrigins({ signalEvidence: evidence }),
      stale: evidence.length !== item.evidenceIds.length || Boolean(item.report && !matchesSelection(card, item)),
      active, inUse: focusOf(card)?.hypothesisId === item.id, canResearch: !reason, reason, canActivate: !activationReason, activationReason,
    };
  }) };
}

/** A local draft never writes an observation, an interview, an automatic prompt or a verdict. */
export function changeHypothesis(card: Opportunity, body: Record<string, unknown>, now: number, simTime: number) {
  ensureOpen(card);
  const items = card.hypotheses ?? [];
  if (body.action === 'save') {
    const previous = body.hypothesisId === undefined ? undefined : findTask(card, body.hypothesisId);
    if (previous?.report || previous?.archived) throw new Error('Conserva el informe y crea otro borrador para cambiar de tarea.');
    const ids = body.evidenceIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 30 || ids.some(id => typeof id !== 'string') ||
        new Set(ids).size !== ids.length || selectedEvidence(card, ids).length !== ids.length) {
      throw new Error('Elige entre 1 y 30 citas distintas de esta oportunidad.');
    }
    const task = field(body.task, 'La tarea', 160, 3);
    const question = field(body.question, 'La pregunta');
    const alternative = field(body.alternative, 'La alternativa');
    const limitation = field(body.limitation, 'La limitación');
    const solution = field(body.solution, 'La propuesta');
    const test = field(body.test, 'La comprobación');
    const item: TaskHypothesis = { id: previous?.id ?? randomUUID(), task, question, alternative, limitation, solution, test, evidenceIds: [...ids],
      createdAt: previous?.createdAt ?? now, updatedAt: now, archived: false };
    card.hypotheses = previous ? items.map(row => row === previous ? item : row) : [...items, item];
  } else {
    const item = findTask(card, body.hypothesisId);
    if (body.action === 'archive' || body.action === 'restore') {
      if (focusOf(card)?.hypothesisId === item.id || (item.reportRevision && item.reportRevision === card.researchRevision)) throw new Error('Este informe sigue seleccionado en la ficha.');
      item.archived = body.action === 'archive';
      item.updatedAt = now;
    } else if (body.action === 'activate') {
      const reason = activationObstacle(card, item);
      if (reason) throw new Error(reason);
      const history = Array.isArray(card.reviewHistory) ? card.reviewHistory : [];
      if (card.research) history.push({ kind: 'research_replaced', actor: 'observer', previousStatus: card.status,
        researchSnapshot: structuredClone(card.research), researchRevision: card.researchRevision, realTime: now, simTime });
      card.reviewHistory = history;
      card.research = structuredClone(item.report);
      card.researchRevision = item.reportRevision;
      card.status = 'researched';
      card.reviewRequired = false;
      card.researchReviewRequired = false;
      card.resolutionSuggested = false;
      card.researchError = null;
      supersedeStages(card);
    } else throw new Error('Acción de hipótesis desconocida.');
  }
  card.updatedAt = simTime;
}

function supersedeStages(card: Opportunity) {
  if (card.idea) card.ideaStale = true;
  if (card.lab) card.labStale = true;
  if (card.prototype) card.prototypeStale = true;
  if (card.interviewReview) card.interviewReview.stale = true;
}

/** Never send a solution draft, private test, other hypotheses, broad verdict
 * or interview notes. This same projection prices and executes the request. */
export function taskResearch(card: Opportunity, id: string) {
  ensureOpen(card);
  const item = findTask(card, id);
  const reason = researchObstacle(card, item);
  if (reason) throw new Error(reason);
  const signalEvidence = selectedEvidence(card, item.evidenceIds);
  const focus: TaskFocus = { hypothesisId: item.id, task: item.task, evidenceIds: [...item.evidenceIds], evidenceHash: evidenceHash(signalEvidence) };
  return {
    id: card.id, title: item.task, problem: item.task, status: card.status, provenance: card.provenance, nicheId: card.nicheId,
    focusedTask: true, focus, signalEvidence, researchQuestion: item.question,
    research: matchesSelection(card, item) ? item.report : undefined,
  };
}

export function storeTaskReport(card: Opportunity, focus: TaskFocus, report: Record<string, unknown>, revision: string, now: number) {
  const item = findTask(card, focus.hypothesisId);
  if (item.report && item.reportRevision) {
    (item.history ??= []).push({ report: item.report, reportRevision: item.reportRevision });
    if (item.reportRevision === card.researchRevision) {
      // A repeated check of the selected task is not automatic approval of its replacement.
      card.reviewRequired = true;
      card.researchReviewRequired = true;
      supersedeStages(card);
    }
  }
  delete item.researchError;
  delete card.researchingHypothesisId;
  item.report = { ...report, focus };
  item.reportRevision = revision;
  item.updatedAt = now;
}

export function stageTask(card: Opportunity) {
  const focus = focusOf(card);
  if (!focus) return card;
  return { ...card, title: focus.task, problem: focus.task, signalEvidence: selectedEvidence(card, focus.evidenceIds), limitations: [] };
}
