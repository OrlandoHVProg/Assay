// Default niches, seeded once into an empty table. The owner can edit or delete them.
//
// Second version (2026-11-15). The first one leaned on App Store reviews of official apps and had a whole niche
// about public paperwork: it produced complaints only the administration can fix, which are not opportunities.
// This one keeps the themed niches away from platforms and paperwork, and adds three discovery niches with no
// fixed topic that look for people asking for a tool they cannot find or describing the workaround they built.
// Discovery niches have no App Store terms on purpose: the reviews of an app are complaints about that app.
//
// Third version (2026-11-15). Same niches; each one gains queries for Stack Exchange, the free source where people
// ask for a tool in the first person. Those sites are in English, so the queries are too, also in the Spanish
// niches. Without a site in front, a query searches Software Recommendations.
// The API only returns a question that holds every word of the query, and these sites are small: measured live on
// 2026-11-15, «employee shift scheduling» gave 0 questions in five years, «shift scheduling» 1 and «scheduling» 52.
// So the themed niches use one word, two at most, and only words that returned something that day.
import type { NicheSeed } from './types.ts';

/**
 * Niches the first list seeded and this one drops. A database seeded with them keeps them until the owner asks to
 * adopt this list, and even then they are only switched off: deleting a niche deletes its problems.
 */
export const RETIRED_DEFAULT_NICHES: readonly string[] = Object.freeze(['mayores-tramites-digitales']);
/**
 * Which list this is. A database records the one it was seeded with or adopted, so the offer to adopt it is made
 * once: deleting or editing a default afterwards is the owner's choice, not a list waiting to be applied.
 */
export const DEFAULT_NICHES_VERSION = '3';

