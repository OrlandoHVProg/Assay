import type { Resident, WorldState } from './types.ts';

export interface ToolInput {
  toolId: string;
  operation: string;
  payload: Record<string, unknown>;
  actionId: string;
  simTime: number;
}

export interface ToolResult {
  ok: boolean;
  summary: string;
  agentIds: string[];
  data?: Record<string, unknown>;
}

/** Authoritative fictional inventory: resident/model input cannot set prices or effects. */
export const PRODUCT_CATALOG: { id: string; name: string; unitPriceCents: number; mealsPerUnit: number; fictional: true; simulation: true }[] = [
  { id: 'meal-pack', name: 'Paquete de cuatro comidas', unitPriceCents: 1800, mealsPerUnit: 4, fictional: true, simulation: true },
  { id: 'meal', name: 'Comida preparada', unitPriceCents: 450, mealsPerUnit: 1, fictional: true, simulation: true },
  { id: 'notebook', name: 'Cuaderno', unitPriceCents: 350, mealsPerUnit: 0, fictional: true, simulation: true },
  { id: 'soap', name: 'Jabón', unitPriceCents: 240, mealsPerUnit: 0, fictional: true, simulation: true },
];

/** Generic local adapters: none of these entries claims to reproduce a real app. */
export const TOOL_CATALOG = [
  { id: 'calendar', name: 'Calendario compartido', kind: 'calendar', description: 'Agenda compromisos y comprueba solapamientos en el mundo simulado.', verified: false, simulation: true, limitations: ['Adaptador genérico local; no se ha evaluado una interfaz ni un producto real.', 'Solo coordina a residentes que conocen el calendario.'] },
  { id: 'messages', name: 'Mensajes', kind: 'messages', description: 'Entrega mensajes privados a personas conocidas dentro de Puerto Claro.', verified: false, simulation: true, limitations: ['Mensajería simulada; no envía mensajes a cuentas externas.', 'La entrega no implica que la persona haya leído o aceptado el contenido.'] },
  { id: 'notes', name: 'Notas personales', kind: 'notes', description: 'Guarda notas privadas de cada residente.', verified: false, simulation: true, limitations: ['Las notas solo son accesibles para su autor.', 'No representa las capacidades de una marca real.'] },
  { id: 'expenses', name: 'Registro de gastos', kind: 'expenses', description: 'Anota gastos pagados con dinero simulado y sus participantes.', verified: false, simulation: true, limitations: ['Registrar un reparto no transfiere dinero ni crea cobros.', 'No representa una cuenta bancaria ni una app real.'] },
  { id: 'shopping', name: 'Lista de compra', kind: 'shopping', description: 'Organiza productos pendientes y compra artículos de un catálogo ficticio con precios y efectos fijados por las reglas.', verified: false, simulation: true, limitations: ['Los productos, precios y efectos son ficticios y exclusivos de la simulación.', 'Un nombre libre sirve como recordatorio; comprar requiere un producto del catálogo local.', 'La réplica no modela catálogos ni existencias de comercios reales.'] },
  { id: 'activities', name: 'Actividades del barrio', kind: 'activities', description: 'Permite proponer actividades y apuntarse con un compromiso de calendario.', verified: false, simulation: true, limitations: ['Coordina residentes simulados y no realiza reservas externas.', 'Sus límites son decisiones de esta réplica; no son carencias verificadas de productos reales.'] },
] as const;

