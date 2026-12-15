(() => {
  'use strict';

  const demo = globalThis.AssayDemo;
  const board = document.getElementById('board');
  if (!demo) {
    board.textContent = 'No se pudieron cargar las fichas de prueba.';
    return;
  }

  const { actions, clean, escape, money, stages } = demo;
  const session = demo.open('tablero');
  const activeStages = ['inbox', 'research', 'test', 'ready'];
  const archiveStages = ['paused', 'closed'];
  const stageNav = document.getElementById('stage-nav');
  const archive = document.getElementById('archive');
  const archiveBoard = document.getElementById('archive-board');
  const boardAnnouncement = document.getElementById('board-announcement');
  const filters = document.getElementById('board-filters');
  const search = document.getElementById('idea-search');
  const nicheFilter = document.getElementById('idea-niche');
  const scopeFilter = document.getElementById('idea-scope');
  const filterSummary = document.getElementById('filter-summary');
  const filterResults = document.getElementById('filter-results');
  const matchingStages = document.getElementById('matching-stages');
  const dialog = document.getElementById('case-dialog');
  const caseStage = document.getElementById('case-stage');
  const caseBody = document.getElementById('case-body');
  const caseActions = document.getElementById('case-actions');
  const reset = document.getElementById('reset-dialog');
  const resetOpen = document.getElementById('reset-open');

  let visibleStage = 'inbox';
  let selectedId = null;
  let openedFrom = null;
  let moved = false;
  let confirmation = null;
  let archiveBeforeFilter = false;
  let wasFiltering = false;

  const label = stage => escape(stages[stage]);
  const noun = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;
  const evidenceCount = item => Number(item.origins) || 0;
  const originsLabel = item => noun(evidenceCount(item), 'origen', 'orígenes');
  const searchableText = item => clean(`${item.title} ${item.niche}`);
  const textMatches = (words, text) => words.every(word => text.includes(word));
  const card = (item, words) => `<li><button type="button" class="card" data-case-id="${escape(item.id)}" aria-haspopup="dialog">
      <span class="card-copy">
        <span class="card-title">${escape(item.title)}</span>
        <span class="card-niche">${escape(item.niche)}</span>
        <span class="card-evidence">${originsLabel(item)}${item.verdict ? ` · ${escape(item.verdict)}` : ''}</span>
        ${words.length && !textMatches(words, searchableText(item)) ? `<span class="card-quote">«${escape(item.quote)}»</span>` : ''}
      </span>
      <span class="card-arrow" aria-hidden="true"></span>
    </button></li>`;

  function lane(stage, items, words, filtering) {
    const empty = filtering ? 'Sin coincidencias en esta etapa' : 'Sin fichas en esta etapa';
    return `<section class="lane" data-stage="${stage}"${stage === visibleStage ? ' data-current' : ''} aria-labelledby="lane-${stage}">
      <header class="lane-heading">
        <h2 id="lane-${stage}" tabindex="-1">${label(stage)}</h2>
        <span class="lane-count" aria-label="${noun(items.length, 'ficha', 'fichas')}">${items.length}</span>
      </header>
      <ul class="lane-list">${items.length ? items.map(item => card(item, words)).join('') : `<li class="lane-empty">${empty}</li>`}</ul>
    </section>`;
  }

  function renderBoard({ revealArchive = false } = {}) {
    const items = session.get();
    const words = clean(search.value).trim().split(/\s+/).filter(Boolean);
    const niche = nicheFilter.value;
    const scope = scopeFilter.value;
    const filtering = Boolean(words.length || niche || scope);
    const inScope = scope === 'origins' ? item => evidenceCount(item) >= 3
      : scope === 'decision' ? item => activeStages.includes(item.stage) && actions(item).some(action => action.primary)
      : () => true;
    const matches = items.filter(item => (!niche || item.niche === niche) && inScope(item)
      && textMatches(words, `${searchableText(item)} ${clean(item.quote)}`));
    const grouped = Object.fromEntries([...activeStages, ...archiveStages].map(stage =>
      [stage, matches.filter(item => item.stage === stage)]));
    const archived = archiveStages.reduce((sum, stage) => sum + grouped[stage].length, 0);
    if (filtering && !wasFiltering) archiveBeforeFilter = archive.open;
    if (!filtering && wasFiltering) archive.open = archiveBeforeFilter;
    if (revealArchive && filtering && archived) archive.open = true;
    wasFiltering = filtering;
    document.getElementById('archive-count').textContent = archived;
    filterSummary.hidden = !filtering;
    filterResults.textContent = filtering ? noun(matches.length, 'ficha encontrada', 'fichas encontradas') : '';
    const shortcuts = filtering && !grouped[visibleStage].length
      ? [...activeStages, ...archiveStages].filter(stage => grouped[stage].length > 0) : [];
    matchingStages.hidden = shortcuts.length === 0;
    matchingStages.innerHTML = shortcuts.map(stage =>
      `<button class="text-button" type="button" data-jump-stage="${stage}">Ver en «${label(stage)}»</button>`).join('');
    stageNav.innerHTML = activeStages.map(stage =>
      `<button type="button" class="stage-button" aria-pressed="${stage === visibleStage}" data-select-stage="${stage}"><span>${label(stage)}</span><span>${grouped[stage].length}</span></button>`).join('');
    board.innerHTML = activeStages.map(stage => lane(stage, grouped[stage], words, filtering)).join('');
    archiveBoard.innerHTML = archiveStages.map(stage => lane(stage, grouped[stage], words, filtering)).join('');
  }

  const sections = [
    ['signal', 'Señal'],
    ['research', 'Investigación'],
    ['idea', 'Idea'],
    ['history', 'Historial'],
  ];
  document.getElementById('case-nav').innerHTML = sections.map(([id, title]) =>
    `<a href="#case-${id}" data-case-section="${id}">${title}</a>`).join('');

  const outcomeLabels = {
    investigate: 'Investigación guardada',
    shape: 'Idea guardada',
    lab: 'Ensayo guardado',
    prototype: 'Prototipo disponible',
    neighborhood: 'Consulta al barrio guardada',
    prepare: 'Entrevistas preparadas',
    decline: 'Entrevistas descartadas',
  };

  function actionOutcome(item, feedback) {
    if (!feedback) return '';
    const change = feedback.from !== item.stage
      ? `<span class="sr-only">Ficha movida de</span><span>${label(feedback.from)}</span><span aria-hidden="true">→</span>
        <span class="sr-only">a</span><strong>${label(item.stage)}</strong>`
      : `<strong>${escape(outcomeLabels[feedback.action] || 'Cambio guardado')}</strong>`;
    return `<p id="action-result" class="action-result" tabindex="-1">${change}</p>`;
  }

  function renderDetails(item, feedback = null) {
    caseStage.textContent = stages[item.stage];
    const available = actions(item);
    const renderButton = action =>
      `<button class="${action.primary ? 'solid-button' : 'quiet-button'}" type="button" data-action="${escape(action.id)}">${escape(action.label)}</button>`;
    const primary = available.find(action => action.primary);
    caseActions.innerHTML = primary ? `<div class="case-action-slot">${renderButton(primary)}</div>` : '';
    const slot = (ids, extra = '') => {
      const buttons = available.filter(action => ids.includes(action.id) && !action.primary).map(renderButton).join('');
      const result = ids.includes(feedback?.action) ? actionOutcome(item, feedback) : '';
      return result || buttons || extra
        ? `<div class="case-action-slot">${result}${buttons || extra ? `<div class="button-row">${extra}${buttons}</div>` : ''}</div>`
        : '';
    };
    const evidence = item.evidence.map(entry =>
      `<li><strong>${escape(entry.title)}</strong><p>${escape(entry.text)}</p></li>`).join('');
    const history = item.history.map(entry =>
      `<li><strong>${escape(entry.label)}</strong>${entry.note ? `<p>${escape(entry.note)}</p>` : ''}</li>`).reverse().join('');
    const stateNote = archiveStages.includes(item.stage) && item.note
      ? `<p class="case-state-note">${escape(item.note)}</p>` : '';
    const researchEvidence = item.research && item.assessment === 'supported' && item.researchEvidence
      ? `<blockquote class="research-excerpt">${escape(item.researchEvidence)}</blockquote>` : '';
    const research = item.research
      ? `${item.verdict ? `<p class="verdict">${escape(item.verdict)}</p>` : ''}<p>${escape(item.research)}</p>${researchEvidence}`
      : '<p class="section-note">Aún no hay investigación</p>';
    const historyList = history ? `<ol class="case-history">${history}</ol>` : '<p class="section-note">Aún no hay cambios</p>';
    const body = content => content ? `<p>${escape(content)}</p>` : '';
    const subsection = (title, content) => content
      ? `<div class="case-subsection"><h4>${title}</h4>${content}</div>` : '';
    const interview = item.interviewDecision === 'ready'
      ? '<p class="verdict">Preparadas</p>'
      : item.interviewDecision === 'declined' ? '<p class="verdict">Descartadas</p>' : '';
    const preview = item.prototype && demo.previewHref
      ? `<a class="quiet-button" href="${escape(demo.previewHref(item, 'tablero'))}">Ver prototipo</a>` : '';
    const shape = slot(['shape']);
    const ideaNote = !available.some(action => action.id === 'shape') && !item.idea
      ? `<p class="section-note">${archiveStages.includes(item.stage) ? 'Sin idea' : 'Hace falta una investigación que recomiende explorar'}</p>` : '';
    caseBody.innerHTML = `<h2 id="case-title" tabindex="-1">${escape(item.title)}</h2>
      <p class="detail-niche">${escape(item.niche)} · ${noun(evidenceCount(item), 'origen de prueba', 'orígenes de prueba')}</p>
      ${stateNote}${slot(['hold', 'discard', 'reopen'])}
      <section id="case-signal" class="detail-section" aria-labelledby="case-signal-title">
        <h3 id="case-signal-title" tabindex="-1">Señal</h3>
        <figure class="source-quote"><blockquote>«${escape(item.quote)}»</blockquote><figcaption>${escape(item.origin)}</figcaption></figure>
        <p>${escape(item.description)}</p>
        ${evidence ? `<details class="detail-fold"><summary>Evidencia de prueba</summary><ul>${evidence}</ul></details>` : ''}
      </section>
      <section id="case-research" class="detail-section" aria-labelledby="case-research-title">
        <h3 id="case-research-title" tabindex="-1">Investigación</h3>
        ${research}${slot(['investigate'])}
        ${subsection('Barrio Vivo', body(item.neighborhood) + slot(['neighborhood']))}
      </section>
      <section id="case-idea" class="detail-section" aria-labelledby="case-idea-title">
        <h3 id="case-idea-title" tabindex="-1">Idea</h3>
        ${body(item.idea)}${ideaNote}${shape}
        ${subsection('Entrevistas', interview + body(item.interviewNote) + slot(['prepare', 'decline']))}
        ${subsection('Ensayo simulado', body(item.lab) + slot(['lab']))}
        ${subsection('Prototipo', slot(['prototype'], preview))}
      </section>
      <section id="case-history" class="detail-section" aria-labelledby="case-history-title">
        <h3 id="case-history-title" tabindex="-1">Historial</h3>
        ${historyList}
      </section>`;
  }

  const confirmLabels = {
    investigate: 'Simular investigación',
    shape: 'Simular la idea',
    prepare: 'Guardar preparación',
    decline: 'Confirmar descarte de entrevistas',
    lab: 'Simular el ensayo',
    prototype: 'Generar prototipo de prueba',
    neighborhood: 'Simular consulta al barrio',
    hold: 'Confirmar espera',
    discard: 'Confirmar archivo',
    reopen: 'Confirmar reapertura',
  };
  const noteLabels = {
    prepare: 'Qué quieres comprobar',
    decline: 'Motivo (opcional)',
    discard: 'Motivo del archivo',
    reopen: 'Evidencia nueva',
  };

  function openCase(id, trigger) {
    const item = session.get().find(candidate => candidate.id === id);
    if (!item) return;
    selectedId = id;
    openedFrom = trigger;
    moved = false;
    confirmation = null;
    renderDetails(item);
    dialog.showModal();
    caseBody.scrollTop = 0;
    document.getElementById('case-title').focus();
  }

  function renderConfirmation(action, slot) {
    const context = Number.isFinite(action.cost) && action.cost > 0
      ? `Reserva inicial de ejemplo ${money(action.cost)} · Gasto real 0 USD`
      : 'Gasto real 0 USD';
    const hasNote = action.note || action.id === 'decline';
    const note = hasNote ? `<label for="action-note">${noteLabels[action.id] || 'Nota'}
      <textarea name="note" id="action-note" rows="2"${action.note ? ' required minlength="3"' : ''} maxlength="500" aria-describedby="confirm-help"></textarea></label>` : '';
    confirmation = { action, slot, before: slot.innerHTML };
    slot.innerHTML = `<form class="confirm-form" aria-labelledby="action-title">
      <p class="confirm-title" id="action-title">${escape(action.label)}</p>
      <p id="confirm-help" class="form-help">${escape(context)}</p>
      ${note}
      <p class="form-error" id="action-error" role="alert" hidden></p>
      <div class="button-row">
        <button type="submit" class="solid-button${action.id === 'discard' ? ' is-danger' : ''}"${hasNote ? '' : ' aria-describedby="confirm-help"'}>${escape(confirmLabels[action.id] || action.label)}</button>
        <button type="button" class="quiet-button" data-cancel-action>Cancelar</button>
      </div>
    </form>`;
    slot.querySelector(action.note ? 'textarea' : '[data-cancel-action]').focus();
  }

  function closeConfirmation({ focus = false } = {}) {
    if (!confirmation) return;
    const { action, slot, before } = confirmation;
    confirmation = null;
    slot.innerHTML = before;
    if (focus) slot.querySelector(`[data-action="${action.id}"]`)?.focus();
  }

  function focusCard(id) {
    const target = Array.from(document.querySelectorAll('[data-case-id]')).find(button =>
      button.dataset.caseId === id && button.getClientRects().length > 0);
    if (target && moved) target.dataset.landed = '';
    (target || search).focus();
  }

  const niches = [...new Set(session.get().map(item => item.niche))].sort((a, b) => a.localeCompare(b, 'es'));
  niches.forEach(niche => nicheFilter.add(new Option(niche, niche)));
  if (demo.panelLinks?.length) {
    document.getElementById('panel-links-list').innerHTML = demo.panelLinks.map(link =>
      `<li><a href="${escape(link.href)}" target="_blank" rel="noopener">${escape(link.text)}</a></li>`).join('');
    document.getElementById('panel-links').hidden = false;
  }
  const applyFilters = () => renderBoard({ revealArchive: true });
  filters.addEventListener('submit', event => event.preventDefault());
  search.addEventListener('input', applyFilters);
  nicheFilter.addEventListener('change', applyFilters);
  scopeFilter.addEventListener('change', applyFilters);
  document.getElementById('clear-filters').addEventListener('click', () => {
    filters.reset();
    renderBoard();
    search.focus();
  });
  matchingStages.addEventListener('click', event => {
    const stage = event.target.closest('[data-jump-stage]')?.dataset.jumpStage;
    if (!stage) return;
    if (archiveStages.includes(stage)) archive.open = true;
    else {
      visibleStage = stage;
      renderBoard();
    }
    document.getElementById(`lane-${stage}`).focus();
  });

  stageNav.addEventListener('click', event => {
    const button = event.target.closest('[data-select-stage]');
    if (!button || button.dataset.selectStage === visibleStage) return;
    visibleStage = button.dataset.selectStage;
    renderBoard();
    stageNav.querySelector('[aria-pressed="true"]').focus();
  });

  document.getElementById('tablero').addEventListener('click', event => {
    const button = event.target.closest('[data-case-id]');
    if (button) openCase(button.dataset.caseId, button);
  });

  document.getElementById('case-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    const id = selectedId;
    selectedId = null;
    confirmation = null;
    if (id) {
      if (!moved && openedFrom?.isConnected) openedFrom.focus();
      else focusCard(id);
    }
    openedFrom = null;
  });

  dialog.addEventListener('click', event => {
    const section = event.target.closest('[data-case-section]')?.dataset.caseSection;
    if (section) {
      event.preventDefault();
      const heading = document.getElementById(`case-${section}-title`);
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
      return;
    }
    if (event.target.closest('[data-cancel-action]')) {
      closeConfirmation({ focus: true });
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const item = session.get().find(candidate => candidate.id === selectedId);
    const action = item && actions(item).find(candidate => candidate.id === button.dataset.action);
    const slot = button.closest('.case-action-slot');
    if (!action || !slot) return;
    closeConfirmation();
    renderConfirmation(action, slot);
  });

  dialog.addEventListener('submit', event => {
    event.preventDefault();
    if (!confirmation || !selectedId) return;
    const from = session.get().find(item => item.id === selectedId)?.stage;
    const note = String(new FormData(event.target).get('note') ?? '').trim();
    const action = confirmation.action.id;
    const result = session.act(selectedId, action, note);
    if (!result.ok) {
      const error = document.getElementById('action-error');
      error.textContent = result.error;
      error.hidden = false;
      event.target.querySelector('textarea')?.focus();
      return;
    }
    confirmation = null;
    const { item } = result;
    moved ||= from !== item.stage;
    if (activeStages.includes(item.stage)) visibleStage = item.stage;
    if (archiveStages.includes(item.stage)) archive.open = true;
    renderBoard();
    renderDetails(item, { action, from });
    const outcome = document.getElementById('action-result');
    outcome.focus({ preventScroll: true });
    outcome.scrollIntoView({ block: 'nearest' });
  });

  resetOpen.addEventListener('click', () => {
    reset.returnValue = 'cancel';
    reset.showModal();
  });
  reset.addEventListener('close', () => {
    if (reset.returnValue === 'reset') {
      session.reset();
      visibleStage = 'inbox';
      filters.reset();
      wasFiltering = false;
      archive.open = false;
      renderBoard();
      boardAnnouncement.textContent = 'Se restableció el tablero de prueba.';
    }
    resetOpen.focus();
  });

  const requestedId = new URLSearchParams(location.search).get('ficha');
  const requested = requestedId && session.get().find(item => item.id === requestedId);
  if (requested) {
    if (activeStages.includes(requested.stage)) visibleStage = requested.stage;
    if (archiveStages.includes(requested.stage)) archive.open = true;
  }
  renderBoard();
  if (requested) openCase(requested.id);
})();
