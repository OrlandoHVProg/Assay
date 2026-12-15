import { oppositeSteps } from './signals/cluster.ts';
import { termsOf } from './signals/resemblance.ts';

// A conservative veto after literal verification, also applied to saved verdicts.
// Word overlap alone neither proves coverage nor proves the absence of a feature.
const UNCERTAIN = /[?¿]|\b(?:podria\w*|quizas?|tal vez|parece|se espera|en el futuro|proximamente|pronto|en desarrollo|no (?:es (?:cierto|verdad) que|se sabe|queda claro|esta claro|consta|hay (?:datos|informacion|evidencia)|se menciona|se indica|encontramos)|sin (?:informacion|datos|evidencia)|might|may|could|coming soon|planned|unclear|(?:not true|false) that|no information|not mentioned|unknown)\b/;
const NEGATIVE = /\b(?:no|nunca|tampoco|imposible|incapaz|impide\w*|carece\w*|falta\w*|sin (?:posibilidad|opcion|soporte|poder)|not|never|cannot|\w+n['’]t|unable|lack\w*|missing|unsupported|unavailable|fails?)\b/;
const BURDEN = /\b(?:exig\w*|obliga\w*|requiere\w*|hay que|tengo que|a mano|manualmente|lleva (?:\w+ )?(?:horas|dias)|pierdo|pierde\w*|perdemos|falla\w*|solo (?:permite|admite|se puede|con|en)|require[sd]?|manually|have to|takes hours|only (?:allows|supports))\b/;
const VAGUE_TASK = termsOf('necesidad requisito dificultad mejora carencia problema fallo mano');
const GENERIC = termsOf('permite permitir admite soporta servicio opcion funcion posible disponible telefono movil web online equipo producto poder caso problema solucion supports support allows feature phone mobile product');
// Reading or writing data is a prerequisite. It does not show what the user
// can do with the data, nor what a third-party product could improve.
const TECHNICAL_SCOPE = /\b(?:permisos?|permissions?|(?:apps?|aplicacion(?:es)?) de terceros|third[- ]party (?:apps?|applications?)|android\.permission)\b/;
const DATA_ACCESS = /\b(?:leer|lee[ns]?|lectura|escritura|escribir|acceder|acceso|access(?:es|ing)?|read(?:s|ing)?|writ(?:es?|ing))\b|\b(?:read|write)_\w+/;

function normalized(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g,' ');
}

// Compare the task, never translate the quoted passage. A small, explicit
// vocabulary keeps the original word, action and polarity checks auditable.
function comparable(value: string) {
  return value.replace(/\b(?:(?:intercambi|cambi|permut)\w*|swap(?:s|ped|ping)?|exchang(?:e[sd]?|ing))\b/g, 'cambio')
    .replace(/\b(?:companeros?|ambas personas|co-?workers?|colleagues?)\b/g, 'pares')
    .replace(/\bshifts?\b/g, 'turno')
    .replace(/\b(?:rotas?|rosters?)\b/g, 'cuadrante')
    .replace(/\baccounts?\b/g, 'cuenta')
    .replace(/\b(?:(?:fusiona|combina)(?:r|n|s|mos)?|merg(?:e[sd]?|ing))\b/g, 'fusionar')
    .replace(/\b(?:pantry|pantries)\b/g, 'despensa')
    .replace(/\bmeal plans?\b/g, 'menu')
    .replace(/\bweekly\b/g, 'semanal')
    .replace(/\b(?:generat(?:e[sd]?|ing)|generar)\b/g, 'generar')
    .replace(/\b(?:files?|archivos?)\b/g, 'archivo')
    .replace(/\binvoices?\b/g, 'factura')
    .replace(/\brecipes?\b/g, 'receta')
    .replace(/\b(?:offline|sin conexion|sin internet|without (?:an )?internet(?: connection)?)\b/g, 'offline')
    .replace(/\b(?:gratis|gratuit[ao]|free|at no cost|sin coste)\b/g, 'gratis');
}

const WITHOUT_ACCOUNT = /\b(?:sin (?:tener |crear |abrir |necesitar )?(?:(?:otra|una|una segunda) )?cuenta|without (?:creating |having |needing )?(?:(?:another|a second|an) )?account|(?:do|does) not have an account|(?:don|doesn)['’]t have an account|no account (?:is )?(?:needed|required))\b/;
const ACCOUNT_REQUIRED = /\b(?:(?:requiere|exige|necesita|requires?|needs?|must (?:create|have)|unless (?:they|you) have) (?:una |otra |an |a second |another )?(?:cuenta|account)|account (?:is )?required)\b/;
const WITHOUT_INSTALL = /\b(?:sin (?:una )?instala(?:cion|r)|without (?:an )?install(?:ation|ing)|no installation (?:is )?(?:needed|required))\b/;
const INSTALL = /\b(?:instala\w*|install\w*)\b/;
const PLATFORM = /\b(?:android|ios|iphone|ipad|gratis|offline|windows|macos|linux)\b/g;

function restrictionConcern(kind: 'gap' | 'covered', text: string, wanted: string, topic: Topic) {
  const title = typeof topic.title === 'string' ? normalized(topic.title) : '';
  const required = wanted + ' ' + title;
  const excerpt = new Set(comparable(text).match(PLATFORM) ?? []);
  const restrictions = comparable(required).match(PLATFORM) ?? [];
  if (restrictions.some(term => !excerpt.has(term))) {
    return 'La cita no confirma la plataforma, el precio o la conexión del criterio.';
  }
  if (WITHOUT_ACCOUNT.test(required) && !WITHOUT_ACCOUNT.test(text) && !(kind === 'gap' && ACCOUNT_REQUIRED.test(text))) {
    return 'La cita no acredita el paso sin otra cuenta.';
  }
  if (WITHOUT_INSTALL.test(required) && (!INSTALL.test(text) || (kind === 'covered' && !WITHOUT_INSTALL.test(text)))) {
    return 'La cita no confirma si hace falta instalar la aplicación.';
  }
  if (oppositeSteps([title, wanted, text])) return 'La cita describe el paso opuesto al de la ficha.';
  return '';
}

// Keep the surrounding sentence: clipping "no" from "no permite…" must not
// reverse a verdict, even when the remaining substring is a perfect match.
function sentence(quote: string, citedText: string) {
  const start = citedText.indexOf(quote);
  if (start < 0) return quote;
  const before = citedText.slice(0, start).split(/[.!?]/).pop() ?? '';
  const after = /[.!?]$/.test(quote) ? '' : citedText.slice(start + quote.length).match(/^[^.!?]*[.!?]?/)?.[0] ?? '';
  return before + quote + after;
}

type Topic = { title?: unknown; problem?: unknown; nicheId?: unknown };
const CONDITIONS = termsOf('cuenta gratis offline android ios iphone ipad windows macos linux');
const OPERATIONS = termsOf('cambio exportar importar generar instalar desinstalar fusionar');

// Where the card names a concrete task, the model's criterion cannot shift
// the discussion to another feature. Older, sparsely titled cards still work.
function unrelated(topic: Topic, shared: string[], quoted: Set<string>) {
  const terms = (input: unknown) => termsOf(typeof input === 'string' ? comparable(normalized(input)) : '');
  const task = [...terms(topic.title)].filter(term => !GENERIC.has(term) && !VAGUE_TASK.has(term));
  const problem = terms(topic.problem);
  if (task.length < 2 || !task.some(term => problem.has(term))) return false;
  // A shared platform or a generic action ("swap colours" vs "swap shifts")
  // cannot substitute for the object of the action.
  const relevant = shared.filter(term => !CONDITIONS.has(term) && (task.includes(term) || problem.has(term)));
  if (!relevant.length) return true;
  const actions = task.filter(term => OPERATIONS.has(term));
  if (actions.length && !actions.some(term => shared.includes(term))) return true;
  const objects = task.filter(term => !CONDITIONS.has(term) && !OPERATIONS.has(term));
  return relevant.every(term => OPERATIONS.has(term)) && objects.length > 0 && !objects.some(term => quoted.has(term));
}

function withoutExceptions(s: string) {
  return s.replace(/\bwho (?:do not|don['’]t) have an account\b/g, 'without an account')
    .replace(/\b(?:no (?:se )?(?:requiere|hace falta|necesita|tienes que)|no solo|not only|no need to|does not require|no account (?:is )?(?:needed|required)|(?:do|does) not need (?:an|another) account)\b/g, '');
}

export function citationConcern(kind: 'gap' | 'covered', quote: string, criterion: string, citedText = quote, topic: Topic = {}): string {
  const context = normalized(sentence(quote, citedText));
  if (UNCERTAIN.test(context)) return 'La cita plantea una duda o una posibilidad, sin confirmar el paso.';
  const text = normalized(quote);
  const wanted = normalized(criterion);
  const task = typeof topic.title === 'string' ? normalized(topic.title) : wanted;
  if (TECHNICAL_SCOPE.test(context) && DATA_ACCESS.test(context) && !DATA_ACCESS.test(task)) {
    const actions = [...termsOf(comparable(task))].filter(term => OPERATIONS.has(term));
    const result = text.split(/[.!?;,]/).some(part => !DATA_ACCESS.test(part)
      && actions.some(action => termsOf(comparable(part)).has(action)));
    if (!result) return 'La cita describe el acceso a los datos. Falta comprobar el resultado de la tarea con esos datos.';
  }
  const restriction = restrictionConcern(kind, text, wanted, topic);
  if (restriction) return restriction;
  const terms = termsOf(comparable(text));
  const shared = [...termsOf(comparable(wanted))].filter(term => !GENERIC.has(term) && terms.has(term));
  // An infinitive at the beginning typically denotes the step, the rest its
  // object and constraints. A concrete burden can describe that object in
  // different words ("configurar un cambio lleva horas", "coordinar cambios").
  const actions = wanted.match(/^(?:[a-z]{3,}(?:ar|er|ir)|swap|exchange|import|export|generate|install|uninstall)\b/) ?? [];
  const actionTerms = termsOf(comparable(actions.join(' ')));
  const step = shared.some(term => actionTerms.has(term));
  const burden = kind === 'gap' && BURDEN.test(text);
  if (unrelated(topic, shared, terms) || !shared.length || (actionTerms.size && !step && !burden) || (step && shared.length === 1)) {
    return 'El fragmento no identifica con claridad la tarea del criterio.';
  }
  if (kind === 'covered') {
    if (NEGATIVE.test(withoutExceptions(context)) || BURDEN.test(withoutExceptions(context))) {
      return 'La cita niega o condiciona la cobertura. Hay que contrastar la restricción.';
    }
    if (shared.length < 2) return 'El fragmento menciona el tema sin demostrar la cobertura.';
    if (!text.split(/[.!?;]/).some(part => {
      const local = termsOf(comparable(part));
      return shared.filter(term => local.has(term)).length >= 2 && (!step || [...actionTerms].some(term => local.has(term)))
        && !restrictionConcern(kind, part, wanted, topic);
    })) return 'La cita no relaciona la tarea con la restricción en la misma frase.';
  } else {
    // A denial about a different feature in the same quote is not a gap.
    const clauses = withoutExceptions(text).split(/[.!?;,]|\b(?:pero|aunque|but|however)\b|\b(?:y|and) (?=(?:no|tampoco|cannot|does not)\b)/);
    if (!clauses.some(part => {
      if ((!NEGATIVE.test(part) && !BURDEN.test(part)) || restrictionConcern(kind, part, wanted, topic)) return false;
      const local = termsOf(comparable(part));
      return shared.some(term => local.has(term) && (!step || actionTerms.has(term)));
    })) return 'La cita no describe un fallo, una limitación ni un coste de ese paso.';
  }
  return '';
}