function validText(value: unknown, max = 1000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function money(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function reject(summary: string, actorId: string): ToolResult {
  return { ok: false, summary, agentIds: [actorId] };
}

function known(actor: Resident, target: Resident): boolean {
  return actor.id === target.id || Object.hasOwn(actor.relationships, target.id);
}

function overlaps(actor: Resident, startAt: number, endAt: number): boolean {
  return actor.commitments.some(item => item.status === 'scheduled' && item.startAt < endAt && item.endAt > startAt);
}

function participants(world: WorldState, actor: Resident, value: unknown, requiredTool: string): Resident[] | null {
  if (value !== undefined && (!Array.isArray(value) || value.some(id => typeof id !== 'string'))) return null;
  const ids = [...new Set([actor.id, ...((value ?? []) as string[])])];
  if (ids.length > world.agents.length) return null;
  const result: Resident[] = [];
  for (const id of ids) {
    const person = world.agents.find(candidate => candidate.id === id);
    if (!person || !known(actor, person) || !person.knownTools.includes(requiredTool)) return null;
    result.push(person);
  }
  return result;
}

function interval(payload: Record<string, unknown>, now: number): { startAt: number; endAt: number } | null {
  const startAt = payload.startAt;
  const endAt = payload.endAt;
  if (typeof startAt !== 'number' || typeof endAt !== 'number' || !Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt)) return null;
  if (startAt < now || endAt <= startAt || endAt - startAt > 24 * 60 * 60 * 1000 || startAt - now > 366 * 24 * 60 * 60 * 1000) return null;
  return { startAt, endAt };
}

/** Applies a validated local operation once. Rejected operations leave the world untouched. */
export function executeTool(world: WorldState, resident: Resident, input: ToolInput): ToolResult {
  const actor = world.agents.find(item => item.id === resident.id);
  if (!actor) return reject('La persona no pertenece a este mundo.', resident.id);
  if (!validText(input.actionId, 128) || !Number.isSafeInteger(input.simTime) || input.simTime < 0) return reject('La acción necesita un identificador y una fecha válidos.', actor.id);
  if (Object.hasOwn(world.toolExecutions, input.actionId)) return structuredClone(world.toolExecutions[input.actionId]);
  if (!actor.knownTools.includes(input.toolId)) return reject('La persona todavía no conoce esta herramienta.', actor.id);
  if (!TOOL_CATALOG.some(tool => tool.id === input.toolId)) return reject('No existe este adaptador local.', actor.id);
  const payload = input.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return reject('Los datos de la herramienta no son válidos.', actor.id);
  const finish = (summary: string, agentIds: string[] = [actor.id], data?: Record<string, unknown>): ToolResult => {
    const result: ToolResult = { ok: true, summary, agentIds, ...(data ? { data } : {}) };
    Object.defineProperty(world.toolExecutions, input.actionId, { value: structuredClone(result), enumerable: true, writable: true, configurable: true });
    return result;
  };

  if (input.toolId === 'calendar') {
    if (input.operation === 'create') {
      const times = interval(payload, input.simTime);
      const people = participants(world, actor, payload.participantIds, 'calendar');
      const place = world.places.find(item => item.id === payload.location);
      if (!times || !people || !place || !validText(payload.title, 180)) return reject('El compromiso necesita horario, lugar y participantes conocidos válidos.', actor.id);
      if (people.some(person => overlaps(person, times.startAt, times.endAt))) return reject('El calendario detectó un solapamiento; no se añadió el compromiso.', actor.id);
      const id = `calendar:${input.actionId}`;
      const participantIds = people.map(person => person.id);
      const entry = { id, title: payload.title.trim(), ...times, participantIds, location: place.id, status: 'scheduled' as const };
      for (const person of people) person.commitments.push(structuredClone(entry));
      return finish(`El calendario coordinó «${entry.title}» sin solapamientos.`, participantIds, { commitmentId: id, ...times });
    }
    if (input.operation === 'cancel') {
      const entry = actor.commitments.find(item => item.id === payload.commitmentId);
      if (!entry) return reject('No se encontró ese compromiso en el calendario personal.', actor.id);
      const people = world.agents.filter(person => entry.participantIds.includes(person.id));
      for (const person of people) {
        const copy = person.commitments.find(item => item.id === entry.id);
        if (copy) copy.status = 'cancelled';
      }
      const activity = world.activities.find(item => item.id === entry.id);
      if (activity) activity.status = 'cancelled';
      return finish(`Se canceló «${entry.title}» en los calendarios de sus participantes.`, people.map(person => person.id), { commitmentId: entry.id });
    }
  }

  if (input.toolId === 'messages') {
    if (input.operation === 'send') {
      const target = world.agents.find(person => person.id === payload.toId);
      if (!target || target.id === actor.id || !known(actor, target) || !target.knownTools.includes('messages') || !validText(payload.text, 2000)) return reject('El mensaje necesita una persona conocida con mensajería y un texto válido.', actor.id);
      const id = `message:${input.actionId}`;
      target.inbox.push({ id, fromId: actor.id, toId: target.id, text: payload.text.trim(), simTime: input.simTime, read: false });
      return finish(`Se entregó un mensaje de ${actor.name} a ${target.name}; sigue pendiente de lectura.`, [actor.id, target.id], { messageId: id, toId: target.id });
    }
    if (input.operation === 'read') {
      const message = actor.inbox.find(item => item.id === payload.messageId && item.toId === actor.id);
      if (!message) return reject('Ese mensaje no está en el buzón de la persona.', actor.id);
      message.read = true;
      return finish(`${actor.name} leyó un mensaje de su buzón.`, [actor.id], { messageId: message.id });
    }
  }

  if (input.toolId === 'notes' && input.operation === 'add') {
    if (!validText(payload.text, 3000)) return reject('La nota necesita un texto válido.', actor.id);
    const id = `note:${input.actionId}`;
    actor.notes.push({ id, text: payload.text.trim(), simTime: input.simTime });
    return finish(`${actor.name} guardó una nota personal.`, [actor.id], { noteId: id });
  }

  if (input.toolId === 'expenses' && input.operation === 'record') {
    const people = participants(world, actor, payload.participantIds, 'expenses');
    if (!people || !money(payload.amountCents) || !validText(payload.description, 300)) return reject('El gasto necesita importe en céntimos, descripción y participantes válidos.', actor.id);
    if (actor.moneyCents < payload.amountCents) return reject('No hay saldo simulado suficiente; no se registró ningún cargo.', actor.id);
    const id = `expense:${input.actionId}`;
    const participantIds = people.map(person => person.id);
    actor.moneyCents -= payload.amountCents;
    world.sharedExpenses.push({ id, creatorId: actor.id, participantIds, amountCents: payload.amountCents, description: payload.description.trim(), simTime: input.simTime });
    return finish(`${actor.name} pagó y registró un gasto simulado; el reparto no crea transferencias.`, participantIds, { expenseId: id, amountCents: payload.amountCents });
  }

  if (input.toolId === 'shopping') {
    if (input.operation === 'add') {
      const quantity = payload.quantity ?? 1;
      const product = PRODUCT_CATALOG.find(entry => entry.id === payload.productId);
      if (payload.productId !== undefined && !product) return reject('El producto no pertenece al catálogo ficticio local.', actor.id);
      const name = product?.name ?? payload.name;
      if (!validText(name, 120) || typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) return reject('El producto necesita un nombre o producto del catálogo y una cantidad válida.', actor.id);
      const id = `shopping:${input.actionId}`;
      actor.shoppingList.push({ id, name: name.trim(), quantity, done: false, ...(product ? { productId: product.id } : {}) });
      return finish(`${actor.name} añadió ${name.trim()} a su lista de compra.`, [actor.id], { itemId: id, ...(product ? { productId: product.id } : {}) });
    }
    if (input.operation === 'buy') {
      const item = actor.shoppingList.find(entry => entry.id === payload.itemId && !entry.done && !entry.cancelled);
      const product = PRODUCT_CATALOG.find(entry => entry.id === (item?.productId ?? payload.productId));
      if (!item || !product || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) return reject('La compra necesita un producto pendiente del catálogo ficticio y una cantidad válida.', actor.id);
      if (actor.location !== 'mercado') return reject('La compra física requiere estar en el mercado.', actor.id);
      const amountCents = product.unitPriceCents * item.quantity;
      const mealsAdded = product.mealsPerUnit * item.quantity;
      if (actor.moneyCents < amountCents) return reject('No hay saldo simulado suficiente para completar la compra.', actor.id);
      actor.moneyCents -= amountCents;
      actor.pantryMeals += mealsAdded;
      item.productId = product.id;
      item.done = true;
      return finish(`${actor.name} compró ${product.name} del catálogo ficticio y completó ese producto de su lista.`, [actor.id], { itemId: item.id, productId: product.id, unitPriceCents: product.unitPriceCents, quantity: item.quantity, amountCents, mealsAdded });
    }
    if (input.operation === 'cancel') {
      const item = actor.shoppingList.find(entry => entry.id === payload.itemId && !entry.done && !entry.cancelled);
      if (!item) return reject('No se encontró ese producto pendiente en la lista personal.', actor.id);
      item.cancelled = true;
      return finish(`${actor.name} retiró ${item.name} de su lista sin comprarlo.`, [actor.id], { itemId: item.id, cancelled: true });
    }
  }

  if (input.toolId === 'activities') {
    if (input.operation === 'create') {
      const times = interval(payload, input.simTime);
      const people = participants(world, actor, payload.participantIds, 'activities');
      const place = world.places.find(item => item.id === payload.location);
      if (!times || !people || !place || !validText(payload.title, 180)) return reject('La actividad necesita título, horario, lugar y participantes conocidos válidos.', actor.id);
      if (people.some(person => overlaps(person, times.startAt, times.endAt))) return reject('La actividad coincide con un compromiso; no se añadió.', actor.id);
      const id = `activity:${input.actionId}`;
      const participantIds = people.map(person => person.id);
      world.activities.push({ id, title: payload.title.trim(), participantIds, startAt: times.startAt, location: place.id, status: 'scheduled' });
      for (const person of people) person.commitments.push({ id, title: payload.title.trim(), ...times, participantIds: [...participantIds], location: place.id, status: 'scheduled' });
      return finish(`Se coordinó la actividad «${payload.title.trim()}».`, participantIds, { activityId: id, ...times });
    }
    if (input.operation === 'join') {
      const activity = world.activities.find(item => item.id === payload.activityId && item.status === 'scheduled');
      if (!activity || !activity.participantIds.some(id => id === actor.id || Object.hasOwn(actor.relationships, id))) return reject('No se encontró una actividad accesible mediante personas conocidas.', actor.id);
      const reference = world.agents.flatMap(person => person.commitments).find(item => item.id === activity.id);
      if (!reference || reference.startAt < input.simTime) return reject('La actividad ya comenzó o no tiene un horario válido.', actor.id);
      if (activity.participantIds.includes(actor.id)) return finish(`${actor.name} ya participaba en esta actividad.`, [actor.id], { activityId: activity.id });
      if (overlaps(actor, reference.startAt, reference.endAt)) return reject('La actividad coincide con otro compromiso personal.', actor.id);
      activity.participantIds.push(actor.id);
      actor.commitments.push({ ...structuredClone(reference), participantIds: [...activity.participantIds] });
      for (const person of world.agents) for (const entry of person.commitments) if (entry.id === activity.id) entry.participantIds = [...activity.participantIds];
      return finish(`${actor.name} se apuntó a «${activity.title}» sin solapamientos.`, [...activity.participantIds], { activityId: activity.id });
    }
    if (input.operation === 'cancel') {
      const activity = world.activities.find(item => item.id === payload.activityId && item.participantIds.includes(actor.id));
      if (!activity) return reject('La actividad no pertenece a los compromisos de esta persona.', actor.id);
      activity.status = 'cancelled';
      for (const person of world.agents) for (const entry of person.commitments) if (entry.id === activity.id) entry.status = 'cancelled';
      return finish(`Se canceló la actividad «${activity.title}».`, [...activity.participantIds], { activityId: activity.id });
    }
  }

  return reject('La operación no está disponible en esta herramienta simulada.', actor.id);
}
