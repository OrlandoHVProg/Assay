(() => {
  'use strict';

  const stages = Object.freeze({
    inbox: 'Por revisar',
    research: 'Investigadas',
    test: 'Ideas',
    ready: 'Para entrevistar',
    paused: 'En espera',
    closed: 'Archivadas',
  });

  // Comparten estos expedientes inventados. Cada diseño guarda su propia sesión de prueba.
  const cases = [
    {
      id: 'taxi', title: 'Comprobar el precio de un taxi', niche: 'Movilidad',
      stage: 'inbox', origin: 'Conversación de viaje de muestra', origins: 3,
      quote: 'Al subir, ¿cómo sé qué tarifa toca y cuánto me va a costar el trayecto?',
      description: 'Un pasajero que toma un taxi en una ciudad que no conoce quiere contrastar la tarifa y anticipar el precio antes de pagar.',
      evidence: [
        { title: 'Qué hay que comprobar', text: 'Si el pasajero puede reconocer la tarifa aplicable por ciudad, hora y suplementos, y estimar un intervalo durante el trayecto.' },
        { title: 'Dónde puede fallar', text: 'Un aeropuerto, un suplemento nocturno o el tiempo de espera cambian el total. La estimación debe explicar el margen.' },
      ],
      researchResult: 'Para ensayar el flujo, supongamos que en una ciudad los calculadores dan un precio previo, pero el pasajero todavía tiene que comprobar horario y suplementos por su cuenta. Haría falta probar ambos pasos con tarifas vigentes.',
      researchEvidence: 'En el trayecto de ejemplo, el calculador estima precio antes de subir. La tarifa y el suplemento se comprueban en dos pantallas distintas.',
      ideaResult: 'Una pantalla con tarifa oficial, reloj y recorrido. Estima un intervalo de precio y permite comparar el recibo al llegar. Limitar la primera prueba a un trayecto diurno y otro nocturno en una sola ciudad.',
      labResult: 'El pasajero pudo comparar el total cuando la tarifa era visible. Ante un suplemento nocturno, necesitó saber qué parte del precio cambió. Prueba siguiente: pedir el recibo y contrastar el desglose.',
    },
    {
      id: 'foros', title: 'Seguir varios foros desde un lugar', niche: 'Comunidades',
      stage: 'research', origin: 'Comentario de un foro de muestra', origins: 3,
      quote: 'Entro en cuatro foros para ver qué me perdí y termino leyendo siempre el mismo.',
      description: 'Una persona activa en varias comunidades busca revisar respuestas pendientes en una misma sesión.',
      verdict: 'Falta evidencia', assessment: 'provisional',
      research: 'La hipótesis del ejercicio es que hay lectores para comunidades concretas. Falta comprobar si uno cubre los tres foros que la persona ya utiliza y conserva lo que quedó por leer.',
      researchResult: 'En la comparación de prueba, los lectores cubren por separado los tres foros. Falta una bandeja que reúna sus avisos y recuerde el hilo al que volver.',
      researchEvidence: 'El lector de ejemplo solo marca como leídos los hilos del foro donde se abrió la sesión.',
      evidence: [{ title: 'Comparar las mismas comunidades', text: 'Elegir tres foros concretos y comprobar iniciar sesión, retomar una conversación y guardar un hilo en cada lector.' }],
      ideaResult: 'Un lector que reúna respuestas sin leer de tres comunidades compatibles. Probar si ahorra dos cambios de sitio durante una sesión real.',
    },
    {
      id: 'despensa', title: 'Planificar comidas con lo que ya hay', niche: 'Casa',
      stage: 'test', origin: 'Reseña de muestra', origins: 4,
      quote: 'La app hace una lista buenísima, pero vuelvo a comprar arroz porque no mira mi despensa.',
      description: 'Una persona que ya anota su inventario quiere usarlo al preparar el menú y la lista de compra.',
      verdict: 'Merece explorar',
      research: 'El ejercicio supone que algunas herramientas usan ingredientes disponibles, pero queda por verificar cómo manejan caducidades y cantidades parciales.',
      researchEvidence: 'En la prueba de muestra, la lista propone comprar arroz aunque había medio paquete en el inventario.',
      idea: 'Preparar tres cenas con lo que caduca antes y comprar solo lo que falta. Comparar el resultado con una herramienta existente usando el mismo inventario.',
      evidence: [{ title: 'Escenario de contraste', text: 'Probar una despensa de 12 productos con dos alimentos que caducan mañana y una cantidad insuficiente para una receta.' }],
    },
    {
      id: 'ensayo', title: 'Coordinar turnos de ensayo', niche: 'Música',
      stage: 'ready', origin: 'Conversación de banda de muestra', origins: 3,
      quote: 'Tenemos hueco en el local, pero tardo dos días en averiguar quién puede ir.',
      description: 'Una banda quiere cuadrar la disponibilidad de sus miembros y reservar una franja sin rehacer mensajes.',
      verdict: 'Merece explorar',
      research: 'El ejemplo sitúa la fricción entre acordar la hora y confirmar el espacio. Falta comprobar si otros grupos repiten el mismo problema.',
      researchEvidence: 'La encuesta de prueba encuentra una hora que encaja. La reserva de la sala se confirma por separado.',
      idea: 'Mostrar el primer tramo compatible con el horario de la sala y confirmar asistencia con un toque.',
      note: 'Preguntar a cinco bandas cómo cuadraron su último ensayo y en qué momento necesitaron confirmar la sala.',
      evidence: [{ title: 'Pasos de la entrevista', text: 'Pedir que reconstruyan un ensayo reciente a partir de sus mensajes. Registrar quién confirmó el local y cuánto tardaron.' }],
    },
    {
      id: 'bici', title: 'Localizar una bomba para la bici', niche: 'Vida urbana',
      stage: 'paused', previousStage: 'inbox', origin: 'Consulta vecinal de muestra', origins: 2,
      quote: 'El mapa dice que hay un taller abierto, pero la bomba de la calle no sale en ningún sitio.',
      description: 'Una persona que se desplaza en bici quiere localizar una bomba pública que funcione.',
      note: 'Esperar más ejemplos en barrios distintos para distinguir un fallo en un mapa concreto.',
      evidence: [{ title: 'Señal que falta', text: 'Una segunda búsqueda de una bomba pública en otra zona, con el resultado y la hora.' }],
    },
    {
      id: 'copias', title: 'Programar copias de una carpeta', niche: 'Herramientas',
      stage: 'closed', previousStage: 'research', origin: 'Pregunta técnica de muestra', origins: 3,
      quote: 'Quiero que una carpeta se copie sola cada noche a un disco externo.',
      description: 'Una persona quiere hacer copias periódicas de una carpeta concreta.',
      verdict: 'Cubierto por alternativas',
      research: 'En este ejemplo, una herramienta ya instalada permite elegir una carpeta, un disco de destino y una hora fija.',
      note: 'La configuración disponible cubre la tarea descrita en la señal.',
      evidence: [{ title: 'Motivo del archivo', text: 'El escenario solo requiere seleccionar origen, destino y frecuencia. El requisito adicional de retención no apareció en la cita.' }],
    },
    {
      id: 'paquetes', title: 'Repartir entregas entre vecinos', niche: 'Vida urbana',
      stage: 'inbox', origin: 'Consulta vecinal de muestra', origins: 3,
      quote: 'El portal tiene un chat de paquetes, pero nunca sé quién guardó el mío.',
      description: 'Una persona quiere recuperar un paquete que recibió otra vecina cuando no estaba.',
      evidence: [{ title: 'Alcance de la señal', text: 'Las tres personas del ejemplo viven en un único edificio. Falta saber si el problema se repite fuera de ese chat.' }],
      researchResult: 'El caso de prueba no aporta evidencia fuera de un edificio. Se puede buscar otro ejemplo para comprobar qué se repite.',
    },
  ];

  const actionDefinitions = {
    investigate: { label: 'Investigar', cost: 0.12 },
    shape: { label: 'Generar idea', cost: 0.04 },
    prepare: { label: 'Preparar entrevistas', note: true },
    decline: { label: 'Descartar entrevistas' },
    lab: { label: 'Ensayar', cost: 0.06 },
    prototype: { label: 'Crear prototipo', cost: 0.08 },
    neighborhood: { label: 'Preguntar al barrio', cost: 0.02 },
    hold: { label: 'Dejar en espera' },
    discard: { label: 'Archivar', note: true },
    reopen: { label: 'Reabrir', note: true },
  };

  function actions(item) {
    const active = !['closed', 'paused'].includes(item.stage);
    const canExplore = item.assessment === 'supported' && item.verdict === 'Merece explorar';
    const next = !active ? 'reopen'
      : item.origins >= 3 && !canExplore ? 'investigate'
      : canExplore && !item.idea ? 'shape'
      : canExplore && !item.interviewDecision ? 'prepare'
      : canExplore && !item.lab ? 'lab'
      : canExplore && !item.prototype ? 'prototype' : null;
    const ids = active ? [
      ...(item.origins >= 3 ? ['investigate'] : []),
      ...(canExplore ? ['shape', 'prepare', ...(item.interviewDecision === 'declined' ? [] : ['decline'])] : []),
      ...(canExplore && item.idea ? ['lab', 'prototype'] : []),
      'neighborhood', 'hold', 'discard',
    ] : item.stage === 'paused' ? ['reopen', 'discard'] : ['reopen'];
    const repeatLabels = {
      investigate: item.research && 'Investigar de nuevo',
      shape: item.idea && 'Generar otra idea',
      prepare: item.interviewDecision === 'ready' && 'Editar preparación',
      lab: item.lab && 'Repetir ensayo',
      prototype: item.prototype && 'Crear otro prototipo',
      neighborhood: item.neighborhood && 'Volver a preguntar al barrio',
    };
    const ordered = next ? [next, ...ids.filter(id => id !== next)] : ids;
    return ordered.map(id => ({
      id, ...actionDefinitions[id], label: repeatLabels[id] || actionDefinitions[id].label, primary: id === next,
    }));
  }

  const money = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clean = value => String(value ?? '').normalize('NFD').replace(/\p{Mark}/gu, '').toLocaleLowerCase('es');
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => escapes[character]);

  function startingCases() {
    return cases.map(item => normalizeCase({
      verdict: '', research: '', idea: '', note: '', lab: '', neighborhood: '', prototype: false,
      ...structuredClone(item),
      history: item.note ? [{ label: stages[item.stage], note: item.note }] : [],
    }));
  }

  function normalizeCase(item) {
    const original = cases.find(source => source.id === item.id);
    if (item.assessment === undefined) {
      item.assessment = item.verdict === 'Merece explorar' ? 'supported' : 'provisional';
      if (original.assessment === 'provisional' && !item.idea && item.stage !== 'ready') {
        item.assessment = 'provisional';
        item.verdict = item.research ? 'Falta evidencia' : '';
      }
    }
    item.interviewDecision ??= item.stage === 'ready' ? 'ready' : '';
    item.interviewNote ??= item.interviewDecision === 'ready' ? item.note : '';
    // Keep progress already stored in the user's browser when sample fixtures gain new fields.
    return { ...original, lab: '', neighborhood: '', prototype: false, ...item };
  }

  function retire(item, from) {
    const versions = [['prototype', 'Prototipo anterior'], ['lab', 'Ensayo anterior'],
      ['idea', 'Idea anterior'], ['research', 'Informe anterior']];
    for (const [field, label] of versions) {
      if (item[field]) item.history.push({ label, note: field === 'prototype' ? 'Vista de prueba de una versión anterior.' : item[field] });
      item[field] = field === 'prototype' ? false : '';
      if (field === from) break;
    }
  }

  function open(design) {
    const key = `assay-propuesta-v1-${design}`;
    let items = startingCases();
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (Array.isArray(saved) && saved.length === cases.length &&
        saved.every(item => cases.some(original => original.id === item?.id) && stages[item.stage])) items = saved.map(normalizeCase);
    } catch { /* En modo privado, los cambios duran hasta cerrar o recargar la página. */ }

    function save() {
      try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* La sesión actual sigue disponible. */ }
    }

    function view(item) {
      return { ...structuredClone(item), nextCost: actions(item)[0]?.cost ?? 0 };
    }

    function act(id, actionId, note = '') {
      const item = items.find(candidate => candidate.id === id);
      const action = item && actions(item).find(candidate => candidate.id === actionId);
      if (!action) return { ok: false, error: 'Esta acción ya no está disponible.' };
      const detail = String(note).trim();
      if (action.note && detail.length < 3) return { ok: false, error: 'Escribe al menos tres caracteres.' };
      if (detail.length > 500) return { ok: false, error: 'La nota admite hasta 500 caracteres.' };

      switch (actionId) {
        case 'investigate': {
          const previous = item.research;
          const result = item.researchResult || (item.assessment === 'supported' ? previous : '');
          if (previous) retire(item, 'research');
          if (item.interviewDecision) {
            item.history.push({ label: 'Decisión anterior sobre entrevistas', note: item.interviewNote });
            item.interviewDecision = item.interviewNote = '';
          }
          const insufficient = !result || item.id === 'paquetes';
          item.research = result || 'El nuevo ejemplo aún requiere comprobar si el problema se repite.';
          item.assessment = insufficient ? 'provisional' : 'supported';
          item.verdict = insufficient ? 'Falta evidencia' : 'Merece explorar';
          item.stage = insufficient ? 'paused' : 'research';
          item.note = '';
          if (item.stage === 'paused') {
            item.previousStage = 'inbox';
            item.note = item.id === 'paquetes' ? 'Comprobar si la situación aparece en otros edificios.' : 'Buscar otra evidencia verificable.';
          }
          break;
        }
        case 'shape': {
          const previous = item.idea;
          if (previous) retire(item, 'idea');
          item.idea = previous
            ? `Variante para probar en una sola sesión. ${item.ideaResult || originalIdea(item)}`
            : item.ideaResult || originalIdea(item);
          if (item.interviewDecision !== 'ready') item.stage = 'test';
          break;
        }
        case 'prepare':
          item.interviewDecision = 'ready';
          item.interviewNote = detail;
          item.stage = 'ready';
          item.note = detail;
          break;
        case 'decline':
          item.interviewDecision = 'declined';
          item.interviewNote = detail;
          item.stage = item.idea ? 'test' : 'research';
          item.note = '';
          break;
        case 'lab':
          if (item.lab) item.history.push({ label: 'Ensayo anterior', note: item.lab });
          item.lab = item.labResult || 'En el ensayo de prueba la persona entendió la primera acción. Quedó pendiente comprobar si la repetiría durante una semana.';
          break;
        case 'prototype':
          if (item.prototype) retire(item, 'prototype');
          item.prototype = true;
          break;
        case 'neighborhood':
          item.neighborhood = `En el barrio simulado probarían esta búsqueda: «${item.title} experiencia reciente». Sirve para buscar más casos.`;
          break;
        case 'hold':
        case 'discard':
          if (item.stage !== 'paused') item.previousStage = item.stage;
          item.stage = actionId === 'hold' ? 'paused' : 'closed';
          item.note = detail;
          break;
        case 'reopen':
          if (item.stage === 'closed') {
            retire(item, 'research');
            if (item.interviewDecision) item.history.push({ label: 'Decisión anterior sobre entrevistas', note: item.interviewNote });
            item.interviewDecision = item.interviewNote = '';
            item.stage = 'inbox';
            item.assessment = 'provisional';
            item.verdict = '';
          } else {
            item.stage = item.previousStage ?? 'inbox';
          }
          item.note = detail;
          break;
      }
      item.history.push({
        label: actionId === 'prepare' ? 'Entrevistas preparadas' : actionId === 'decline' ? 'Entrevistas descartadas'
          : actionId === 'lab' ? 'Ensayo realizado' : actionId === 'prototype' ? 'Prototipo creado'
          : actionId === 'neighborhood' ? 'Consulta al barrio' : stages[item.stage],
        note: detail,
      });
      save();
      return { ok: true, item: view(item) };
    }

    return {
      get: () => items.map(view),
      act,
      reset() {
        items = startingCases();
        save();
        return items.map(view);
      },
    };
  }

  const originalIdea = item => cases.find(source => source.id === item.id)?.idea
    || `Probar con una persona si un paso guiado resuelve esta tarea: «${item.title}».`;
  const panelBase = location.protocol === 'file:' ? 'http://127.0.0.1:4317/' : '/';
  const panelLinks = Object.freeze([
    ['signals', 'Buscar señales'], ['opportunities/review', 'Revisión de fichas'],
    ['niches', 'Nichos'], ['budget', 'Consumo'], ['overview', 'Barrio Vivo'],
  ].map(([route, text]) => Object.freeze({ href: `${panelBase}#${route}`, text })));
  const previewHref = (item, design) => `./prototipo.html?${new URLSearchParams({ ficha: item.id, desde: design })}`;

  globalThis.AssayDemo = Object.freeze({ open, stages, actions, escape, clean, panelLinks, previewHref, money: value => `${money.format(value)} USD` });
})();
