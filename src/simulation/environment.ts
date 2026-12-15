const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FIRST_DAY = Date.UTC(2026, 10, 11) / DAY;
const ZONE = 'Europe/Madrid';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'heat' | 'wind';
export type EnvironmentWeather = {
  kind: WeatherKind;
  label: string;
  temperatureC: number;
  cloudCover: number;
  precipitation: number;
  windKph: number;
};
export type IncidentKind = 'power_outage' | 'water_outage' | 'maintenance' | 'accident' | 'community';
export type EnvironmentIncident = {
  id: string;
  kind: IncidentKind;
  title: string;
  description: string;
  startsAt: number;
  endsAt: number;
  affectedPlaceIds: string[];
};
export type EnvironmentState = {
  weather: EnvironmentWeather;
  services: { electricity: boolean; water: boolean };
  incidents: EnvironmentIncident[];
};
export type EnvironmentTransition = {
  id: string;
  at: number;
  eventType: 'weather' | 'incident';
  phase: 'started' | 'ended';
  kind: WeatherKind | IncidentKind;
  title: string;
  description: string;
  affectedPlaceIds: string[];
};

const civilDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
});
const civilClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
});

function numericParts(formatter: Intl.DateTimeFormat, at: number): Record<string, number> {
  return Object.fromEntries(formatter.formatToParts(at).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

function localDay(at: number): number {
  const { year, month, day } = numericParts(civilDate, at);
  return Date.UTC(year, month - 1, day) / DAY;
}

/** The scheduled times are outside Madrid's repeated or missing DST hours. */
function atLocalMinute(day: number, minuteOfDay: number): number {
  const nominal = day * DAY + minuteOfDay * MINUTE;
  const { year, month, day: date, hour, minute } = numericParts(civilClock, nominal);
  const offset = Date.UTC(year, month - 1, date, hour, minute) - nominal;
  return nominal - offset;
}

/** Duration to the next civil wake time, including a change of daylight saving time. */
export function minutesUntilCivilTime(at: number, minuteOfDay: number): number {
  const day = localDay(at);
  const today = atLocalMinute(day, minuteOfDay);
  const target = today > at ? today : atLocalMinute(day + 1, minuteOfDay);
  return Math.max(1, Math.ceil((target - at) / MINUTE));
}

const MONTHLY_TEMPERATURE = [12, 13, 15, 17, 21, 25, 29, 28, 24, 20, 16, 13];
const WEATHER_PROFILE: Record<WeatherKind, Omit<EnvironmentWeather, 'kind' | 'temperatureC'>> = {
  clear: { label: 'Despejado', cloudCover: .12, precipitation: 0, windKph: 8 },
  cloudy: { label: 'Nublado', cloudCover: .78, precipitation: 0, windKph: 10 },
  rain: { label: 'Lluvia', cloudCover: .95, precipitation: .75, windKph: 18 },
  heat: { label: 'Calor', cloudCover: .08, precipitation: 0, windKph: 6 },
  wind: { label: 'Viento', cloudCover: .4, precipitation: 0, windKph: 38 },
};

type WeatherSchedule = { kind: Exclude<WeatherKind, 'clear'>; minute: number; duration: number; title: string; description: string };
type IncidentSchedule = Omit<EnvironmentIncident, 'id' | 'startsAt' | 'endsAt'> & { minute: number; duration: number; endTitle: string; endDescription: string };
const WEATHER_SCHEDULE: (WeatherSchedule | null)[] = [
  null,
  { kind: 'rain', minute: 8 * 60 + 10, duration: 110, title: 'Empieza a llover', description: 'Las calles mojadas añaden hasta cinco minutos a los trayectos por el barrio.' },
  { kind: 'cloudy', minute: 7 * 60 + 30, duration: 540, title: 'Mañana nublada', description: 'Una capa de nubes cubre Puerto Claro.' },
  { kind: 'wind', minute: 14 * 60 + 20, duration: 180, title: 'Rachas de viento', description: 'El viento añade hasta tres minutos a los desplazamientos al aire libre.' },
  null,
  { kind: 'heat', minute: 12 * 60, duration: 240, title: 'Una tarde de calor', description: 'La actividad y los desplazamientos al aire libre requieren algo más de energía.' },
  { kind: 'rain', minute: 17 * 60, duration: 80, title: 'Chubasco de la tarde', description: 'Las calles mojadas añaden hasta cinco minutos a los trayectos por el barrio.' },
];
const INCIDENT_SCHEDULE: (IncidentSchedule | null)[] = [
  { kind: 'community', minute: 18 * 60, duration: 90, title: 'Encuentro vecinal en la plaza', description: 'Durante hora y media, la Plaza del Olmo es punto de encuentro para quienes quieran acercarse.', affectedPlaceIds: ['plaza'], endTitle: 'Termina el encuentro vecinal', endDescription: 'La plaza recupera su uso habitual.' },
  { kind: 'maintenance', minute: 10 * 60 + 30, duration: 60, title: 'Limpieza en el parque', description: 'El Parque del Río queda cerrado una hora por tareas de limpieza.', affectedPlaceIds: ['parque'], endTitle: 'Reabre el Parque del Río', endDescription: 'Han terminado las tareas de limpieza y se puede volver al parque.' },
  { kind: 'water_outage', minute: 9 * 60, duration: 40, title: 'Corte temporal de agua', description: 'Se interrumpe el agua durante cuarenta minutos en los hogares A, C y D y en el café.', affectedPlaceIds: ['hogar-a', 'hogar-c', 'hogar-d', 'cafe'], endTitle: 'Vuelve el agua', endDescription: 'Se restablece el agua en las viviendas y el café afectados.' },
  null,
  { kind: 'power_outage', minute: 11 * 60 + 15, duration: 45, title: 'Corte temporal de electricidad', description: 'El Espacio Compartido y el hogar E se quedan sin electricidad durante cuarenta y cinco minutos.', affectedPlaceIds: ['cowork', 'hogar-e'], endTitle: 'Vuelve la electricidad', endDescription: 'Se restablece el suministro en el Espacio Compartido y en el hogar E.' },
  { kind: 'community', minute: 18 * 60 + 30, duration: 80, title: 'Tarde abierta en el centro cívico', description: 'El centro cívico dedica un rato a lecturas y actividades abiertas del barrio.', affectedPlaceIds: ['centrocivico'], endTitle: 'Termina la tarde abierta', endDescription: 'El centro cívico vuelve a su horario habitual.' },
  { kind: 'accident', minute: 14 * 60 + 40, duration: 25, title: 'Atención a una caída en bicicleta', description: 'El acceso al Parque del Río permanece cerrado durante veinticinco minutos mientras se presta ayuda por una caída en bicicleta.', affectedPlaceIds: ['parque'], endTitle: 'Reabre el acceso al Parque del Río', endDescription: 'Ha terminado la atención a la caída y se puede volver a entrar al parque.' },
  null,
];

type ScheduledDay = {
  clear: EnvironmentWeather;
  weather?: { profile: EnvironmentWeather; startsAt: number; endsAt: number };
  incident?: EnvironmentIncident;
  transitions: EnvironmentTransition[];
};
const recentDays = new Map<number, ScheduledDay>();

function scenarioIndex(day: number, salt: number, size: number): number {
  let mixed = (day - FIRST_DAY) ^ salt;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x7feb352d);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x846ca68b);
  return ((mixed ^ (mixed >>> 16)) >>> 0) % size;
}

