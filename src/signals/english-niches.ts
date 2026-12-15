import { DEFAULT_NICHES } from './niches.ts';
import type { NicheSeed } from './types.ts';

// English starter queries for a fresh database. IDs are shared across languages.
// Changing a browser preference must never edit an existing niche or its sources.
const english: Record<string, [string, string, string[], string[], string[]]> = {
  'turnos-pequeno-negocio': [
    'Shift planning for small teams', 'How restaurants and shops schedule shifts, swaps and time off.',
    ['employee scheduling', 'shift swaps', 'team rota'],
    ['restaurant scheduling app problems shift swaps', 'small business shift scheduling workarounds'],
    ['shift exchange team chat', 'subreddit:smallbusiness schedule spreadsheet'],
  ],
  'autonomos-facturacion': [
    'Freelance invoicing and taxes', 'How freelancers track expenses, invoice clients and prepare tax returns.',
    ['freelance invoices', 'expense tracker', 'self employed taxes'],
    ['freelancers frustrated invoicing software', 'tracking quarterly taxes spreadsheet problems'],
    ['subreddit:freelance invoicing spreadsheet', 'solo business tracking expenses'],
  ],
  'piso-compartido': [
    'Shared household expenses and chores', 'How roommates divide rent, bills, purchases and housework.',
    ['shared expenses', 'split bills', 'roommate chores'],
    ['roommate expense splitting app complaints', 'roommates shared bills spreadsheet problems'],
    ['roommates split bills chores spreadsheet', 'shared apartment chores schedule'],
  ],
  'repartidores-plataforma': [
    'Delivery and gig work', 'How independent drivers track mileage, income, expenses and hours across platforms.',
    ['delivery driver mileage', 'gig earnings'], ['delivery driver expenses spreadsheet problems'],
    ['delivery driver track mileage expenses spreadsheet'],
  ],
  'cuidadores-familiares': [
    'Coordinating family care', 'How family caregivers share schedules, appointments and daily tasks.',
    ['family care calendar', 'caregiver scheduling'], ['family caregiver shared calendar problems'],
    ['sibling caregiver shared schedule', 'caregiver task spreadsheet'],
  ],
  'peticiones-app-sin-respuesta': [
    'Unanswered app requests', 'People looking for an app that does not seem to exist.',
    [], ['forum "wish there was an app"'], ['"wish there was an app"', '"is there an app for"'],
  ],
  'hojas-de-calculo-apano': [
    'Spreadsheet workarounds', 'People using a spreadsheet or script when existing tools do not fit their workflow.',
    [], ['forum "built a spreadsheet" "could not find"'], ['"made a spreadsheet"', '"I track everything in Excel"'],
  ],
};

export const ENGLISH_NICHES: readonly NicheSeed[] = DEFAULT_NICHES.map(seed => {
  const local = english[seed.id];
  if (!local) return seed;
  const [name, description, appStoreTerms, webQueries, redditQueries] = local;
  return { ...seed, name, description, appStoreTerms, webQueries, redditQueries, language: 'en', country: 'us' };
});
