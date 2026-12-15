import type { WorldEvent } from './types.ts';

const PAGE_SIZE = 80;
const civilDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const activityVersion = (events: readonly WorldEvent[]) => `${events.length}:${events.at(-1)?.id ?? ''}`;

/** The log is append-only. A preceding event, unlike an offset from the latest, stays put as the city runs. */
export function activityPage(events: readonly WorldEvent[], query: URLSearchParams) {
  const section = query.get('section') ?? 'all';
  const date = query.get('day') ?? '';
  const before = query.get('before');
  if (!['all', 'days', 'talks'].includes(section) || (date && (section !== 'days' || !/^\d{4}-\d{2}-\d{2}$/.test(date))))
    throw new Error('Filtro de actividad no válido.');
  const days = new Set<string>();
  const entries = [];
  let day = date, found = before === null, next = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (section === 'days') {
      const current = civilDay.format(event.simTime);
      days.add(current);
      day ||= current;
      if (current !== day) continue;
    }
    if (section === 'talks' && event.action?.kind !== 'talk' && !/conversation|talk|convers|social/i.test(`${event.source} ${event.kind}`)) continue;
    if (!found) { found = event.id === before; continue; }
    if (entries.length >= PAGE_SIZE) {
      next++;
      if (section !== 'days' && next === PAGE_SIZE) break;
      continue;
    }
    const { id, title, description, source, simTime, agentIds } = event;
    entries.push({ id, title, description, source, simTime, agentIds });
  }
  if (!found || (date && !days.has(date))) throw new Error('No se encuentra ese tramo del historial. Vuelve a abrir Actividad.');
  return { entries, days: [...days], day, next: Math.min(PAGE_SIZE, next), version: activityVersion(events) };
}