function scheduledDay(day: number): ScheduledDay {
  const cached = recentDays.get(day);
  if (cached) return cached;
  const base = MONTHLY_TEMPERATURE[new Date(day * DAY).getUTCMonth()];
  const result: ScheduledDay = { clear: { kind: 'clear', temperatureC: base, ...WEATHER_PROFILE.clear }, transitions: [] };
  // Independent seeds give varied dates while reproducing exactly the same saved world.
  const weather = WEATHER_SCHEDULE[scenarioIndex(day, 0x45d9f3b, WEATHER_SCHEDULE.length)];
  if (weather) {
    const startsAt = atLocalMinute(day, weather.minute);
    const endsAt = startsAt + weather.duration * MINUTE;
    const temperatureC = weather.kind === 'heat' ? base + 5 : base - (weather.kind === 'rain' ? 3 : 1);
    const profile = { kind: weather.kind, temperatureC, ...WEATHER_PROFILE[weather.kind] };
    if (weather.kind === 'heat' && temperatureC < 25) profile.label = 'Templado';
    const mild = profile.label === 'Templado';
    result.weather = { profile, startsAt, endsAt };
    const prefix = `environment-${day}-${weather.kind}`;
    result.transitions.push(
      { id: `${prefix}-started`, at: startsAt, eventType: 'weather', phase: 'started', kind: weather.kind, title: mild ? 'Una tarde más cálida de lo habitual' : weather.title, description: mild ? 'La temperatura sube unos grados durante la tarde.' : weather.description, affectedPlaceIds: [] },
      { id: `${prefix}-ended`, at: endsAt, eventType: 'weather', phase: 'ended', kind: weather.kind, title: 'Vuelve el tiempo estable', description: 'El barrio recupera sus condiciones habituales para desplazarse al aire libre.', affectedPlaceIds: [] },
    );
  }
  const incident = INCIDENT_SCHEDULE[scenarioIndex(day, 0x19a2359, INCIDENT_SCHEDULE.length)];
  if (incident) {
    const startsAt = atLocalMinute(day, incident.minute);
    const endsAt = startsAt + incident.duration * MINUTE;
    const id = `environment-${day}-${incident.kind}`;
    const { kind, title, description, affectedPlaceIds } = incident;
    result.incident = { id, kind, title, description, affectedPlaceIds, startsAt, endsAt };
    result.transitions.push(
      { id: `${id}-started`, at: startsAt, eventType: 'incident', phase: 'started', kind, title, description, affectedPlaceIds },
      { id: `${id}-ended`, at: endsAt, eventType: 'incident', phase: 'ended', kind, title: incident.endTitle, description: incident.endDescription, affectedPlaceIds },
    );
  }
  result.transitions.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  recentDays.set(day, result);
  if (recentDays.size > 8) recentDays.delete(recentDays.keys().next().value!);
  return result;
}