export const DEFAULT_NICHES: readonly NicheSeed[] = Object.freeze([
  {
    id: 'turnos-pequeno-negocio', name: 'Turnos en pequeño negocio',
    description: 'Bares, tiendas y pequeños equipos que cuadran turnos, cambios y vacaciones a mano o con apps de calendario.',
    language: 'es', country: 'es',
    appStoreTerms: ['turnos trabajo', 'cuadrante turnos', 'horario empleados'], appStoreIds: [], hnQueries: [],
    webQueries: ['quejas de apps de cuadrante de turnos en hostelería y comercio', 'problemas al organizar turnos y cambios de turno en un negocio pequeño foro'],
    redditQueries: ['cuadrante turnos empleados', 'cambio de turno compañeros grupo de whatsapp', 'subreddit:smallbusiness employee schedule spreadsheet'],
    stackQueries: ['scheduling', 'shift', 'webapps: scheduling'],
    enabled: true,
  },
  {
    id: 'autonomos-facturacion', name: 'Autónomos: facturación e impuestos',
    description: 'Autónomos en España que facturan, guardan gastos y presentan impuestos trimestrales por su cuenta.',
    language: 'es', country: 'es',
    appStoreTerms: ['facturas autónomos', 'facturación autónomos', 'gastos autónomo'], appStoreIds: [], hnQueries: [],
    webQueries: ['quejas de programas de facturación para autónomos', 'autónomo problemas con la declaración trimestral del IVA foro'],
    redditQueries: ['autónomo programa facturas gastos', 'autónomo excel facturas trimestre', 'subreddit:askspain autónomo facturación'],
    stackQueries: ['invoicing', 'invoice', 'bookkeeping', 'freelancer', 'webapps: invoice'],
    enabled: true,
  },
  {
    id: 'piso-compartido', name: 'Piso compartido: gastos y convivencia',
    description: 'Personas que comparten piso y reparten alquiler, facturas, compras y tareas de casa.',
    language: 'es', country: 'es',
    appStoreTerms: ['gastos compartidos', 'dividir gastos piso', 'tareas del hogar'], appStoreIds: [], hnQueries: [],
    webQueries: ['problemas al repartir gastos en un piso compartido foro', 'quejas de apps para dividir gastos entre compañeros de piso'],
    redditQueries: ['gastos piso compartido compañeros', 'compañeros de piso tareas limpieza', 'roommates split bills chores spreadsheet'],
    stackQueries: ['chores', 'household', 'expenses', 'webapps: expenses'],
    enabled: true,
  },
  {
    id: 'repartidores-plataforma', name: 'Repartidores y trabajo por plataforma',
    description: 'Repartidores y conductores que trabajan para plataformas y llevan por su cuenta ingresos, kilómetros, gastos y horas. Interesa cómo llevan esas cuentas, no las quejas sobre la plataforma para la que trabajan.',
    language: 'es', country: 'es',
    appStoreTerms: ['repartidor', 'control kilómetros', 'ingresos repartidor'], appStoreIds: [], hnQueries: [],
    webQueries: ['repartidores que apuntan ingresos, kilómetros y gastos en un Excel o una libreta y qué les falta', 'repartidor autónomo problemas para llevar la cuenta de ingresos y gastos foro'],
    redditQueries: ['repartidor autónomo gastos kilómetros', 'rider cuentas ingresos gasolina', 'delivery driver track mileage expenses spreadsheet'],
    stackQueries: ['income', 'logbook', 'android: mileage', 'android: expenses'],
    enabled: true,
  },
  {
    id: 'cuidadores-familiares', name: 'Cuidadores familiares: coordinación y medicación',
    description: 'Familiares que cuidan de una persona mayor o dependiente y se organizan entre ellos: medicación, citas médicas y turnos entre hermanos. No interesan los trámites ni las ayudas de la administración.',
    language: 'es', country: 'es',
    appStoreTerms: ['cuidador familiar', 'recordatorio medicación', 'cuidado de mayores'], appStoreIds: [], hnQueries: [],
    webQueries: ['cuidadores familiares problemas para coordinarse entre hermanos foro', 'cómo organizar la medicación y las citas de un padre mayor entre varios familiares foro'],
    redditQueries: ['cuidar padre mayor hermanos turnos', 'medicación madre mayor recordar pastillas', 'subreddit:CaregiverSupport siblings schedule medication'],
    stackQueries: ['medication', 'elderly', 'shared calendar', 'appointments', 'android: medication'],
    enabled: true,
  },
  {
    id: 'indie-dev-tools', name: 'Missing tools for independent developers',
    description: 'Solo developers and tiny teams describing a tool they need, pay too much for, or patch together themselves.',
    language: 'en', country: 'us',
    appStoreTerms: [], appStoreIds: [],
    hnQueries: ['"I wish there was" tool', '"is there a tool" solo developer', '"I ended up writing my own"', '"too expensive" indie alternative'],
    webQueries: ['indie developers complaining about a tool they pay for and want to replace'],
    redditQueries: ['subreddit:SideProject "is there a tool"', 'subreddit:selfhosted "I ended up writing my own"', 'subreddit:webdev "too expensive" alternative'],
    stackQueries: ['self-hosted alternative', 'open source alternative too expensive', 'tool for solo developer', 'superuser: is there a tool'],
    enabled: true,
  },
  {
    id: 'peticiones-app-sin-respuesta', name: 'Peticiones de app sin respuesta',
    description: 'Sin tema fijo. Personas que preguntan si existe una app o herramienta para algo y no la encuentran, o que dicen que ojalá existiera. Vale cualquier ámbito. No interesan las quejas sobre una app concreta ni los trámites de la administración.',
    language: 'es', country: 'es',
    appStoreTerms: [], appStoreIds: [], hnQueries: [],
    webQueries: [
      'gente que pregunta «¿alguna app para…?» en foros y no recibe ninguna que le sirva',
      'mensajes del tipo «ojalá existiera una app que…» en foros y comunidades',
      'personas que escriben «no encuentro ninguna app que…» y explican qué necesitan',
    ],
    redditQueries: ['"alguna app para"', '"ojalá existiera una app"', '"no encuentro ninguna app"', '"existe alguna app" OR "existe alguna aplicación"', '"hay alguna app que"'],
    stackQueries: ['is there an app', 'looking for an app', 'android: is there an app', 'apple: is there an app'],
    enabled: true,
  },
  {
    id: 'unanswered-tool-requests', name: 'Unanswered tool requests',
    description: 'No fixed topic. People asking whether an app or tool exists for something and not finding one, wishing it existed, saying they would pay for it, or describing the spreadsheet they still use because nothing fits. Any field counts. Complaints about one specific app and government paperwork do not.',
    language: 'en', country: 'us',
    appStoreTerms: [], appStoreIds: [],
    hnQueries: ['"is there an app that"', '"why is there no"', '"I still use a spreadsheet for"', '"I\'d pay for"'],
    webQueries: [
      'people asking "is there an app that" in forums and getting no answer that works',
      'posts asking "why is there no" app or tool for a specific everyday task',
      'people saying "I\'d pay for" a tool that does not exist yet and describing what it should do',
    ],
    redditQueries: ['"is there an app that"', '"why is there no app"', '"I\'d pay for" app OR tool', '"I wish there was an app"', '"I still use a spreadsheet for"', 'subreddit:SomebodyMakeThis'],
    stackQueries: ['is there a tool', 'looking for software', 'does such a tool exist', 'webapps: is there a web app', 'superuser: looking for a tool'],
    enabled: true,
  },
  {
    id: 'hojas-de-calculo-apano', name: 'Hojas de cálculo como apaño',
    description: 'Sin tema fijo. Personas que llevan algo en un Excel, una hoja de Google, notas o un script propio porque ninguna app les sirve, y cuentan qué apuntan y qué les falta. Vale cualquier ámbito. No interesan las dudas sobre fórmulas ni los trámites de la administración.',
    language: 'es', country: 'es',
    appStoreTerms: [], appStoreIds: [], hnQueries: [],
    webQueries: [
      'personas que cuentan «lo llevo en un Excel porque» ninguna app les sirve',
      'gente que se ha montado una hoja de cálculo propia para organizar algo y explica qué le falta',
      'foro «me hice un Excel para» controlar algo que ninguna aplicación cubre',
    ],
    redditQueries: ['"lo llevo en un excel"', '"me hice un excel" OR "me he hecho un excel"', '"en una hoja de cálculo porque"', '"uso un excel para" app'],
    stackQueries: ['instead of a spreadsheet', 'replace excel spreadsheet', 'currently using excel', 'webapps: instead of google sheets'],
    enabled: true,
  },
]);
