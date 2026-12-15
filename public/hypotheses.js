import {trUI} from './language.js';
import { icon } from './icons.js';
import { conflictingTest, interviewRound } from './validation.js';
import { externalURL, formatDate, independentOrigins, isRealSignal, renderResearchReport, sourceLabel, verifiedQuotes } from './signals-view.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const rows = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
const text = (value, limit = 500) => typeof value === 'string'
  ? value.replace(/(?![\t\n])[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd() : '';
const plural = (n, one, many) => `${Number.isSafeInteger(n) && n > 0 ? n : 0} ${n === 1 ? one : many}`;
const locked = flag => flag ? ' disabled' : '';
const evidence = card => verifiedQuotes(card).filter(q => text(q.id));
const maxSelected = 30;
const editable = card => isRealSignal(card) && !card.summaryOnly && card.status !== 'dismissed';
const idsOf = h => Array.isArray(h?.evidenceIds) ? h.evidenceIds : [];
const fields = ['task', 'alternative', 'limitation', 'question', 'solution', 'test'];

function excerpt(value, limit) {
  const full = text(value, 4000).replace(/\s+/g, ' ');
  if (full.length <= limit) return full;
  const cut = text(full, limit - 1);
  const end = cut.lastIndexOf(' ');
  return (end > limit * .65 ? cut.slice(0, end) : cut) + '…';
}

// Proposals for experiments, never evidence. Use just the lead testimony.
function experiment(task, signal) {
  const problem = task;
  if (/\b(?:foros?|forums?|hilos?|threads?)\b/i.test(problem)) {
    return [
      trUI('Probar una bandeja de hilos seguidos que conserve el último mensaje leído al cambiar de dispositivo.'),
      trUI('Seguir tres hilos de ejemplo en el móvil y retomar la lectura desde otro equipo. Descartar la propuesta si el foro ya lo hace o si no se puede mantener la posición con sus funciones públicas.'),
    ];
  }
  if (/\b(?:bucle de arranque|bootloop|no (?:arranca|enciende)|no inicia|fails to boot|boot loop)\b/i.test(problem)) {
    return [
      trUI('Preparar un inventario de copias disponibles y una guía de las opciones oficiales de recuperación, con sus límites.'),
      trUI('Probar con un dispositivo de ejemplo y una copia conocida. Descartar la propuesta si promete recuperar datos inaccesibles, exige eludir protecciones o no aclara qué se perdería.'),
    ];
  }
  if (/\b(duplicad\w*|deduplic\w*|duplicates?)\b/i.test(problem) && /\b(contactos?|contacts?|registros?|records?|listas?)\b/i.test(problem)) {
    return [
      trUI('Comparar las coincidencias antes de unirlas y permitir deshacer cada unión.'),
      trUI('Preparar dos listas de ejemplo con un duplicado y dos registros parecidos pero distintos. Descartar la propuesta si deja el duplicado o une registros distintos.'),
    ];
  }
  if (/\b(migra\w*|transfer\w*|traslad\w*|export\w*|importar|restaur\w*)\b/i.test(problem)) {
    return [
      trUI('Simular el traslado con una vista previa de lo que se puede mover y una lista de lo que quedaría fuera.'),
      trUI('Comparar una muestra ficticia antes y después del traslado. Descartar la propuesta si falta un elemento sin aviso o si el acceso exige permisos que nadie puede conceder.'),
    ];
  }
  if (/\b(despensa|ingredientes?|recetas?|pantry|recipes?)\b/i.test(problem)) {
    return [
      trUI('Probar un menú que descuente lo que ya hay en casa y señale lo que falta para cada receta.'),
      trUI('Preparar un menú con una despensa de ejemplo. Descartar la propuesta si pide comprar algo que ya alcanza o deja una receta sin ingredientes suficientes.'),
    ];
  }
  if (/\b(examen\w*|tests?|preguntas (?:de|por)|cuestionari\w*|quizzes)\b/i.test(problem)) {
    return [
      trUI('Montar una sesión por tema con preguntas de muestra y reservar los fallos para el siguiente repaso.'),
      trUI('Elegir un tema, fallar una pregunta y volver al repaso. Descartar la propuesta si se cuela otro tema o no se puede recuperar el fallo.'),
    ];
  }
  if (/\b(horarios?|turnos?|reservas?|shifts?)\b/i.test(problem)) {
    return [
      trUI('Ensayar una propuesta de cambio de horario que muestre los conflictos antes de pedir confirmación.'),
      trUI('Simular un cambio con dos personas y un solapamiento. Descartar la propuesta si permite confirmar dos compromisos incompatibles o alguien pierde el aviso.'),
    ];
  }
  const workaround = excerpt(signal.workaround, 120);
  const failure = excerpt(signal.failureMode, 120);
  const tool = excerpt(signal.currentTool, 80);
  const baseline = workaround ? `${trUI("el procedimiento «")}${workaround}»` : tool ? `${trUI("el proceso en")} ${tool}` : trUI('el procedimiento actual');
  return [
    workaround ? `${trUI("Para «")}${task}${trUI("», probar una plantilla reutilizable que evite repetir «")}${workaround}».`
      : `${trUI("Para «")}${task}${trUI("», ensayar una guía que permita comprobar el resultado")}${tool ? ` en ${tool}` : ''} ${trUI("antes de terminar.")}`,
    `${trUI("Repetir la tarea con")} ${baseline} ${trUI("y con la propuesta. Descartarla si")} ${failure ? `${trUI("persiste el problema «")}${failure}»` : trUI('exige los mismos pasos manuales')} ${trUI("o si cambia el resultado esperado.")}`,
  ];
}

export function suggestHypothesis(signal = {}) {
  const problem = excerpt(signal.problem, 160) || excerpt(signal.quote, 160);
  const action = problem.replace(/^(?:(?:el usuario|la usuaria|la persona)\s+)?(?:necesita|quiere|busca|no consigue|no logra|no puede)(?: poder)?\s+/i, '').replace(/\s+ni\s+(?=[a-záéíóú]+[aei]r\b)/i, ` ${trUI("y")} `).replace(/[.\s]+$/, '');
  const task = action.length >= 3 ? action[0].toLocaleUpperCase('es') + action.slice(1) : problem;
  if (!task) return { task: '', alternative: '', limitation: '', question: '', solution: '', test: '' };
  const tool = excerpt(signal.currentTool, 80);
  const [solution, test] = experiment(task, signal);
  return {
    task, alternative: tool || excerpt(signal.workaround, 300), limitation: excerpt(signal.failureMode, 400),
    question: `${trUI("¿Qué parte de «")}${task}${trUI("» queda sin resolver")}${tool ? ` ${trUI("con")} ${tool}` : ` ${trUI("con las opciones actuales")}`} ${trUI("y podría cubrir una herramienta independiente?")}`,
    solution, test,
  };
}

function quoteLink(item) {
  const url = externalURL(item.url);
  const label = esc(sourceLabel(item.source));
  return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ${icon('external')}<span class="sr-only"> ${trUI("(se abre en otra pestaña)")}</span></a>`
    : `<span>${label} ${trUI("· Sin enlace")}</span>`;
}

function testimony(item) {
  return `<figure class="hypothesis-quote"><blockquote>«${esc(text(item.quote, 4000))}»</blockquote>
    <figcaption>${quoteLink(item)}</figcaption></figure>`;
}

function verdict(report) {
  if (!report) return trUI('Sin investigar');
  if (report.addressable === false) return trUI('Solo puede resolverlo el propietario');
  if (report.assessment !== 'supported') return trUI('Sin cita decisiva');
  if (report.recommendation === 'resolved') return trUI('Ya hay una solución');
  if (report.recommendation === 'explore') return trUI('Hay una carencia documentada');
  return trUI('Evidencia insuficiente');
}

export function citationReason(message) {
  const match=typeof message==='string' && message.match(/^(.+) \((\d+)\)$/);
  return match ? trUI(match[1])+' ('+match[2]+')' : trUI(message);
}

export function citationCounts(data) {
  const numbers = data ? [[data.results, trUI('resultado'), trUI('resultados')], [data.annotations, trUI('anotación'), trUI('anotaciones')],
    [data.admitted, trUI('cita admitida'), trUI('citas admitidas')], [data.matched, trUI('coincidencia'), trUI('coincidencias')],
    [data.supported, trUI('cita decisiva'), trUI('citas decisivas')]].filter(([value]) => Number.isSafeInteger(value)) : [];
  const searches = data?.search ? [[data.search.requests, trUI('búsqueda'), trUI('búsquedas')], [data.search.hits, trUI('resultado bruto'), trUI('resultados brutos')],
    [data.search.repeated, trUI('consulta repetida'), trUI('consultas repetidas')], [data.search.failed, trUI('fallida'), trUI('fallidas')]] : [];
  return `${data?.search?.engine === 'searxng' ? '<p class="source-note">'+trUI('SearXNG · Fragmentos del buscador. Abre las fuentes para comprobar el contexto.')+'</p>' : ''}
    ${numbers.length ? `<p class="source-note">${numbers.map(args => plural(...args)).join(' · ')}</p>` : ''}
    ${searches.length ? `<p class="source-note">${searches.map(args => plural(...args)).join(' · ')}</p>` : ''}`;
}

function diagnostics(report) {
  const data = report.citationDiagnostics;
  const reasons = Array.isArray(data?.reasons) ? data.reasons.map(item => citationReason(text(item))).filter(Boolean) : [];
  return `${citationCounts(data)}
    ${[...new Set([text(report.addressableReason), trUI(text(data?.reason)), ...reasons].filter(Boolean))].map(item => `<p>${esc(item)}</p>`).join('')}
    ${renderResearchReport(report, trUI('Investigación de la tarea'), { real: true, hideHeading: true, showMissingCitation: false })}`;
}

function fold(key, title, content) {
  return `<details class="fold" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}">${esc(title)} ${icon('chevron')}</summary>${content}</details>`;
}

function reports(h) {
  const history = rows(h.history).filter(item => item.report).reverse();
  return [h.report, ...history.map(item => item.report)].map((report, index) => {
    const date = formatDate(report.researchedAt, { time: true });
    const label = index ? `${trUI("Informe anterior ·")} ${verdict(report)}` : trUI('Ver informe y fuentes');
    return fold(`hypothesis-report:${h.id}:${index}`, date ? `${label} · ${date}` : label, diagnostics(report));
  }).join('');
}

// Shown before the estimate, which may itself require remote token counting.
export function researchNotice(connection = {}, task = true) {
  if (connection.demo) return trUI('Esta demo funciona sin IA y se borra al cerrarla.');
  if (!connection.webReady) return connection.webProvider === 'off'
    ? trUI('La investigación web está desactivada.')
    : trUI('Revisa el proveedor de investigación y sus credenciales en Configuración.');
  if (connection.webProvider === 'searxng') {
    const recipient = connection.localModel ? trUI('Ollama en este equipo') : connection.providerLabel;
    return trUI('La estimación es local. Al confirmar, SearXNG busca el título de la tarea y puede enviarlo a otros buscadores.') + ' ' +
      (task ? trUI('El modelo recibe la tarea, la pregunta, las citas elegidas y los resultados.')
        : trUI('El modelo recibe el contexto de la ficha y los resultados.')) + ' · ' + recipient;
  }
  return task ? trUI('Al estimar el coste, Anthropic recibe la tarea, la pregunta y las citas elegidas. Las demás notas se quedan aquí.')
    : trUI('Anthropic recibe el contexto de la ficha para estimar el coste y, si confirmas, realiza la investigación.');
}

function hypothesisRow(h, quotes, { busy, canResearch, reason, confirmId, confirmHTML, connection }) {
  const ids = idsOf(h);
  const selected = ids.map(id => quotes.find(item => item.id === id)).filter(Boolean);
  const stale = h.stale || selected.length !== ids.length;
  const status = [h.archived ? trUI('Archivada') : h.active ? trUI('Informe en uso') : h.inUse ? trUI('Informe anterior en uso') : '', verdict(h.report),
    stale ? trUI('Citas modificadas') : ''].filter(Boolean).join(' · ');
  const note = h.report && !h.active && !h.canActivate ? trUI(h.activationReason) || trUI(h.report.citationDiagnostics?.reason) : '';
  const button = (action, label, style = 'text-button', disabled = false, modal = false) =>
    `<button type="button" class="${style}" data-hypothesis-${action}="${esc(h.id)}" data-focus-key="hypothesis-${action}:${esc(h.id)}"${modal ? ' aria-haspopup="dialog"' : ''}${locked(busy || disabled)}>${label}</button>`;
  const draft = [[trUI('Alternativa actual'), h.alternative], [trUI('Limitación por comprobar'), h.limitation], [trUI('Pregunta'), h.question], [trUI('Solución propuesta'), h.solution], [trUI('Prueba propuesta'), h.test]]
    .filter(([, value]) => text(value)).map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(text(value))}</dd></div>`).join('');
  const details = `${draft ? `<dl class="hypothesis-notes">${draft}</dl>` : ''}
    ${stale ? `<p>${trUI("La ficha ha cambiado. Revisa las citas disponibles antes de volver a investigar.")}</p>` : ''}
    ${selected.map(testimony).join('')}
    ${h.archived ? '' : `<div class="hypothesis-actions">
      ${h.report ? button('copy', trUI('Crear una variante'), 'text-button', !quotes.length, true)
        : button('edit', trUI('Editar hipótesis'), 'text-button', !quotes.length, true)}
      ${(h.inUse || h.active) ? `<p class="source-note">${trUI("Elige otro informe antes de archivar esta hipótesis.")}</p>` : button('archive', trUI('Archivar'))}
    </div>`}`;
  const sources = `${plural(selected.length, trUI('cita'), trUI('citas'))} · ${plural(h.originCount, trUI('origen con enlace'), trUI('orígenes con enlace'))}`;
  const blocked = !h.canResearch || !canResearch;
  const prompt = h.id === confirmId && confirmHTML;
  const activation = h.canActivate && !h.active && !stale && h.report;
  const action = h.archived ? button('restore', trUI('Restaurar'), 'button small') : prompt || `
    ${activation ? button('activate', trUI('Usar este informe'), 'button small', false, true) : ''}
    ${button('research', h.report ? trUI('Repetir investigación') : trUI('Investigar esta tarea'), h.report ? 'text-button' : 'button small', blocked)}
    ${!blocked && !h.report ? `<p class="source-note">${esc(researchNotice(connection))}</p>` : ''}
    ${blocked && (h.reason || reason) ? `<p class="source-note">${esc(text(trUI(h.reason) || reason))}</p>` : ''}`;
  return `<article class="hypothesis-entry" data-hypothesis-id="${esc(h.id)}">
    <h4>${esc(text(h.task, 160))}</h4>
    <p class="source-note">${esc(status)}</p>
    ${h.researchError ? `<p class="form-error">${esc(text(h.researchError?.message || h.researchError) || trUI('La investigación de esta tarea no pudo completarse.'))}</p>` : ''}
    ${note && !h.archived ? `<p>${esc(text(note))}</p>` : ''}
    ${fold(`hypothesis-detail:${h.id}`, `${trUI("Ver hipótesis ·")} ${sources}`, details)}
    ${h.report ? reports(h) : ''}
    <div class="hypothesis-actions">${action}</div>
  </article>`;
}

function showPrimary(card) {
  const round = card.round ?? interviewRound(card).summary;
  const last = rows(card.contrastTests).at(-1);
  const waiting = card.waitingCondition || ((card.lastTest ?? last?.outcome) === 'waiting'
    && (card.testAt ?? last?.createdAt) >= (card.signalsUpdatedAt ?? 0)
    && (!last || last.researchRevision === card.researchRevision));
  return !card.idea && !card.eligibility?.canIdea && !card.conflict && !conflictingTest(card)
    && !waiting && !(round.completed >= 5 && round.decision !== 'continue');
}

export function renderHypotheses(card, { locked: busy = false, confirmId = '', confirmHTML = '', canResearch = true, reason = '', connection } = {}) {
  if (!editable(card)) return '';
  const quotes = evidence(card);
  const items = rows(card.hypotheses).filter(item => text(item.id));
  const open = items.filter(item => !item.archived);
  const archived = items.filter(item => item.archived);
  const id = esc(card.id), version = esc(card.caseVersion);
  const options = { busy: busy || !version, canResearch, reason, confirmId, confirmHTML, connection };
  const list = entries => entries.map(h => hypothesisRow(h, quotes, options)).join('');
  return `<section class="hypotheses" data-hypothesis-card="${id}" data-case-version="${version}" aria-label="${trUI("Hipótesis por tarea")}">
    <div class="hypothesis-start">
      <div><h3>${trUI("Hipótesis por tarea")}</h3>
        <p>${quotes.length ? trUI('Parte de una cita y ajusta una propuesta sin IA ni coste. Puedes investigar cada tarea por separado.')
          : trUI('Falta una cita verificada para explorar una tarea.')}</p>
      </div>
      <button type="button" class="button${!open.length && showPrimary(card) ? ' primary' : ''}"
        data-hypothesis-new="${id}" data-case-version="${version}" data-focus-key="hypothesis-new:${id}" aria-haspopup="dialog"${locked(options.busy || !quotes.length)}>
        ${icon('plus')} ${open.length ? trUI('Nueva hipótesis') : card.research?.addressable === false ? trUI('Acotar la tarea') : trUI('Explorar hipótesis')}
      </button>
    </div>
    ${list(open)}
    ${archived.length ? fold(`hypothesis-archive:${card.id}`, `${trUI("Archivadas (")}${archived.length})`, list(archived)) : ''}
  </section>`;
}

function editor(quotes, seed, selected, connection) {
  const options = quotes.map((q, index) =>
    `<option value="${esc(q.id)}"${q.id === seed ? ' selected' : ''}>${index + 1} · ${esc(excerpt(q.problem || q.quote, 120))}</option>`).join('');
  const extra = quotes.map(q => `<div class="task-quote"${q.id === seed ? ' hidden' : ''}>
    <label><input type="checkbox" name="additional" value="${esc(q.id)}"${selected.includes(q.id) && q.id !== seed ? ' checked' : ''}>
      <span>«${esc(text(q.quote, 4000))}»</span></label>${quoteLink(q)}
  </div>`).join('');
  return `<label class="form-label" for="hypothesis-seed">${trUI("Cita de partida")}</label>
    <select name="seed" id="hypothesis-seed" required autofocus>
      ${seed ? '' : `<option value="">${trUI("Elige una cita de esta ficha")}</option>`}${options}
    </select>
    <div data-testimony></div>
    ${quotes.length > 1 ? `<details class="fold hypothesis-extra">
      <summary>${trUI("Añadir citas de la misma tarea")} ${icon('chevron')}</summary>${extra}
    </details>` : ''}
    <p class="field-help" data-selection role="status"></p>
    <div class="hypothesis-proposal">
      <h3>${trUI("Propuesta editable")}</h3>
      <p class="field-help">${trUI("La sugerencia parte de la cita inicial. Sirve para diseñar una prueba y aún está por comprobar.")}</p>
      <p class="field-help" data-changed role="status" hidden></p>
      <label class="form-label" for="hypothesis-task">${trUI("Tarea concreta")}</label>
      <textarea name="task" id="hypothesis-task" rows="2" minlength="3" maxlength="160" required></textarea>
      <label class="form-label" for="hypothesis-alternative">${trUI("Alternativa actual")} <span>${trUI("(opcional)")}</span></label>
      <textarea name="alternative" id="hypothesis-alternative" rows="2" maxlength="500"></textarea>
      <label class="form-label" for="hypothesis-limitation">${trUI("¿Qué paso sigue fallando?")} <span>${trUI("(opcional)")}</span></label>
      <textarea name="limitation" id="hypothesis-limitation" rows="2" maxlength="500"></textarea>
      <label class="form-label" for="hypothesis-question">${trUI("Pregunta para investigar")} <span>${trUI("(opcional)")}</span></label>
      <textarea name="question" id="hypothesis-question" rows="3" maxlength="500"></textarea>
      <label class="form-label" for="hypothesis-solution">${trUI("Posible solución")} <span>${trUI("(opcional)")}</span></label>
      <textarea name="solution" id="hypothesis-solution" rows="3" maxlength="500"></textarea>
      <label class="form-label" for="hypothesis-test">${trUI("¿Qué prueba la descartaría?")} <span>${trUI("(opcional)")}</span></label>
      <textarea name="test" id="hypothesis-test" rows="4" maxlength="500"></textarea>
    </div>
    <p class="dialog-text">${trUI("Guardar es gratis y local.")} ${esc(researchNotice(connection))}</p>`;
}

function bindEditor(form, quotes, initial) {
  const field = name => form.elements.namedItem(name);
  const seed = field('seed');
  const lead = () => quotes.find(q => q.id === seed.value);
  const checks = [...form.querySelectorAll('[name="additional"]')];
  const evidenceIds = () => [seed.value, ...checks.filter(box => box.checked && box.value !== seed.value).map(box => box.value)].filter(Boolean);
  const draft = () => ({
    ...Object.fromEntries(fields.map(name => [name, field(name).value])),
    evidenceIds: evidenceIds(),
  });
  const updateCount = () => {
    const ids = evidenceIds(), selected = quotes.filter(q => ids.includes(q.id));
    const origins = independentOrigins(selected);
    const full = ids.length >= maxSelected;
    for (const box of checks) box.disabled = full && !box.checked;
    form.querySelector('[data-selection]').textContent = plural(ids.length, trUI('cita elegida'), trUI('citas elegidas'))
      + (origins ? ` · ${plural(origins, trUI('origen con enlace'), trUI('orígenes con enlace'))}` : trUI('. Para investigar, incluye una cita con enlace.'))
      + (full ? ` ${trUI("· Para añadir otra, quita antes una de las 30 citas.")}` : '');
  };
  let suggested = suggestHypothesis(lead());
  function selectCue(first) {
    const proposal = suggestHypothesis(lead());
    const changed = form.querySelector('[data-changed]');
    let kept = false;
    for (const name of fields) {
      const fieldNode = field(name);
      if (first) fieldNode.value = initial ? text(initial[name], name === 'task' ? 160 : 500) : proposal[name];
      else if (fieldNode.value === suggested[name]) fieldNode.value = proposal[name];
      else kept = true;
    }
    suggested = proposal;
    changed.hidden = !kept;
    changed.textContent = kept ? trUI('Conservamos los campos que cambiaste. Revisa si aún encajan con la nueva cita.') : '';
    form.querySelector('[data-testimony]').innerHTML = lead() ? testimony(lead()) : '';
    for (const box of checks) {
      const primary = box.value === seed.value;
      if (primary) box.checked = false;
      box.closest('.task-quote').hidden = primary;
    }
    updateCount();
  }
  seed.addEventListener('change', () => selectCue(false));
  for (const box of checks) box.addEventListener('change', updateCount);
  selectCue(true);
  return { values: draft, updateCount };
}

function activationWarning(h) {
  return `<p class="dialog-text"><strong>${esc(text(h.task, 160))}</strong></p>
    <p class="dialog-text">${trUI("Este informe pasará a ser el vigente de la ficha. Tendrás que revisar las entrevistas, la idea, el laboratorio y el prototipo que dependan del anterior.")}</p>
    <p class="dialog-text">${trUI("Cambiar de informe es gratis. Generar la idea tiene coste y se solicita por separado.")}</p>`;
}

function openEditor({ doc, save, trigger, card, action, h, caseVersion, drafts, connection }) {
  const editing = action === 'edit', activating = action === 'activate';
  const key = JSON.stringify([card.id, action, h?.id]);
  const draft = drafts.get(key);
  const initial = draft?.data ?? h;
  const quotes = evidence(card);
  const selected = idsOf(initial);
  const seed = initial ? quotes.find(q => q.id === selected[0])?.id : quotes[0]?.id;
  const title = activating ? trUI('Usar este informe') : editing ? trUI('Editar hipótesis') : initial ? trUI('Nueva hipótesis') : trUI('Explorar hipótesis');
  const submit = activating ? trUI('Usar este informe') : editing ? trUI('Guardar cambios') : trUI('Guardar hipótesis');
  const dialog = doc.createElement('dialog');
  dialog.id = 'hypothesis-dialog';
  dialog.setAttribute('aria-labelledby', 'hypothesis-title');
  dialog.innerHTML = `<form autocomplete="off">
    <div class="dialog-heading">
      <h2 id="hypothesis-title">${title}</h2>
      <button type="button" class="icon-button" data-close aria-label="${activating ? trUI('Cerrar') : trUI('Cerrar y conservar el borrador en esta página')}">${icon('close')}</button>
    </div>
    <div class="dialog-body">
      ${activating ? activationWarning(h) : editor(quotes, seed, selected, connection)}
      <p class="form-error" tabindex="-1" role="alert" hidden></p>
    </div>
    <div class="dialog-footer">
      <button type="button" class="button" data-discard>${trUI("Cancelar")}</button>
      <button type="submit" class="button primary">${submit}</button>
    </div>
  </form>`;
  const form = dialog.querySelector('form');
  const error = form.querySelector('[role="alert"]');
  const { values, updateCount } = activating ? {} : bindEditor(form, quotes, initial);
  const baseline = values && JSON.stringify(values());
  if (!activating && (draft && draft.caseVersion !== caseVersion || selected.some(id => !quotes.some(q => q.id === id)))) {
    error.textContent = trUI('La ficha cambió. Revisa qué citas siguen disponibles antes de guardar.');
    error.hidden = false;
    form.querySelector('.dialog-body').prepend(error);
  }
  let busy = false;
  const saving = value => {
    busy = value;
    for (const element of form.elements) element.disabled = busy;
    if (!busy) updateCount?.();
    form.setAttribute('aria-busy', String(busy));
  };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  form.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  form.querySelector('[data-discard]').addEventListener('click', () => dialog.close('discard'));
  dialog.addEventListener('close', () => {
    if (!dialog.returnValue && values && (draft || baseline !== JSON.stringify(values()))) {
      drafts.set(key, { caseVersion, data: values() });
    } else drafts.delete(key);
    dialog.remove();
    if (dialog.returnValue !== 'saved') {
      const target = trigger.isConnected ? trigger
        : [...doc.querySelectorAll('[data-focus-key]')].find(item => item.dataset.focusKey === trigger.dataset.focusKey);
      target?.focus({ preventScroll: true });
    }
  }, { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const body = activating ? { action, hypothesisId: h.id, caseVersion }
      : { action: 'save', caseVersion, ...(editing ? { hypothesisId: h.id } : {}), ...values() };
    if (!activating && (body.task.trim().length < 3 || !body.evidenceIds.length || body.evidenceIds.length > maxSelected)) {
      error.textContent = trUI('Elige de 1 a 30 citas y escribe una tarea de al menos tres caracteres.');
      error.hidden = false;
      error.focus();
      return;
    }
    error.hidden = true;
    saving(true);
    try {
      await save(card.id, body);
      dialog.close('saved');
    } catch (reason) {
      saving(false);
      error.textContent = reason?.message || trUI('No se pudo guardar la hipótesis.');
      error.hidden = false;
      error.focus();
    }
  });
  doc.body.append(dialog);
  dialog.showModal();
}

const actions = ['new', 'edit', 'copy', 'research', 'activate', 'archive', 'restore'];
const selector = actions.map(action => `[data-hypothesis-${action}]`).join(',');

export function installHypotheses({ doc = globalThis.document, getCard, save, research, notify, getConnection = () => ({}) }) {
  const drafts = new Map();
  doc?.addEventListener('click', async event => {
    const trigger = event.target.closest?.(selector);
    if (!trigger || trigger.disabled || event.defaultPrevented || doc.querySelector('dialog[open]')) return;
    const action = actions.find(item => trigger.hasAttribute(`data-hypothesis-${item}`));
    const id = trigger.dataset.hypothesisNew ?? trigger.closest('[data-hypothesis-card]')?.dataset.hypothesisCard;
    const caseVersion = trigger.closest('[data-case-version]')?.dataset.caseVersion;
    const card = getCard(id);
    const hypothesisId = trigger.getAttribute(`data-hypothesis-${action}`);
    const h = rows(card?.hypotheses).find(item => item.id === hypothesisId);
    if (!editable(card) || !caseVersion || caseVersion !== card.caseVersion || (action !== 'new' && !h)) {
      notify(trUI('La ficha cambió. Vuelve a abrir la tarea.'), true);
      return;
    }
    try {
      if (action === 'research') return await research(id, hypothesisId);
      if (action === 'archive' || action === 'restore') {
        if ((h.inUse || h.active) && action === 'archive') return;
        trigger.disabled = true;
        await save(id, { action, caseVersion, hypothesisId });
        return;
      }
      if (action === 'activate' ? !h.canActivate || h.active || !h.report || h.stale
        : !evidence(card).length || (action === 'edit' && h.report)) return;
      openEditor({ doc, save, trigger, card, action, h: action === 'new' ? null : h, caseVersion, drafts, connection:getConnection() });
    } catch (error) {
      trigger.disabled = false;
      notify(error?.message || trUI('No se pudo completar la acción.'), true);
    }
  });
}
