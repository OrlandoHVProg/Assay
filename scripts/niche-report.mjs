// Read-only. Prints, per niche, how far its problems are from becoming a ficha: the question after a few weeks of
// daily search is which niches gather independent origins on the same problem and which only pile up loose ones.
// Usage: npm run report:niches   (Assay must be running; PORT changes the port)
const base = `http://127.0.0.1:${process.env.PORT || 4317}`;
const read = async path => {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
};

let view, state;
try {
  [view, state] = await Promise.all([read('/api/signals?brief=niches'), read('/api/state?view=niches')]);
  if (!view.nicheReport) throw new Error('El servicio aún no ofrece agregados completos por nicho.');
}
catch (error) { console.error(`No se pudo leer Assay en ${base}: ${error.message}`); process.exit(1); }

const threshold = view.thresholds?.minIndependentSignals ?? 3;
const rows = new Map(view.niches.map(niche => [niche.id, {
  name: niche.name, enabled: niche.enabled, ...view.nicheReport[niche.id], cards: 0, explore: 0, interviews: 0,
}]));
for (const card of state.world.opportunities) {
  const row = rows.get(card.nicheId);
  if (!row || !card.provenance?.realSignal || card.status === 'dismissed') continue;
  row.cards++;
  if (card.research?.recommendation === 'explore' && card.research.assessment === 'supported' && !card.reviewRequired && card.researchPriority !== 'low') row.explore++;
  if (card.interviewReview?.ready === true && !card.interviewReview.stale && !card.reviewRequired) row.interviews++;
}

const columns = [['Nicho', 'name'], ['Problemas', 'problems'], ['Solo su dueño', 'ownerOnly'], ['Abordables', 'addressable'],
  [`Con ${threshold}+ orígenes`, 'addressableReady'], [`Con ${threshold - 1}`, 'near'], ['Fichas activas', 'cards'], ['Explorar con evidencia', 'explore'],
  ['Para entrevistas', 'interviews'], ['Señales observadas en 30 días', 'signals30d'], ['Ítems compartidos en 30 días', 'shared30d']];
const list = [...rows.values()].sort((a, b) => b.addressableReady - a.addressableReady || b.near - a.near || b.addressable - a.addressable);
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
const safeName = name => String(name).replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
console.log(`Nichos de Assay a ${today}: ${view.funnel.signals} señales, ${view.funnel.problems} problemas, búsqueda diaria ${view.schedule === 'daily' ? 'activa' : 'apagada'}.\n`);
console.log(`| ${columns.map(([title]) => title).join(' | ')} |`);
console.log(`|${columns.map((_, index) => index ? '---:' : '---').join('|')}|`);
for (const row of list) {
  console.log(`| ${columns.map(([, key]) => key === 'name' ? safeName(row.name) + (row.enabled ? '' : ' (inactivo)') : row[key]).join(' | ')} |`);
}
