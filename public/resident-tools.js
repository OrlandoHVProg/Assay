const list = value => Array.isArray(value) ? value : [];

function toolActor(event) {
 const participants = list(event.agentIds);
 if (typeof event.data?.actorId === 'string') {
  return participants.includes(event.data.actorId) ? event.data.actorId : null;
 }
 if (participants.length === 1) return participants[0];

 // In older events, shared actions do not always list the actor first.
 const operation = event.data?.operation ?? event.action?.payload?.operation;
 if (event.toolId === 'activities' && operation === 'join') return participants.at(-1);
 const actorFirst = event.toolId === 'messages' && (!operation || operation === 'send')
  || event.toolId === 'calendar' && (!operation || operation === 'create')
  || event.toolId === 'activities' && operation === 'create'
  || event.toolId === 'expenses' && operation === 'record';
 return actorFirst ? participants[0] : null;
}

function normalizedText(value) {
 return typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
}

function useExcerpt(event) {
 const {action, toolId} = event;
 const payload = action?.payload;
 const operation = event.data?.operation ?? payload?.operation;
 let recorded;
 if (toolId === 'messages' && (!operation || operation === 'send') || toolId === 'notes' && (!operation || operation === 'add')) {
  recorded = payload?.text ?? action?.content;
 } else if (toolId === 'expenses' && operation === 'record') {
  recorded = payload?.description;
 } else if (toolId === 'calendar' && (!operation || operation === 'create') || toolId === 'activities' && operation === 'create') {
  recorded = payload?.title;
 }
 const characters = Array.from(normalizedText(recorded));
 const shortened = characters.length > 160;
 const excerpt = characters.slice(0, shortened ? 159 : 160).join('').trimEnd();
 const description = normalizedText(event.description).toLocaleLowerCase('es');
 if (!excerpt || description.includes(excerpt.toLocaleLowerCase('es'))) return '';
 return shortened ? `${excerpt}…` : excerpt;
}

function publicUrl(value) {
 if (typeof value !== 'string' || !value.trim()) return null;
 try {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
 } catch { return null; }
}

function belongsToProduct(source, reference) {
 if (!reference || source.host !== reference.host) return false;
 const path = reference.pathname.replace(/\/$/, '');
 return !path || source.pathname === path || source.pathname.startsWith(`${path}/`);
}

/** Build a profile from attributed actions and the resident's own recorded knowledge. */
export function residentToolSummary(world, agent) {
 const tools = new Map(list(world.toolCatalog).filter(tool => tool?.simulation === true).map(tool => [tool.id, tool]));
 const products = list(world.solutionCatalog).filter(product => product?.id && product.name);
 const knownProducts = new Map(products.map(product => [product.id, product]));
 const usedById = new Map();
 const seenActions = new Set();
 for (const event of list(world.events)) {
  if (event?.outcome !== 'applied' || !['local', 'claude'].includes(event.source) || !tools.has(event.toolId)) continue;
  if (toolActor(event) !== agent.id) continue;
  const actionId = event.actionId || event.id;
  if (actionId && seenActions.has(actionId)) continue;
  if (actionId) seenActions.add(actionId);
  const use = usedById.get(event.toolId) || { tool: tools.get(event.toolId), count: 0, lastUse: event };
  use.count++;
  if (event.simTime >= use.lastUse.simTime) use.lastUse = event;
  usedById.set(event.toolId, use);
 }
 const used = [...usedById.values()]
  .sort((a, b) => (b.lastUse.simTime || 0) - (a.lastUse.simTime || 0))
  .map(use => ({ ...use, excerpt: useExcerpt(use.lastUse) }));
 const known = [];
 const seenKnown = new Set();
 for (const entry of list(agent.knownTools)) {
  const id = typeof entry === 'string' ? entry : entry?.id;
  const tool = tools.get(id) ?? knownProducts.get(id);
  if (!tool || usedById.has(id) || seenKnown.has(id)) continue;
  seenKnown.add(id);
  known.push(tool);
 }

 const productReferences = products.map(product => ({ product, references: [product.url, product.sourceUrl].map(publicUrl) }));
 const found = new Map();
 for (const learning of list(agent.knowledge)) {
  if (learning?.kind !== 'web_search' || learning.confidence !== 'consulted_sources') continue;
  for (const source of list(learning.sources)) {
   const url = publicUrl(source?.url);
   if (!url) continue;
   const match = productReferences.find(({ references }) => references.some(reference => belongsToProduct(url, reference)));
   if (!match) continue;
   const previous = found.get(match.product.id);
   if (!previous || learning.simTime >= previous.simTime) {
    found.set(match.product.id, { product: match.product, source: { title: source.title || url.hostname, url: url.href }, query: learning.query, simTime: learning.simTime });
   }
  }
 }
 const discovered = [...found.values()].sort((a, b) => (b.simTime || 0) - (a.simTime || 0));
 return { used, known, discovered };
}