export function environmentAt(at: number): EnvironmentState {
  const schedule = scheduledDay(localDay(at));
  const { weather, incident } = schedule;
  const active = incident && at >= incident.startsAt && at < incident.endsAt ? incident : null;
  return {
    weather: { ...(weather && at >= weather.startsAt && at < weather.endsAt ? weather.profile : schedule.clear) },
    services: { electricity: active?.kind !== 'power_outage', water: active?.kind !== 'water_outage' },
    incidents: active ? [{ ...active, affectedPlaceIds: [...active.affectedPlaceIds] }] : [],
  };
}

export function environmentTransitions(from: number, to: number): EnvironmentTransition[] {
  if (to <= from) return [];
  const first = localDay(from);
  const last = localDay(to);
  const crossed: EnvironmentTransition[] = [];
  for (let day = first; day <= last; day++) {
    for (const transition of scheduledDay(day).transitions) {
      if (transition.at > from && transition.at <= to) crossed.push({ ...transition, affectedPlaceIds: [...transition.affectedPlaceIds] });
    }
  }
  return crossed;
}

export function serviceAt(environment: EnvironmentState, placeId: string, service: 'electricity' | 'water'): boolean {
  const kind = service === 'electricity' ? 'power_outage' : 'water_outage';
  return !environment.incidents.some(incident => incident.kind === kind && incident.affectedPlaceIds.includes(placeId));
}

export function temporarilyClosed(environment: EnvironmentState, placeId: string): boolean {
  return environment.incidents.some(incident => ['maintenance', 'accident'].includes(incident.kind) && incident.affectedPlaceIds.includes(placeId));
}
