import {trUI} from './language.js';
import { dimensions, findings } from './potential.js';
import { conflictingTest, interviewEvidence, interviewRound } from './validation.js';
import { externalURL, formatDate } from './signals-view.js';
import { icon } from './icons.js';
import { caseHref } from './navigation.js';

const outcomes = {
  covered: trUI('Cubre la tarea'),
  gap: trUI('Queda una carencia'),
  inconclusive: trUI('Prueba inconclusa'),
  waiting: trUI('En espera'),
};
const responses = { unknown: trUI('Sin clasificar'), accepted: trUI('Aceptó un compromiso'), declined: trUI('Rechazó la propuesta'), pending: trUI('Sin respuesta al compromiso') };
const decisions = { continue: trUI('Continuar'), reframe: trUI('Reformular la tarea'), stop: trUI('Parar y revisar el descarte') };
const optionsFor = (values, active) => Object.entries(values).map(([key,title]) =>
  `<option value="${key}"${key === active ? ' selected' : ''}>${title}</option>`).join('');
const comparisons = { contradicts: trUI('Contradice el motivo'), confirms: trUI('Lo confirma'), inconclusive: trUI('No concluyente') };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rows = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
const date = value => formatDate(value, { time: true, year: true });
const realCard = card => card?.provenance?.realSignal === true && !card.summaryOnly;
const label = outcome => Object.hasOwn(outcomes, outcome) ? outcomes[outcome] : trUI('Prueba manual');

