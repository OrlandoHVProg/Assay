(() => {
  'use strict';

  const demo = globalThis.AssayDemo;
  const byId = id => document.getElementById(id);
  const surface = byId('ficha');
  if (!demo) {
    surface.textContent = 'No se pudieron cargar las fichas de prueba.';
    return;
  }

  const session = demo.open('mesa');
  const search = byId('find-case');
  const filter = byId('stage-filter');
  const list = byId('inbox-list');
  const inbox = list.closest('.inbox');
  const quickFilter = byId('decision-filter');
  const dialog = byId('decision-dialog');
  const note = byId('decision-note');
  const menuToggle = byId('inbox-toggle');
  const narrow = matchMedia('(max-width: 680px)');
  const views = Object.freeze({ signal: 'Señal', research: 'Investigación', idea: 'Idea', history: 'Historial' });
  const viewKey = 'assay-mesa-lectura';
  const statusLabels = {
    inbox: 'Por revisar',
    research: 'Investigada',
    test: 'Con idea',
    ready: 'Para entrevistar',
    paused: 'En espera',
    closed: 'Archivada',
  };
  const confirmation = {
    investigate: { title: 'Investigar la ficha', button: 'Confirmar investigación', result: 'Investigación de prueba guardada.' },
    shape: { title: 'Dar forma a la idea', button: 'Confirmar idea', result: 'Idea de prueba guardada.' },
    prepare: { title: 'Preparar entrevistas', button: 'Guardar decisión', label: 'Qué quieres comprobar', result: 'Ficha preparada para entrevistas.' },
    decline: { title: 'Descartar entrevistas', button: 'Guardar decisión', label: 'Motivo (opcional)', result: 'Entrevistas descartadas.' },
    lab: { title: 'Ensayar la idea', button: 'Confirmar ensayo', result: 'Ensayo de prueba guardado.' },
    prototype: { title: 'Crear prototipo', button: 'Confirmar prototipo', result: 'Prototipo de prueba listo.' },
    neighborhood: { title: 'Preguntar al barrio', button: 'Confirmar consulta', result: 'Respuesta de prueba guardada.' },
    hold: { title: 'Dejar en espera', button: 'Confirmar espera', result: 'Ficha en espera.' },
    discard: { title: 'Archivar la ficha', button: 'Guardar motivo', label: 'Motivo del archivo', result: 'Ficha archivada. Puedes encontrarla en Archivadas.' },
    reopen: { title: 'Reabrir la ficha', button: 'Guardar motivo', label: 'Qué justifica reabrirla', result: 'Ficha reabierta.' },
    reset: { title: 'Restablecer datos de prueba', button: 'Restablecer datos', result: 'Datos de prueba restablecidos.' },
  };
  const resultsView = { investigate: 'research', neighborhood: 'research', shape: 'idea', lab: 'idea', prototype: 'idea', prepare: 'idea', decline: 'idea', reopen: 'signal' };
  const pendingStages = new Set(['inbox', 'research', 'test']);

  const esc = demo.escape;
  const trail = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  let items = session.get();
  const initialId = items.find(item => item.id === 'taxi')?.id ?? items[0]?.id;
  let selected = initialId;
  const reading = new Map();
  let pending = null;
  let feedbackTimer;

  Object.entries(demo.stages).forEach(([id, label]) => {
    filter.append(new Option(label, id));
  });
  const panelLinks = Array.isArray(demo.panelLinks) ? demo.panelLinks : [];
  byId('panel-links').innerHTML = panelLinks.map(({href, text}) => {
    const target = location.protocol === 'file:' && href.startsWith('/') ? `http://127.0.0.1:4317${href}` : href;
    return `<li><a href="${esc(target)}">${esc(text)}</a></li>`;
  }).join('');
  byId('panel-menu').hidden = !panelLinks.length;
  byId('panel-menu').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !byId('panel-menu').open) return;
    event.preventDefault();
    byId('panel-menu').open = false;
    byId('panel-menu').querySelector('summary').focus();
  });
  try {
    const saved = JSON.parse(sessionStorage.getItem(viewKey) || 'null');
    if (items.some(item => item.id === saved?.selected)) selected = saved.selected;
    if (typeof saved?.query === 'string') search.value = saved.query;
    if ([...filter.options].some(option => option.value === saved?.filter)) filter.value = saved.filter;
    for (const [id, view] of Object.entries(saved?.reading || {})) {
      if (items.some(item => item.id === id) && Object.hasOwn(views, view)) reading.set(id, view);
    }
  } catch { /* A file or private window can block session storage. */ }
  const returnUrl = new URL(location.href);
  const returnedId = returnUrl.searchParams.get('ficha');
  if (items.some(item => item.id === returnedId)) {
    selected = returnedId;
    reading.set(returnedId, 'idea');
    returnUrl.searchParams.delete('ficha');
    try { history.replaceState(history.state, '', returnUrl); } catch { /* Some file origins restrict history. */ }
  }

  function rememberView() {
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({selected, query: search.value, filter: filter.value, reading: Object.fromEntries(reading)}));
    } catch { /* Keep navigation within the open page. */ }
  }

  const searchWords = () => demo.clean(search.value).trim().split(/\s+/).filter(Boolean);
  const needsDecision = item => pendingStages.has(item.stage) && item.origins >= 3;

  function matches(words = searchWords(), stage = filter.value) {
    return items.filter(item => {
      const stageMatches = stage === 'all' || (stage === 'decision' ? needsDecision(item) : item.stage === stage);
      const haystack = demo.clean([item.title, item.niche, item.quote, item.description, item.research, item.idea].join(' '));
      return stageMatches && words.every(word => haystack.includes(word));
    });
  }

  function emphasize(value, words) {
    const text = value.normalize('NFC');
    const plain = demo.clean(text);
    if (plain.length !== text.length) return esc(text);
    const ranges = words.map(word => {
      const start = plain.indexOf(word);
      return start < 0 ? null : [start, start + word.length];
    }).filter(Boolean).sort(([a], [b]) => a - b);
    const merged = [];
    for (const [start, end] of ranges) {
      const last = merged.at(-1);
      if (last && last[1] >= start) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    let cursor = 0;
    const marked = merged.map(([start, end]) => {
      const part = `${esc(text.slice(cursor, start))}<mark>${esc(text.slice(start, end))}</mark>`;
      cursor = end;
      return part;
    });
    return marked.join('') + esc(text.slice(cursor));
  }

  function contextFor(item, words) {
    const headline = demo.clean(`${item.title} ${item.niche}`);
    const otherWords = words.filter(word => !headline.includes(word));
    if (!otherWords.length) return '';
    const entry = [item.quote, item.idea, item.description, item.research]
      .find(value => value && otherWords.some(word => demo.clean(value).includes(word)));
    if (!entry) return '';
    const positions = otherWords.map(word => demo.clean(entry).indexOf(word)).filter(index => index !== -1);
    const start = Math.max(0, Math.min(...positions) - 24);
    const end = Math.min(entry.length, start + 96);
    return `${start ? '…' : ''}${emphasize(entry.slice(start, end), words)}${end < entry.length ? '…' : ''}`;
  }

  function renderInbox(found, words) {
    const count = `${found.length} ${found.length === 1 ? 'ficha' : 'fichas'}`;
    list.innerHTML = found.map(item => {
      const id = esc(item.id);
      const context = contextFor(item, words);
      return `<li><button type="button" class="case-choice" data-case="${id}" aria-label="${esc(item.title)}" aria-describedby="case-list-${id}${context ? ` context-${id}` : ''}"${item.id === selected ? ' aria-current="true"' : ''}>
        <strong>${emphasize(item.title, words)}</strong><small id="case-list-${id}">${emphasize(item.niche, words)} · ${esc(statusLabels[item.stage])}</small>${trail}${context ? `<span class="match-context" id="context-${id}">${context}</span>` : ''}
      </button></li>`;
    }).join('');
    byId('inbox-count').textContent = count;
    byId('mobile-count').textContent = count;
    quickFilter.setAttribute('aria-pressed', String(filter.value === 'decision'));
    byId('decision-count').textContent = matches(words, 'decision').length;
    byId('inbox-empty').hidden = found.length > 0;
  }

  function setInboxOpen(open) {
    inbox.dataset.open = String(open);
    menuToggle.setAttribute('aria-expanded', String(open));
    byId('inbox-toggle-text').textContent = open ? 'Ocultar fichas' : 'Ver fichas';
  }

  function button(action, primary = false) {
    if (!action) return '';
    return `<button type="button" class="button ${primary ? 'primary' : 'secondary'}" data-action="${esc(action.id)}">${esc(action.label)}</button>`;
  }

  function signalView(item) {
    const sources = item.evidence ?? [];
    return `<figure class="quote"><blockquote>«${esc(item.quote)}»</blockquote><figcaption>${esc(item.origin)} · ${item.origins} orígenes</figcaption></figure>
      <p class="case-description">${esc(item.description)}</p>
      ${sources.length ? `<ul class="evidence-list">${sources.map(entry => `<li><strong>${esc(entry.title)}</strong><p>${esc(entry.text)}</p></li>`).join('')}</ul>` : ''}`;
  }

  function researchView(item, actions, main) {
    return `${item.verdict ? `<h3>${esc(item.verdict)}</h3>` : ''}
      ${item.research ? `<p>${esc(item.research)}</p>` : '<p class="case-empty">Sin investigación vigente.</p>'}
      ${item.research && item.assessment === 'supported' && item.researchEvidence ? `<figure class="evidence-extract"><blockquote>«${esc(item.researchEvidence)}»</blockquote><figcaption>Cita de prueba</figcaption></figure>` : ''}
      ${actions.investigate && main !== 'investigate' ? `<div class="context-actions">${button(actions.investigate)}</div>` : ''}
      ${item.neighborhood || actions.neighborhood ? `<section class="case-section">
        ${item.neighborhood ? `<h3>Respuesta del barrio simulado</h3><p>${esc(item.neighborhood)}</p>` : ''}
        ${actions.neighborhood && main !== 'neighborhood' ? `<div class="context-actions">${button(actions.neighborhood)}</div>` : ''}
      </section>` : ''}`;
  }

  function ideaView(item, actions, main) {
    const interviewDecision = item.interviewDecision || (item.stage === 'ready' ? 'ready' : '');
    const interviewNote = item.interviewNote || (item.stage === 'ready' ? item.note : '');
    const preview = item.prototype && typeof demo.previewHref === 'function' ? demo.previewHref(item, 'mesa') : '';
    const needsResearch = !item.idea && !actions.shape && !actions.prepare && actions.investigate;
    return `
      ${item.idea ? `<p class="idea-lead">${esc(item.idea)}</p>` : needsResearch ? '<p>Investiga para comprobar si hay una necesidad sin resolver.</p>' : !actions.shape && !actions.prepare ? '<p class="case-empty">Esta ficha no tiene una idea.</p>' : ''}
      ${actions.shape && main !== 'shape' ? `<div class="context-actions">${button(actions.shape)}</div>` : ''}
      ${item.lab || (actions.lab && main !== 'lab') ? `<section class="case-section"><h3>Laboratorio</h3>${item.lab ? `<p>${esc(item.lab)}</p>` : ''}
        ${actions.lab && main !== 'lab' ? `<div class="context-actions">${button(actions.lab)}</div>` : ''}</section>` : ''}
      ${preview || (actions.prototype && main !== 'prototype') ? `<section class="case-section"><h3>Prototipo</h3><div class="context-actions">
        ${preview ? `<a class="button secondary" href="${esc(preview)}">Ver prototipo</a>` : ''}
        ${main !== 'prototype' ? button(actions.prototype) : ''}</div></section>` : ''}
      ${interviewDecision || actions.prepare || actions.decline ? `<section class="case-section"><h3>Entrevistas</h3>
        ${interviewDecision ? `<p><strong>${interviewDecision === 'ready' ? 'Preparadas' : 'Descartadas'}</strong>${interviewNote ? ` · ${esc(interviewNote)}` : ''}</p>` : ''}
        ${(actions.prepare && main !== 'prepare') || actions.decline ? `<div class="context-actions">${main !== 'prepare' ? button(actions.prepare) : ''}${button(actions.decline)}</div>` : ''}
      </section>` : ''}`;
  }

  function historyView(item) {
    const history = item.history ?? [];
    return history.length ? `<ol class="case-history">${[...history].reverse().map(entry =>
      `<li><strong>${esc(entry.label)}</strong>${entry.note ? `<p>${esc(entry.note)}</p>` : ''}</li>`
    ).join('')}</ol>` : '<p class="case-empty">Todavía no hay decisiones registradas.</p>';
  }

  function activeView(item) {
    return reading.get(item.id) ?? (item.stage === 'closed' || item.stage === 'paused' ? 'signal' : item.idea ? 'idea' : item.research ? 'research' : 'signal');
  }

  function tabsMarkup(item, actions, main, changed) {
    const selectedView = activeView(item);
    const content = {
      signal: signalView(item),
      research: researchView(item, actions, main),
      idea: ideaView(item, actions, main),
      history: historyView(item),
    };
    const tabs = Object.entries(views);
    return `<div class="case-tabs" role="tablist" aria-label="Contenido de la ficha">${tabs.map(([id, label]) => {
      const current = id === selectedView;
      return `<button type="button" id="mesa-tab-${id}" data-tab="${id}" role="tab" aria-selected="${current}" aria-controls="mesa-panel-${id}" tabindex="${current ? 0 : -1}">${label}</button>`;
    }).join('')}</div>${tabs.map(([id]) => `<section class="case-tabpanel${changed && id === selectedView ? ' entering' : ''}" id="mesa-panel-${id}" role="tabpanel" aria-labelledby="mesa-tab-${id}" tabindex="0"${id === selectedView ? '' : ' hidden'}>${content[id]}</section>`).join('')}`;
  }

  function renderCase(found, changed) {
    const item = items.find(entry => entry.id === selected);
    if (!item) {
      surface.innerHTML = '<p class="case-empty">Cambia los filtros para volver a ver las fichas.</p>';
      return;
    }
    const available = demo.actions(item);
    const main = available.find(action => action.primary)?.id;
    const actions = Object.fromEntries(available.map(action => [action.id, action]));
    const primary = button(actions[main], true);
    const lifecycle = ['reopen', 'hold', 'discard'].filter(id => id !== main).map(id => button(actions[id])).join('');
    const queue = found.filter(needsDecision);
    const itemIndex = items.indexOf(item);
    const next = queue.find(entry => items.indexOf(entry) > itemIndex) || queue.find(entry => entry.id !== item.id);
    surface.dataset.caseId = item.id;
    surface.innerHTML = `
      <h2 tabindex="-1">${esc(item.title)}</h2>
      <div class="case-state"><p class="case-meta"><span class="stage-status" data-stage="${esc(item.stage)}">${esc(statusLabels[item.stage])}</span><span>${esc(item.niche)}</span></p>
      ${primary || lifecycle ? `<div class="case-commands">${primary}${lifecycle ? `<div class="state-actions" role="group" aria-label="Cambiar estado">${lifecycle}</div>` : ''}</div>` : ''}</div>
      ${item.note && ['closed', 'paused'].includes(item.stage) ? `<p class="decision-note">${esc(item.note)}</p>` : ''}
      ${tabsMarkup(item, actions, main, changed)}
      ${next ? `<nav class="decision-nav" aria-label="Cola de decisión"><button type="button" class="next-case" data-next-case="${esc(next.id)}"><span>Siguiente por decidir</span><strong>${esc(next.title)}</strong>${trail}</button></nav>` : ''}`;
  }

  function render({ changed = false, announce = false } = {}) {
    const words = searchWords();
    const found = matches(words);
    renderInbox(found, words);
    renderCase(found, changed);
    rememberView();
    if (announce) {
      const query = search.value.trim();
      byId('search-status').textContent = `${found.length} ${found.length === 1 ? 'ficha' : 'fichas'}${query ? ` para «${query}»` : ''}.`;
    }
  }

  function focusCase({ fromInbox = false } = {}) {
    const resetPosition = fromInbox && narrow.matches;
    if (resetPosition) window.scrollTo({top: 0, behavior: 'instant'});
    surface.querySelector('h2')?.focus({preventScroll: resetPosition});
  }

  function speak(message) {
    const target = byId('feedback');
    target.textContent = message;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { target.textContent = ''; }, 4500);
  }

  function openDecision(action, item) {
    const config = confirmation[action.id];
    if (!config) return;
    pending = { action, item };
    const withNote = action.note || action.id === 'decline';
    byId('decision-title').textContent = action.label || config.title;
    byId('decision-copy').textContent = action.id === 'reset'
      ? 'Se borrarán los cambios de esta prueba de Mesa.'
      : action.cost
        ? `${item.title}. Usa una reserva simulada de ${demo.money(action.cost)}. Importe real: 0 USD.`
        : item.title;
    byId('submit-decision').textContent = config.button;
    byId('decision-error').hidden = true;
    byId('decision-error').textContent = '';
    byId('note-field').hidden = !withNote;
    byId('note-label').textContent = config.label ?? 'Motivo';
    note.required = action.note === true;
    note.value = action.id === 'prepare' && item.interviewDecision === 'ready' ? item.interviewNote : '';
    dialog.showModal();
    (withNote ? note : byId('cancel-decision')).focus();
  }

  function chooseItem(id) {
    selected = id;
    setInboxOpen(false);
    render();
    focusCase({fromInbox: true});
  }

  function chooseTab(view) {
    if (!Object.hasOwn(views, view)) return;
    reading.set(selected, view);
    // Keep the tab buttons in place when navigating with arrow keys.
    for (const tab of surface.querySelectorAll('[data-tab]')) {
      const current = tab.dataset.tab === view;
      tab.setAttribute('aria-selected', String(current));
      tab.tabIndex = current ? 0 : -1;
      byId(`mesa-panel-${tab.dataset.tab}`).hidden = !current;
    }
    rememberView();
    byId(`mesa-tab-${view}`).focus();
  }

  search.addEventListener('input', () => {
    setInboxOpen(true);
    render({announce: true});
  });
  search.addEventListener('focus', () => {
    if (search.value.trim()) setInboxOpen(true);
  });
  search.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    const first = list.querySelector('[data-case]');
    if (first) {
      event.preventDefault();
      setInboxOpen(true);
      first.focus();
    }
  });
  byId('finder').addEventListener('submit', event => {
    event.preventDefault();
    const [first, ...others] = matches();
    if (first && !others.length && search.value.trim()) {
      chooseItem(first.id);
      return;
    }
    setInboxOpen(true);
    list.querySelector('[data-case]')?.focus();
  });
  filter.addEventListener('change', () => render({announce: true}));
  quickFilter.addEventListener('click', () => {
    filter.value = filter.value === 'decision' ? 'all' : 'decision';
    setInboxOpen(true);
    render({announce: true});
  });
  byId('clear-filters').addEventListener('click', () => {
    search.value = '';
    filter.value = 'all';
    render({announce: true});
    search.focus();
  });
  menuToggle.addEventListener('click', () => {
    setInboxOpen(menuToggle.getAttribute('aria-expanded') !== 'true');
  });
  list.addEventListener('click', event => {
    const chosen = event.target.closest('[data-case]');
    if (!chosen) return;
    chooseItem(chosen.dataset.case);
  });
  surface.addEventListener('click', event => {
    const tab = event.target.closest('[data-tab]');
    if (tab) {
      chooseTab(tab.dataset.tab);
      return;
    }
    const next = event.target.closest('[data-next-case]');
    if (next) {
      chooseItem(next.dataset.nextCase);
      return;
    }
    const trigger = event.target.closest('[data-action]');
    const item = items.find(entry => entry.id === selected);
    const action = item && demo.actions(item).find(entry => entry.id === trigger?.dataset.action);
    if (action) openDecision(action, item);
  });
  surface.addEventListener('keydown', event => {
    const tab = event.target.closest('[data-tab]');
    if (!tab) return;
    const ids = Object.keys(views);
    const index = ids.indexOf(tab.dataset.tab);
    const target = {
      ArrowLeft: ids[(index + ids.length - 1) % ids.length],
      ArrowRight: ids[(index + 1) % ids.length],
      Home: ids[0],
      End: ids.at(-1),
    }[event.key];
    if (target) {
      event.preventDefault();
      chooseTab(target);
    }
  });
  byId('reset-demo').addEventListener('click', () => openDecision({ id: 'reset' }));
  byId('close-dialog').addEventListener('click', () => dialog.close());
  byId('cancel-decision').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) pending = null; });
  byId('decision-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!pending) return;
    const { action, item } = pending;
    if (action.id === 'reset') {
      items = session.reset();
      selected = initialId;
      reading.clear();
      search.value = '';
      filter.value = 'all';
      setInboxOpen(false);
    } else {
      const result = session.act(item.id, action.id, note.value);
      if (!result.ok) {
        const error = byId('decision-error');
        error.textContent = result.error;
        error.hidden = false;
        (byId('note-field').hidden ? byId('submit-decision') : note).focus();
        return;
      }
      items = session.get();
      if (resultsView[action.id]) reading.set(item.id, resultsView[action.id]);
    }
    pending = null;
    dialog.close();
    render({changed: action.id !== 'reset'});
    if (resultsView[action.id]) byId(`mesa-panel-${resultsView[action.id]}`)?.focus();
    else focusCase();
    speak(confirmation[action.id].result);
  });

  render();
})();
