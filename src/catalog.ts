/**
 * Publicly documented product capabilities, checked against the source URL.
 * `verified` describes those capabilities only. The local simulation uses
 * generic functional adapters; it does not connect to or reproduce these apps.
 * A person only knows the entries explicitly assigned to their own knowledge.
 */
export type SolutionVerification = 'verified' | 'simulated' | 'unknown';

export interface SolutionCatalogEntry {
  id: string;
  name: string;
  category: string;
  description: string;
  url: string;
  sourceUrl: string;
  verifiedAt: string;
  capabilities: string[];
  simulationCoverage: string[];
  limitations: string[];
  verification: SolutionVerification;
}

export const CATALOG_VERIFIED_AT = '2026-11-11';

export const SOLUTION_CATALOG: readonly SolutionCatalogEntry[] = [
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    category: 'calendar',
    description: 'Calendario que permite compartir disponibilidad y eventos con permisos distintos.',
    url: 'https://calendar.google.com/',
    sourceUrl: 'https://support.google.com/calendar/answer/37082?hl=en',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Compartir un calendario con personas o grupos', 'Dar acceso a disponibilidad o detalles de eventos', 'Permitir editar eventos según el permiso'],
    simulationCoverage: ['Agenda genérica con fecha, participantes y conflictos de horario', 'Disponibilidad conocida únicamente cuando se comparte dentro de la simulación'],
    limitations: ['No accede a calendarios reales ni envía invitaciones.', 'No reproduce la interfaz, permisos completos ni sincronización de Google Calendar.', 'Las políticas de una organización pueden limitar el calendario real.'],
    verification: 'verified',
  },
  {
    id: 'google-keep',
    name: 'Google Keep',
    category: 'shared-notes',
    description: 'Notas y listas que se pueden compartir para editar su contenido con otras personas.',
    url: 'https://keep.google.com/',
    sourceUrl: 'https://support.google.com/keep/answer/6101196?hl=en',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Compartir notas y listas con colaboradores', 'Editar conjuntamente el contenido de una nota', 'Mantener etiquetas, colores y recordatorios personales'],
    simulationCoverage: ['Nota o lista genérica compartida con participantes explícitos', 'Registrar elementos pendientes y cambios de contenido'],
    limitations: ['No crea ni lee notas reales.', 'No reproduce la interfaz, multimedia ni recordatorios de Google Keep.', 'Compartir una nota real permite editarla; las preferencias personales no son necesariamente compartidas.'],
    verification: 'verified',
  },
  {
    id: 'splitwise',
    name: 'Splitwise',
    category: 'shared-expenses',
    description: 'Registro de gastos compartidos y saldos de lo que cada participante debe a los demás.',
    url: 'https://www.splitwise.com/',
    sourceUrl: 'https://kb.splitwise.com/getting-started/how-do-i-use-splitwise',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Organizar gastos en grupos o entre participantes concretos', 'Registrar importe, pagador y reparto de un gasto', 'Consultar saldos y registrar pagos para saldar deudas'],
    simulationCoverage: ['Libro de gastos genérico con pagador, participantes y reparto', 'Calcular saldos simulados y registrar un acuerdo de pago'],
    limitations: ['No mueve dinero ni accede a cuentas reales.', 'No reproduce Splitwise, sus métodos de pago ni sus cálculos completos.', 'Las integraciones de pago reales dependen del país y del servicio.'],
    verification: 'verified',
  },
  {
    id: 'whatsapp-groups',
    name: 'Grupos de WhatsApp',
    category: 'group-messaging',
    description: 'Conversaciones de grupo con mensajes, encuestas y coordinación de eventos.',
    url: 'https://www.whatsapp.com/groups',
    sourceUrl: 'https://www.whatsapp.com/groups',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Conversar mediante mensajes de grupo', 'Crear encuestas y eventos con respuestas de asistencia', 'Gestionar participantes y opciones de privacidad del grupo'],
    simulationCoverage: ['Conversación genérica visible solo para miembros simulados', 'Propuestas, respuestas y acuerdos registrados como mensajes'],
    limitations: ['No envía mensajes a WhatsApp ni invita a personas reales.', 'No reproduce la interfaz, llamadas, cifrado ni entrega de WhatsApp.', 'Un mensaje simulado no demuestra que una persona real lo haya leído o aceptado.'],
    verification: 'verified',
  },
  {
    id: 'bring',
    name: 'Bring!',
    category: 'shopping-lists',
    description: 'Listas de la compra compartidas con familia, pareja o compañeros de vivienda.',
    url: 'https://www.getbring.com/',
    sourceUrl: 'https://www.getbring.com/en/features/collaborative',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Crear y compartir listas de la compra', 'Sincronizar listas entre participantes', 'Enviar mensajes a los participantes de una lista'],
    simulationCoverage: ['Lista de compra genérica con elementos pendientes y adquiridos', 'Compartir cambios entre miembros simulados de la lista'],
    limitations: ['No sincroniza con Bring! ni realiza compras.', 'No reproduce su interfaz, catálogo de productos, ofertas o notificaciones reales.'],
    verification: 'verified',
  },
  {
    id: 'meetup',
    name: 'Meetup',
    category: 'community',
    description: 'Descubrimiento de comunidades y eventos según intereses, ubicación y fechas.',
    url: 'https://www.meetup.com/',
    sourceUrl: 'https://help.meetup.com/hc/en-us/articles/39235072484109-Finding-an-event',
    verifiedAt: CATALOG_VERIFIED_AT,
    capabilities: ['Buscar grupos y eventos por palabras clave', 'Filtrar eventos por fecha, distancia, categoría y modalidad', 'Guardar eventos o confirmar asistencia'],
    simulationCoverage: ['Tablón genérico de actividades ficticias con tema, lugar y fecha', 'Decisión individual de interesarse o asistir a una actividad simulada'],
    limitations: ['No consulta eventos reales ni registra asistencia en Meetup.', 'No reproduce recomendaciones, grupos, moderación o interfaz de Meetup.', 'La oferta local y la asistencia de otras personas no se deducen del catálogo.'],
    verification: 'verified',
  },
];

/** Lookup is for the engine; do not expose the whole result as every person's knowledge. */
export function getCatalogEntry(id: string): SolutionCatalogEntry | undefined {
  return SOLUTION_CATALOG.find((entry) => entry.id === id);
}

/** Select only product knowledge explicitly held by this simulated individual. */
export function catalogForKnownIds(knownIds: readonly string[]): SolutionCatalogEntry[] {
  const known = new Set(knownIds);
  return SOLUTION_CATALOG.filter((entry) => known.has(entry.id));
}

export const catalog = SOLUTION_CATALOG;
