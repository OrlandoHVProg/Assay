import {trUI} from './language.js';
// Both the API and the panel use these rules. A missing observation never enters the denominator.
export const factors = [
  ['pain', trUI('Gravedad del problema'), 20, trUI('¿Qué ha perdido el usuario y con qué frecuencia?')],
  ['payment', trUI('Disposición a pagar'), 20, trUI('¿Quién paga hoy y por qué alternativa?')],
  ['gap', trUI('Ventaja frente a alternativas'), 15, trUI('¿Qué tarea sigue sin resolverse?')],
  ['reach', trUI('Distribución'), 15, trUI('¿Cómo llegarías a los primeros compradores?')],
  ['margin', trUI('Rentabilidad'), 15, trUI('¿Qué margen dejan los costes reales?')],
  ['solo', trUI('Viabilidad en solitario'), 10, trUI('¿Puedes construirlo y mantenerlo tú?')],
  ['risk', trUI('Control del riesgo'), 5, trUI('¿Puedes controlar la dependencia de terceros?')],
];
export const assumptions = [
  ['customers',trUI('Clientes de pago')], ['price',trUI('Precio mensual por cliente')], ['fee',trUI('Comisión (%)')],
  ['hosting',trUI('Infraestructura fija al mes')], ['ai',trUI('IA mensual por cliente')],
  ['newCustomers',trUI('Altas de pago este mes')], ['cac',trUI('Captación por alta')],
];
export const scenarios = [trUI('Prudente'),trUI('Central'),trUI('Optimista')];
function number(value, min, max, whole = false) {
  if (!Number.isFinite(value) || value < min || value > max ||
    (whole ? !Number.isInteger(value) : Math.abs(Math.round(value * 100) - value * 100) > 0.000001))
    throw new Error(trUI('Revisa los importes, las notas y los pesos.'));
  return value;
}
function note(value) {
  if (typeof value !== 'string' || value.length > 500) throw new Error(trUI('Cada nota admite hasta 500 caracteres.'));
  return value.trim();
}

export function evaluateBusiness(input) {
  let total = 0, known = 0, points = 0, certainty = 0;
  const ratings = {}, missing = [];
  for (const [key,label] of factors) {
    const row = input?.ratings?.[key];
    const weight = number(row?.weight, 0, 100, true);
    const score = row.score === null ? null : number(row.score, 0, 5, true);
    const confidence = number(row.confidence, 1, 3, true);
    const reason = note(row.reason), source = note(row.source);
    ratings[key] = { score, weight, confidence, reason, source };
    total += weight;
    if (score === null) {
      if (weight) missing.push(label);
      continue;
    }
    if (!reason || !source) throw new Error(`${label} ${trUI("necesita una razón y una evidencia.")}`);
    known += weight;
    points += weight * score;
    certainty += weight * confidence;
  }
  if (!total) throw new Error(trUI('Asigna un peso positivo al menos a un criterio.'));
  const plans = scenarios.map((_, index) => {
    const plan = {};
    for (const [key] of assumptions) {
      const value = input.plans?.[index]?.[key];
      const count = key === 'customers' || key === 'newCustomers';
      plan[key] = value == null ? null : number(value, 0, key === 'fee' ? 100 : 1000000, count);
    }
    if (plan.customers !== null && plan.newCustomers > plan.customers)
      throw new Error(trUI('Las altas deben estar incluidas en los clientes de pago.'));
    return plan;
  });
  return { ratings, plans, missing, coverage: Math.round(100 * known / total),
    score: known ? Math.round(points * 20 / known) : null,
    confidence: !known ? trUI('Sin evaluar') : certainty / total >= 2.5 ? trUI('Alta') : certainty / total >= 1.5 ? trUI('Media') : trUI('Baja') };
}

export function forecast(plan) {
  if (!plan || assumptions.some(([key]) => plan[key] == null)) return null;
  const { price, fee, customers, newCustomers, hosting, ai, cac } = plan;
  // Cents per subscription, including rounding of the fee on each charge.
  const cents = n => Math.round(n * 100);
  const gross = cents(price) * customers;
  const contribution = cents(price) - Math.round(cents(price) * cents(fee) / 10000) - cents(ai);
  const fixed = cents(hosting) + newCustomers * cents(cac);
  return { revenue: gross / 100, result: (contribution * customers - fixed) / 100,
    breakEven: contribution > 0 ? Math.ceil(fixed / contribution) : null };
}

export function basis(card, task) {
  return JSON.stringify(task ? [task.task,task.solution,task.evidenceIds,task.reportRevision] :
    [card.title,card.researchRevision,card.signalsUpdatedAt,card.idea?.oneLiner,card.idea?.selectedRoute?.kind]);
}