function link(value, title) {
  const url = externalURL(value);
  return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title || new URL(url).hostname)}${icon('external')}<span class="sr-only"> ${trUI("(se abre en otra pestaña)")}</span></a>` : esc(title);
}

// Same snapshot as contrastVersion on the server. An open form outlives panel refreshes.
function version(card) {
  return JSON.stringify([card.status, card.signalsUpdatedAt, card.researchRevision,
    card.interviewReview?.reviewedAt, Array.isArray(card.reviewHistory) ? card.reviewHistory.length : 0,
    rows(card.contrastTests).at(-1)?.id, rows(card.interviewNotes).at(-1)?.id,
    Array.isArray(card.signalEvidence) ? card.signalEvidence.map(item => item?.id) : null,
    card.dismissedAt, card.newSignalsSinceDismissal, card.dismissalComparison?.id, card.dismissalReason,
    rows(card.contrastReviews).at(-1)?.id, rows(card.interviewDecisions).at(-1)?.id, rows(card.findings).at(-1)?.id]);
}

function alternatives(card, items, disabled) {
  const sources = new Set(rows(card.research?.sources).map(item => externalURL(item.url)).filter(Boolean));
  const results = new Map(rows(card.research?.searchResults)
    .map(item => [externalURL(item.url), item.title]).filter(([url]) => url && !sources.has(url)));
  const key = 'contrast-links:' + esc(card.id);
  const choices = items.map((item, index) => {
    const url = externalURL(item.url);
    const cited = sources.has(url) && item.sourceVerified === true && item.sourceType !== 'search_result';
    results.delete(url);
    const title = url ? link(url, item.name) : esc(item.name);
    const status = item.sourceType === 'catalog_reference' ? trUI('Referencia del catálogo · Sin verificar')
      : !cited ? trUI('Sin verificar') : card.research.assessment ? trUI('Con cita') : trUI('Fuente consultada');
    const fit = typeof item.fit === 'string' ? item.fit.trim() : '';
    const limit = typeof item.limitations === 'string' ? item.limitations.trim() : '';
    const excerpt = (evidence, label) => evidence?.quote && externalURL(evidence.url)
      ? `<p>${link(evidence.url,label)} · «${esc(evidence.quote)}»</p>` : '';
    const complaints = (Array.isArray(item.complaints) ? item.complaints : [item.complaints])
      .filter(text => typeof text === 'string' && text.trim() && text !== limit && text !== fit);
    return `<li><div class="contrast-tool-head"><strong>${title}</strong><span>${status}</span></div>
      <div class="contrast-tool-detail">
        ${fit ? `<p>${esc(fit)}</p>` : ''}
        ${excerpt(item.documentation,trUI('Documentación')) || excerpt(item.experience,trUI('Experiencia de uso'))
          ? `${excerpt(item.documentation,trUI('Documentación'))||`<p>${trUI("Sin documentación citada.")}</p>`}
             ${excerpt(item.experience,trUI('Experiencia de uso'))||`<p>${trUI("Sin experiencia de uso citada.")}</p>`}` : ''}
        ${limit && limit !== fit ? `<p><strong>${trUI("Límite")}</strong> · ${esc(limit)}</p>` : ''}
        ${complaints.length ? `<p><strong>${item.experience ? trUI('Quejas de sus usuarios') : trUI('Quejas según el informe')}</strong> · ${esc(complaints.join(' · '))}</p>` : ''}
      </div>
      <button type="button" class="text-button" data-contrast-tool="${esc(item.name)}" data-focus-key="${key}:record:${index}"
        aria-label="${trUI("Registrar resultado de")} ${esc(item.name)}" aria-haspopup="dialog" ${disabled ? 'disabled' : ''}>${trUI("Registrar resultado")}</button>
    </li>`;
  }).join('');
  if (!choices && !results.size) return '';
  const count = items.length;
  const title = count ? `<span><span class="contrast-long">${trUI("Comparar")} </span>${count} ${count === 1 ? trUI('alternativa') : trUI('alternativas')}</span>`
    : `${trUI("Ver")} ${results.size} ${results.size === 1 ? trUI('pista') : trUI('pistas')}`;
  return `<details class="fold contrast-comparison" data-evidence="${key}"><summary data-focus-key="${key}">${title}${icon('chevron')}</summary>
    ${card.reviewRequired ? `<p>${trUI("Alternativas y pistas del informe anterior.")}</p>` : ''}
    ${choices ? `<ul class="contrast-tools" aria-label="${trUI("Alternativas del informe")}">${choices}</ul>` : ''}
    ${results.size ? `<p>${trUI("Pistas sin cita aceptada")}</p><ul>${[...results].map(([url,title]) => `<li>${link(url,title)}</li>`).join('')}</ul>` : ''}
  </details>`;
}

function approved(card) {
  const review = card.interviewReview;
  if (!review?.ready || review.stale || card.reviewRequired || review.researchRevision !== card.researchRevision
    || card.approved === false || (!card.approved && card.eligibility?.canReviewInterviews !== true)
    || !Array.isArray(review.evidenceIds)) return false;
  const ids = new Set(interviewEvidence(card).filter(item => item.url).map(item => item.id));
  return ids.size === review.evidenceIds.length && new Set(review.evidenceIds).size === ids.size && review.evidenceIds.every(id => ids.has(id));
}

function conversationPlan(card, button, primary) {
  const { number, notes, summary } = interviewRound(card);
  const slots = [1, 2, 3, 4, 5];
  const next = slots.find(slot => !notes.has(slot));
  const commitments = summary.accepted;
  const unclassified = notes.size - commitments - summary.declined - summary.pending;
  const balance = [commitments + (commitments === 1 ? ` ${trUI("compromiso")}` : ` ${trUI("compromisos")}`),
    summary.declined + (summary.declined === 1 ? ` ${trUI("rechazo")}` : ` ${trUI("rechazos")}`), summary.pending + ` ${trUI("sin respuesta")}`,
    unclassified ? unclassified + ` ${trUI("sin clasificar")}` : ''].filter(Boolean).join(' · ');
  const action = summary.decision ? trUI('Revisar decisión final') : trUI('Decidir tras las entrevistas');
  const key = 'contrast-plan:' + esc(card.id);
  const profile = !card.ideaStale && card.ideaResearchRevision === card.researchRevision && card.idea?.targetUser;
  const hypothesis = card.research?.decisiveEvidence?.criterion || card.problem;
  return `<div class="contrast-plan" data-approval="${esc(card.interviewReview.reviewedAt)}-${number}">
    ${next ? button(trUI('Registrar conversación'), 'interview-notes', primary, next)
      : `<p class="contrast-result"><strong>${summary.decision ? esc(decisions[summary.decision]) : trUI('Resultados')}</strong> · ${balance}</p>
         ${button(action, 'interview-decision', primary && !summary.decision)}`}
    <details class="fold" data-evidence="${key}"><summary data-focus-key="${key}">${trUI("Guion y resultados ·")} ${notes.size}${trUI("/5 conversaciones ·")} ${commitments} ${commitments === 1 ? trUI('compromiso') : trUI('compromisos')}${icon('chevron')}</summary>
      ${next ? `<p>${balance}</p>` : ''}
      <p><strong>${trUI("Motivo de aprobación")}</strong> · ${esc(card.interviewReview.note)}</p>
      ${hypothesis ? `<p><strong>${trUI("Tarea que contrastar")}</strong> · ${esc(hypothesis)}</p>` : ''}
      <p><strong>${trUI("Perfil buscado")}</strong> · ${profile ? esc(profile) : trUI('Quien haya vivido el problema recientemente y pueda mostrarte su solución.')}</p>
      ${script()}
      <ol class="contrast-slots">${slots.map(slot => {
        const note = notes.get(slot);
        return `<li><div>${note ? conversation(note) : trUI('Pendiente')}
          ${button(note ? trUI('Corregir') : trUI('Registrar'), 'interview-notes', false, slot, note)}
        </div></li>`;
      }).join('')}</ol>
    </details>
  </div>`;
}

function script() {
  return `<ol class="contrast-script">
    <li>${trUI("Cuéntame la última vez que te pasó. ¿Qué tuviste que corregir?")}</li>
    <li>${trUI("¿Puedes mostrarme cómo lo resolviste y cuánto tardaste?")}</li>
    <li>${trUI("¿Qué otro método probaste? ¿En qué paso te ayudó o te falló?")}</li>
  </ol>`;
}

function conversation(item) {
  return `<div class="contrast-note"><strong>${esc(item.profile)}</strong><p>${esc(item.note)}</p>
    <p>${esc(responses[item.response] || responses.unknown)}${item.commitment ? ' · ' + esc(item.commitment) : ''}</p></div>`;
}

function testTitle(test) {
  return `${esc(label(test.outcome))}${test.tool ? ` · ${esc(test.tool)}` : ''}`;
}

function relatedCards(card, cards, disabled) {
  const others = rows(cards).filter(item => typeof item.id === 'string' && item.id !== card.id && item.provenance?.realSignal === true && item.title);
  const linked = new Set(Array.isArray(card.relatedIds) ? card.relatedIds : []);
  if (!others.length && !linked.size) return '';
  const key = 'related:' + esc(card.id);
  const existing = [...linked].map(id => {
    const target = others.find(item => item.id === id);
    const title = target?.title || trUI('Ficha no disponible');
    const route = `<a href="${caseHref(id)}" data-view="opportunities" data-open-opportunity="${esc(id)}" data-focus-key="${key}:${esc(id)}">${esc(title)}</a>`;
    const previous = target?.status === 'dismissed' ? trUI('Descartada') : target?.waitingCondition || target?.lastTest === 'waiting' ? trUI('En espera')
      : target?.conflict ? trUI('Hay una contradicción') : target?.round?.decision ? decisions[target.round.decision] : '';
    return `<li>${target ? route : esc(title)}${previous ? ` <small>${esc(previous)}</small>` : ''}
      <button type="button" class="text-button" data-contrast-unlink="${esc(id)}" data-focus-key="${key}:unlink:${esc(id)}"
        aria-label="${trUI("Quitar relación con")} ${esc(title)}" ${disabled ? 'disabled' : ''}>${trUI("Quitar relación")}</button></li>`;
  }).join('');
  const rank = item => (item.status === 'dismissed' ? 2 : 0) + (item.nicheId === card.nicheId ? 0 : 1);
  const options = others.filter(item => !linked.has(item.id)).sort((a,b) => rank(a) - rank(b)).map(item =>
    `<option value="${esc(item.id)}" data-problem="${esc(item.problem)}">${esc(item.title)}${item.status === 'dismissed' ? ` ${trUI("· Descartada")}` : ''} · ${esc(item.id.slice(-6))}</option>`).join('');
  return `<details class="fold contrast-related" data-evidence="${key}"><summary data-focus-key="${key}"><span>${linked.size ? `${trUI("Relacionadas ·")} ${linked.size}` : `${trUI("Relacionar")}<span class="contrast-long"> ${trUI("fichas")}</span>`}</span>${icon('chevron')}</summary>
    <p>${trUI("Las fichas conservarán por separado sus citas, decisiones y costes.")}</p>
    ${existing ? `<ul>${existing}</ul>` : ''}
    ${options ? `<label class="form-label" for="contrast-target">${trUI("Otra ficha de señal real")}</label>
      <select id="contrast-target" required data-focus-key="${key}:select" ${disabled ? 'disabled' : ''}><option value="">${trUI("Elige una ficha")}</option>${options}</select>
      <p class="field-help" role="status"></p>
      <button type="button" class="button" data-contrast-link data-focus-key="${key}:add" ${disabled ? 'disabled' : ''}>${trUI("Relacionar")}</button>` : ''}
    <p role="alert" class="form-error" hidden></p>
  </details>`;
}

function comparisonForm(card) {
  const quotes = rows(card.signalEvidence).filter(item => item.id && item.quote);
  return `<p><strong>${trUI("Motivo del descarte")}</strong> · ${esc(card.dismissalReason || trUI('Sin motivo registrado'))}</p>
    <p class="field-help">${trUI("Señales desde el descarte ·")} ${card.newSignalsSinceDismissal}${trUI(". Guardar esta valoración mantiene la ficha descartada y el recuento intacto.")}</p>
    <label class="form-label" for="contrast-outcome">${trUI("¿Qué cambia con las nuevas señales?")}</label>
    <select name="outcome" id="contrast-outcome" required autofocus>
      <option value="">${trUI("Elige una valoración")}</option>${Object.entries(comparisons).map(([key,title]) =>
        `<option value="${key}">${title}</option>`).join('')}
    </select>
    <label class="form-label" for="contrast-note">${trUI("¿Qué observaste para llegar a esta conclusión?")}</label>
    <textarea id="contrast-note" name="note" required maxlength="1200" rows="4"></textarea>
    ${quotes.length ? `<label class="form-label" for="contrast-reference">${trUI("Cita de apoyo")} <span>${trUI("· Opcional")}</span></label>
      <select id="contrast-reference" name="referenceId" aria-describedby="contrast-reference-help">
        <option value="">${trUI("Sin cita seleccionada")}</option>
        ${quotes.map((quote,i) => `<option value="${esc(quote.id)}">${i + 1}. ${esc(quote.quote)}</option>`).join('')}
      </select>
      <p class="field-help" id="contrast-reference-help">${trUI("La lista incluye citas de la ficha que pueden ser anteriores al descarte.")}</p>
      <p class="contrast-reference" role="status"></p>` : ''}`;
}

function compareDismissal(card, related, disabled) {
  const count = card.newSignalsSinceDismissal;
  const canCompare = card.status === 'dismissed' && Number.isSafeInteger(count) && count > 0;
  if (!canCompare && !related) return '';
  const result = card.dismissalComparison;
  const ids = new Set(rows(card.signalEvidence).map(item => item.id));
  const current = result && result.dismissedAt === card.dismissedAt && result.signalsUpdatedAt === card.signalsUpdatedAt
    && result.newSignalsSinceDismissal === count && result.researchRevision === card.researchRevision
    && result.reason === (card.dismissalReason ?? '') && Array.isArray(result.evidenceIds)
    && ids.size === result.evidenceIds.length && result.evidenceIds.every(id => ids.has(id));
  const context = canCompare ? JSON.stringify({ dismissalReason: card.dismissalReason, newSignalsSinceDismissal: count,
    signalEvidence: rows(card.signalEvidence).map(({ id, quote }) => ({ id, quote })) }) : '';
  return `<section class="contrast" aria-label="${trUI("Revisión del descarte")}" data-contrast-id="${esc(card.id)}" data-case-version="${esc(card.caseVersion)}" data-version="${esc(version(card))}">
    ${canCompare && current ? `<p class="contrast-result"><strong>${trUI("Tu valoración ·")} ${esc(comparisons[result.outcome])}</strong> · ${esc(result.note)}</p>` : ''}
    <div class="contrast-actions">${canCompare ? `<button type="button" class="button" data-contrast-open="dismissal-comparison"
      data-focus-key="compare-dismissal:${esc(card.id)}" data-comparison="${esc(context)}" aria-haspopup="dialog" ${disabled ? 'disabled' : ''}>
      ${current ? trUI('Revisar comparación') : trUI('Comparar con el descarte')}</button>` : ''}${related}</div>
  </section>`;
}

export function renderContrast(card, { locked = false, primary = false, cards = [] } = {}) {
  if (!realCard(card)) return '';
  const disabled = locked || card.status === 'researching';
  const related = relatedCards(card, cards, disabled);
  if (card.status === 'dismissed' || card.resolved) return compareDismissal(card, related, disabled);
  const last = rows(card.contrastTests).at(-1);
  const items = rows(card.research?.alternatives).filter(item => typeof item.name === 'string' && item.name.trim());
  const criterion = card.research?.decisiveEvidence?.criterion;
  const activeCriterion = !card.reviewRequired && card.research?.assessment === 'supported' ? criterion : '';
  const task = activeCriterion || card.research?.focus?.task || card.title;
  const tools = [...new Set([...items.map(item => item.name), ...rows(card.signalEvidence).map(item => item.currentTool)].filter(Boolean))];
  const button = (text, action, main, slot, note) => {
    const key = 'contrast:' + esc(card.id) + ':' + (slot || 'test') + ':' + text;
    return `<button type="button" class="button${main ? ' primary' : ''}" data-contrast-open="${action}" data-focus-key="${key}"
      aria-haspopup="dialog" ${slot ? `data-slot="${slot}" aria-label="${text} ${slot}"` : ''}
      ${note ? `data-edit="${esc(JSON.stringify({ id: note.id, profile: note.profile, note: note.note, commitment: note.commitment, response: note.response }))}"` : ''}
      ${disabled ? 'disabled' : ''}>${text}</button>`;
  };
  const conflict = conflictingTest(card);
  const ready = !conflict && approved(card);
  const observation = last?.outcome === 'waiting' ? last.criterion : last?.note;
  const previous = last && (last.researchRevision !== card.researchRevision || last.createdAt < card.signalsUpdatedAt);
  return `<section class="contrast" aria-label="${trUI("Contraste manual")}" data-contrast-id="${esc(card.id)}" data-case-version="${esc(card.caseVersion)}" data-version="${esc(version(card))}"
    data-criterion="${esc(activeCriterion)}" data-review-test="${esc(conflict?.id)}" data-review-criterion="${conflict ? esc(criterion) : ''}" data-task="${esc(task)}" data-tools="${esc(JSON.stringify(tools))}" data-question="${esc(card.researchQuestion)}">
    ${conflict ? `<div class="contrast-dispute"><strong>${trUI("Revisar contradicción")}</strong>
      <p>${trUI("Tu prueba con")} ${esc(conflict.tool)} ${trUI("contradice el informe sobre «")}${esc(criterion)}».</p>
      <p>${esc(conflict.note)}</p><p>${trUI("Puedes volver a investigar, descartar la ficha o justificar por qué la prueba no cambia el informe.")}</p>
      ${card.research?.assessment === 'provisional' ? `<p>${trUI("Justificar el criterio resuelve la contradicción. La cita sigue pendiente de verificación.")}</p>` : ''}
      ${button(trUI('Justificar el criterio'), 'contrast-review', true)}</div>` : ''}
    ${ready ? conversationPlan(card, button, primary) : ''}
    ${card.waitingCondition ? `<p class="contrast-result"><strong>${trUI("Revisar cuando")}</strong> · ${esc(card.waitingCondition)}</p>` : ''}
    ${last && last !== conflict ? `<p class="contrast-result"><strong>${previous ? `${trUI("Registro anterior ·")} ` : ''}${testTitle(last)}</strong> · ${esc(observation?.length > 200 ? observation.slice(0, 199) + '…' : observation)}</p>` : ''}
    <div class="contrast-actions">${button(trUI('Anotar prueba manual'), 'contrast', false)}
      ${alternatives(card, items, disabled)}${related}
    </div>
    <p class="source-note contrast-help">${trUI("Opcional · Guarda lo que pasó al probar otra herramienta. Por sí sola, la prueba no habilita «Generar idea».")}</p>
  </section>`;
}

export function renderContrastHistory(card) {
  if (!realCard(card)) return '';
  const tests = rows(card.contrastTests).map(test => ({
    at: test.createdAt,
    html: `<strong>${testTitle(test)}</strong>
      <p>${test.outcome === 'waiting' ? trUI('Condición') : trUI('Criterio')} · ${esc(test.criterion)}</p>
      ${test.context ? `<p>${esc(test.context)}</p>` : ''}
      ${test.note ? `<p>${esc(test.note)}</p>` : ''}
      ${externalURL(test.sourceUrl) ? link(test.sourceUrl, trUI('Enlace de la prueba')) : ''}
      ${test.researchQuestion ? `<p>${trUI("Pregunta para investigar ·")} ${esc(test.researchQuestion)}</p>` : ''}`,
  }));
  const interviews = rows(card.interviewNotes).map(item => ({
    at: item.createdAt,
    html: `<strong>${trUI("Conversación")} ${esc(item.slot)}${item.replacesId ? ` ${trUI("· Corrección")}` : ''}</strong>
      <p>${trUI("Aprobación del")} ${date(item.reviewedAt)}</p>${conversation(item)}`,
  }));
  const reviews = rows(card.dismissalComparisons).map(item => ({
    at: item.createdAt,
    html: `<strong>${trUI("Comparación del descarte ·")} ${esc(comparisons[item.outcome])}</strong>
      <p>${esc(item.note)}</p>
      <p>${trUI("Descarte")} ${date(item.dismissedAt)} · ${esc(item.reason || trUI('Sin motivo registrado'))}</p>
      <p>${trUI("Señales desde el descarte ·")} ${esc(item.newSignalsSinceDismissal)}${item.signalsUpdatedAt ? ` ${trUI("· Actualización del")} ${date(item.signalsUpdatedAt)}` : ''}</p>
      ${item.reference ? `<p>«${esc(item.reference.quote)}» ${externalURL(item.reference.url) ? link(item.reference.url, trUI('Ver cita')) : ''}</p>` : ''}`,
  }));
  const resolutions = rows(card.contrastReviews).map(item => ({ at: item.createdAt,
    html: `<strong>${trUI("Se mantiene el criterio ·")} ${esc(rows(card.contrastTests).find(test => test.id === item.testId)?.tool)}</strong><p>${esc(item.note)}</p>` }));
  const conclusions = rows(card.interviewDecisions).map(item => ({ at: item.createdAt,
    html: `<strong>${trUI("Tras cinco conversaciones ·")} ${esc(decisions[item.outcome])}</strong><p>${esc(item.note)}</p>` }));
  const observations = rows(card.findings).map(item => ({ at:item.createdAt,
    html:`<strong>${esc(dimensions[item.dimension])} · ${esc(findings[item.outcome])}</strong><p>${esc(item.note)}</p>` }));
  const entries = [...tests, ...interviews, ...reviews, ...resolutions, ...conclusions, ...observations].sort((a,b) => b.at - a.at);
  if (!entries.length) return '';
  return `<section class="contrast-history"><h3>${reviews.length ? trUI('Contrastes manuales') : trUI('Pruebas y conversaciones')}</h3>
    <p class="source-note">${trUI("Los registros manuales quedan fuera del recuento de fuentes externas.")}</p>
    <ol>${entries.map(item => `<li><small>${date(item.at)}</small>${item.html}</li>`).join('')}</ol>
  </section>`;
}

function testForm(section, tool) {
  const options = Object.entries(outcomes).map(([key,title]) =>
    `<option value="${key}">${key === 'waiting' ? trUI('En espera de una condición') : title}</option>`).join('');
  return `<p class="dialog-text">${trUI("Anota una prueba que hayas hecho tú. Puedes registrar qué funcionó, qué falló o qué queda por comprobar. Es gratis y opcional.")}</p>${section.dataset.task ? `<p class="contrast-task">${esc(section.dataset.task)}</p>` : ''}
    <label class="form-label" for="contrast-outcome">${trUI("Resultado")}</label>
    <select name="outcome" id="contrast-outcome" required autofocus><option value="">${trUI("Elige un resultado")}</option>${options}</select>
    <label class="form-label" for="contrast-tool">${trUI("Alternativa")} <span data-optional hidden>${trUI("· Opcional")}</span></label>
    <input name="tool" id="contrast-tool" list="contrast-tools" maxlength="140" value="${esc(tool?.slice(0, 140))}" required>
    <datalist id="contrast-tools">${JSON.parse(section.dataset.tools).map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>
    ${section.dataset.criterion ? `<label class="checkbox-option" data-same-task><input type="checkbox" name="sameTask" value="yes" checked><span>${trUI("Estoy probando el criterio del informe")}</span></label>` : ''}
    <label class="form-label" for="contrast-criterion">${trUI("¿Qué tarea tenía que resolver y con qué criterio?")}</label>
    <textarea name="criterion" id="contrast-criterion" rows="2" maxlength="500" required></textarea>
    <label class="form-label" for="contrast-note">${trUI("¿Qué ocurrió?")} <span data-optional hidden>${trUI("· Opcional")}</span></label>
    <textarea name="note" id="contrast-note" rows="3" maxlength="1200" required></textarea>
    <label class="form-label" for="contrast-context">${trUI("País, plataforma, versión o plan")} <span>${trUI("· Opcional")}</span></label>
    <input name="context" id="contrast-context" maxlength="240">
    <label class="form-label" for="contrast-source">${trUI("Enlace de la prueba")} <span>${trUI("· Opcional")}</span></label>
    <input type="url" name="sourceUrl" id="contrast-source" placeholder="https://" maxlength="2048">
    <label class="form-label" for="contrast-question">${trUI("Pregunta para investigar")} <span>${trUI("· Opcional")}</span></label>
    <textarea name="researchQuestion" id="contrast-question" rows="2" maxlength="500" aria-describedby="contrast-private">${esc(section.dataset.question)}</textarea>
    <p id="contrast-private" class="field-help">${trUI("De este registro solo se enviará la pregunta a Claude cuando decidas investigar. Déjala en blanco para quitarla. Guardar la prueba no tiene coste ni añade fuentes externas.")}</p>`;
}

function interviewForm(note) {
  return `<details class="fold"><summary>${trUI("Guion de conversación")}${icon('chevron')}</summary>${script()}</details>
    <p class="field-help" id="contrast-privacy">${trUI("Registra una conversación real, sin nombres ni datos de contacto. Estas notas quedan en Assay.")}</p>
    <label class="form-label" for="contrast-profile">${trUI("Perfil de la persona")}</label>
    <input id="contrast-profile" name="profile" value="${esc(note?.profile)}" required maxlength="180" aria-describedby="contrast-privacy" autofocus>
    <label class="form-label" for="contrast-note">${trUI("Último episodio, solución y tiempo empleado")}</label>
    <textarea id="contrast-note" name="note" required maxlength="1200" rows="5">${esc(note?.note)}</textarea>
    <label class="form-label" for="contrast-response">${trUI("Respuesta a la propuesta")}</label>
    <select id="contrast-response" name="response" required>${optionsFor(responses, note?.response)}</select>
    <label class="form-label" for="contrast-commitment">${trUI("Acción acordada u observación")}</label>
    <textarea id="contrast-commitment" name="commitment" maxlength="360" rows="2" aria-describedby="contrast-commitment-help">${esc(note?.commitment)}</textarea>
    <p class="field-help" id="contrast-commitment-help">${trUI("Solo cuenta una aceptación explícita. Si aceptó, describe la acción concreta, por ejemplo, probarlo el lunes.")}</p>`;
}

function syncWaiting(form) {
  const waiting = form.elements.outcome.value === 'waiting';
  form.querySelector('label[for="contrast-criterion"]').textContent = waiting
    ? trUI('¿Qué tiene que cambiar para retomar la ficha?') : trUI('¿Qué tarea tenía que resolver y con qué criterio?');
  if (form.elements.sameTask) form.querySelector('[data-same-task]').hidden = waiting;
  form.elements.tool.required = form.elements.note.required = !waiting;
  for (const hint of form.querySelectorAll('[data-optional]')) hint.hidden = !waiting;
}

/** An Esc draft lives only in this page, scoped to a card and, for interviews, to its approval. */
export function bindContrast({ api, refresh, toast }) {
  const doc = globalThis.document;
  if (!doc?.addEventListener) return;
  const drafts = new Map();
  doc.addEventListener('change', event => {
    if (event.target.id !== 'contrast-target') return;
    const select = event.target;
    select.closest('.contrast-related').querySelector('[role="status"]').textContent = select.selectedOptions[0]?.dataset.problem || '';
  });
  doc.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-contrast-link],[data-contrast-unlink]');
    if (event.defaultPrevented || !button || button.disabled) return;
    const { contrastId: id, caseVersion } = button.closest('[data-contrast-id]').dataset;
    const panel = button.closest('.contrast-related');
    const select = panel.querySelector('select');
    const linked = button.hasAttribute('data-contrast-link');
    if (linked && !select.reportValidity()) return;
    const targetId = linked ? select.value : button.dataset.contrastUnlink;
    const error = panel.querySelector('[role="alert"]');
    error.hidden = true;
    const controls = panel.querySelectorAll('button,select');
    controls.forEach(item => { item.disabled = true; });
    try {
      await api(`/api/opportunities/${encodeURIComponent(id)}/related`, { method: 'POST', body: { targetId, linked, caseVersion: caseVersion || undefined } });
      toast(linked ? trUI('Fichas relacionadas') : trUI('Relación eliminada'));
      panel.querySelector('summary').focus({ preventScroll: true });
      await refresh({ force: true });
    } catch (reason) {
      error.textContent = reason.message || trUI('No se pudo actualizar la relación.');
      error.hidden = false;
    } finally {
      controls.forEach(item => { item.disabled = false; });
    }
  });
  doc.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-contrast-open],[data-contrast-tool]');
    if (event.defaultPrevented || !trigger || trigger.disabled || doc.getElementById('contrast-dialog')) return;
    const section = trigger.closest('[data-contrast-id]') || trigger.closest('[data-opportunity-card]')?.querySelector('[data-contrast-id]');
    if (!section) return;
    const { contrastId: id, version, caseVersion } = section.dataset;
    const { contrastOpen: action = 'contrast', contrastTool, slot, edit, focusKey } = trigger.dataset;
    const previous = edit ? JSON.parse(edit) : null;
    const interview = action === 'interview-notes';
    const comparing = action === 'dismissal-comparison';
    const resolving = action === 'contrast-review', deciding = action === 'interview-decision';
    const finding = action === 'finding';
    const extra = finding ? `<label class="form-label" for="finding-dimension">${trUI("Qué has comprobado")}</label>
      <select id="finding-dimension" name="dimension" required autofocus>${optionsFor(dimensions)}</select>
      <label class="form-label" for="finding-result">${trUI("Efecto sobre la propuesta")}</label>
      <select id="finding-result" name="outcome" required><option value="">${trUI("Elige un resultado")}</option>${optionsFor(findings)}</select>
      <label class="checkbox-option" data-payment hidden><input name="paid" value="yes" type="checkbox"><span>${trUI("He comprobado un pago real.")}</span></label>
      <label class="form-label" for="finding-source">${trUI("Evidencia de referencia")}</label>
      <select id="finding-source" name="quoteId"><option value="">${trUI("Observación propia")}</option>${JSON.parse(trigger.dataset.references||'[]').map(([id,title])=>`<option value="${esc(id)}">${esc(title)}</option>`).join('')}</select>
      <label class="form-label" for="contrast-note">${trUI("Qué ocurrió y cómo lo comprobaste")}</label>` : resolving ? `<p>${esc(section.dataset.reviewCriterion || section.dataset.criterion)}</p>
      <label class="form-label" for="contrast-note">${trUI("¿Qué limita la prueba y por qué mantienes el informe?")}</label>`
      : deciding ? `<label class="form-label" for="contrast-decision">${trUI("¿Cómo seguimos?")}</label>
        <select name="outcome" id="contrast-decision" required autofocus><option value="">${trUI("Elige un paso")}</option>${optionsFor(decisions)}</select>
        <p class="field-help">${trUI("Reformular o parar pausa las propuestas. El descarte se confirma por separado. Una corrección reabre la decisión.")}</p>
        <label class="form-label" for="contrast-note">${trUI("Motivo y siguiente prueba")}</label>` : '';
    const draftKey = JSON.stringify([id, action, slot, trigger.closest('[data-approval]')?.dataset.approval, previous?.id, contrastTool]);
    const dialog = doc.createElement('dialog');
    dialog.id = 'contrast-dialog';
    dialog.setAttribute('aria-labelledby', 'contrast-title');
    const title = finding ? trUI('Evidencia de producto') : resolving ? trUI('Justificar el criterio') : deciding ? trUI('Decisión tras las entrevistas') : comparing ? trUI('Comparar con el descarte') : interview ? `${trUI("Conversación")} ${esc(slot)} ${trUI("de 5")}` : trUI('Anotar prueba manual');
    dialog.innerHTML = `<form autocomplete="off">
      <div class="dialog-heading"><h2 id="contrast-title">${title}</h2>
        <button type="button" class="icon-button" data-close aria-label="${trUI("Cerrar y conservar el borrador en esta página")}">${icon('close')}</button>
      </div>
      <div class="dialog-body">${extra ? extra + `<textarea name="note" id="contrast-note" rows="4" maxlength="900" required></textarea><p class="field-help">${trUI("Esta nota queda en Assay.")}</p>` : comparing ? comparisonForm(JSON.parse(trigger.dataset.comparison)) : interview ? interviewForm(previous) : testForm(section, contrastTool)}
        <p class="form-error" role="alert" tabindex="-1" hidden></p>
      </div>
      <div class="dialog-footer">
        <button type="button" class="button" data-discard>${trUI("Cancelar")}</button>
        <button type="submit" class="button primary">${finding ? trUI('Guardar evidencia') : extra ? trUI('Guardar decisión') : comparing ? trUI('Guardar comparación') : previous ? trUI('Guardar corrección') : interview ? trUI('Guardar conversación') : trUI('Guardar prueba')}</button>
      </div>
    </form>`;
    const form = dialog.querySelector('form');
    const error = form.querySelector('[role="alert"]');
    const values = () => Object.fromEntries(new FormData(form));
    const initial = JSON.stringify(values());
    const draft = drafts.get(draftKey);
    if (draft) {
      for (const check of form.querySelectorAll('input[type="checkbox"]')) check.checked = false;
      for (const [name,value] of Object.entries(draft.fields)) {
        const field = form.elements.namedItem(name);
        if (field?.type==='checkbox') field.checked = field.value === value;
        else if (field) field.value = value;
      }
      if (draft.version !== version) {
        error.textContent = trUI('La ficha cambió desde que empezaste. Revisa el borrador antes de guardar.');
        error.hidden = false;
        form.querySelector('.dialog-body').prepend(error);
      }
    }
    if (comparing && form.elements.referenceId) {
      const select = form.elements.referenceId;
      const preview = () => { form.querySelector('.contrast-reference').textContent = select.value ? select.selectedOptions[0].textContent : ''; };
      select.addEventListener('change', preview);
      preview();
    }
    if (finding) {
      const updatePayment = () => {
        const required = form.elements.dimension.value === 'payment' && form.elements.outcome.value === 'positive';
        form.elements.paid.required = required;
        form.querySelector('[data-payment]').hidden = !required;
        if(!required)form.elements.paid.checked = false;
      };
      form.addEventListener('change',updatePayment);
      updatePayment();
    }
    if (interview) {
      const requireAction = () => { form.elements.commitment.required = form.elements.response.value === 'accepted'; };
      form.elements.response.addEventListener('change', requireAction);
      requireAction();
    }
    if (action === 'contrast') {
      syncWaiting(form);
      form.elements.outcome.addEventListener('change', () => syncWaiting(form));
    }
    let busy = false;
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    form.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    form.querySelector('[data-discard]').addEventListener('click', () => dialog.close('discard'));
    dialog.addEventListener('close', () => {
      if (!dialog.returnValue && JSON.stringify(values()) !== initial) drafts.set(draftKey, { version, fields: values() });
      else drafts.delete(draftKey);
      dialog.remove();
      const buttons = [...doc.querySelectorAll('[data-contrast-open],[data-contrast-tool]')];
      const target = buttons.find(button => button.dataset.focusKey === focusKey)
        ?? buttons.find(button => button.closest('[data-contrast-id]').dataset.contrastId === id);
      target?.focus({ preventScroll: true });
    }, { once: true });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const body = { version, caseVersion: caseVersion || undefined, ...values(), ...(interview ? { slot: Number(slot), replacesId: previous?.id } : {}) };
      if (resolving) body.testId = section.dataset.reviewTest;
      if (!interview && body.sourceUrl && !externalURL(body.sourceUrl)) {
        error.textContent = trUI('Introduce un enlace HTTP o HTTPS sin credenciales.');
        error.hidden = false;
        form.elements.sourceUrl.focus();
        return;
      }
      const disable = flag => {
        busy = flag;
        for (const field of form.elements) field.disabled = flag;
        form.setAttribute('aria-busy', String(flag));
      };
      error.hidden = true;
      disable(true);
      try {
        await api(`/api/opportunities/${encodeURIComponent(id)}/${action}`, { method: 'POST', body });
      } catch (reason) {
        disable(false);
        error.textContent = reason.message || trUI('No se pudo guardar el registro.');
        error.hidden = false;
        error.focus();
        return;
      }
      dialog.close('saved');
      toast(finding ? trUI('Evidencia guardada') : extra ? trUI('Decisión guardada') : comparing ? trUI('Comparación guardada. La ficha sigue descartada.') : interview ? trUI('Conversación guardada')
        : body.outcome === 'waiting' ? trUI('Condición de espera guardada') : trUI('Prueba guardada'));
      await refresh({ force: true });
    });
    doc.body.append(dialog);
    dialog.showModal();
  });
}
