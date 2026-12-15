// Resemblance between short texts, on this machine and without the model. Grouping shows the model 80 known
// problems per call and uniting 150; in a niche with hundreds, which ones travel decides whether a repeated
// complaint can find its match at all. They used to be the most recent (grouping) and the ones with more origins,
// the oldest on a tie (uniting): on 2026-11-21, 97 % of the 764 problems of the three discovery niches had a single
// origin. Now the slots go to the problems that share the most words with what is being placed.
//
// Words, not meaning: two complaints that say the same thing with different words are not brought together here,
// but the model still sees them if there is room. Nothing is decided by this file; it only orders what travels.

const STOPWORDS = new Set([
  // Spanish, without accents.
  'de', 'la', 'que', 'el', 'en', 'los', 'se', 'del', 'las', 'un', 'por', 'con', 'no', 'una', 'su', 'para', 'es', 'al', 'lo', 'como',
  'mas', 'pero', 'sus', 'le', 'ya', 'este', 'si', 'porque', 'esta', 'entre', 'cuando', 'muy', 'sin', 'sobre', 'tambien', 'me', 'hasta',
  'hay', 'donde', 'quien', 'desde', 'todo', 'nos', 'durante', 'todos', 'uno', 'les', 'ni', 'contra', 'otros', 'ese', 'eso', 'ante',
  'ellos', 'esto', 'mi', 'antes', 'algunos', 'unos', 'yo', 'otro', 'otras', 'otra', 'tanto', 'esa', 'estos', 'mucho', 'nada', 'muchos',
  'cual', 'poco', 'ella', 'estar', 'estas', 'algunas', 'algo', 'mis', 'tu', 'te', 'tus', 'cada', 'puede', 'pueden', 'poder', 'hacer',
  'tiene', 'tienen', 'tener', 'sea', 'ser', 'son', 'estan', 'forma', 'manera', 'quiere', 'quieren', 'necesita', 'necesitan', 'busca',
  'buscan', 'alguna', 'algun', 'ninguna', 'ningun', 'existe', 'app', 'apps', 'aplicacion', 'aplicaciones', 'herramienta', 'herramientas',
  'usuario', 'usuarios', 'persona', 'personas', 'programa', 'sistema', 'facil', 'facilmente',
  // English.
  'the', 'and', 'for', 'with', 'without', 'are', 'this', 'that', 'from', 'can', 'not', 'you', 'your', 'they', 'their', 'there', 'what',
  'which', 'who', 'how', 'when', 'want', 'need', 'looking', 'tool', 'tools', 'software', 'any', 'some', 'does', 'have', 'has', 'all',
  'but', 'just', 'like', 'would', 'could', 'should', 'into', 'than', 'then', 'them', 'its', 'our', 'out', 'way', 'use', 'using',
]);

/**
 * The words of a text that say something: lower case, without accents, without the commonest words, and cut to
 * their first six letters so that «facturas» and «facturación», or «calendario» and «calendar», meet.
 */
export function termsOf(text: unknown): Set<string> {
  const terms = new Set<string>();
  if (typeof text !== 'string' || !text) return terms;
  const plain = text.slice(0, 4000).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const word of plain.split(/[^a-z0-9]+/)) {
    if (word.length < 3 || STOPWORDS.has(word) || /^\d+$/.test(word)) continue;
    terms.add(word.length > 6 ? word.slice(0, 6) : word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);
  }
  return terms;
}

type Vector = { weights: Map<string, number>; norm: number };

/**
 * Weights from a set of texts: a word that appears in every one of them weighs nothing, a rare one weighs more.
 * Words the set never uses weigh nothing either: they cannot bring two of its texts together.
 */
export class Resemblance {
  #weight = new Map<string, number>();

  constructor(corpus: readonly string[]) {
    const counts = new Map<string, number>();
    for (const text of corpus) for (const term of termsOf(text)) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) {
      const weight = Math.log(corpus.length / count);
      if (weight > 0) this.#weight.set(term, weight);
    }
  }

  vector(text: string): Vector {
    const weights = new Map<string, number>();
    let sum = 0;
    for (const term of termsOf(text)) {
      const weight = this.#weight.get(term);
      if (weight === undefined) continue;
      weights.set(term, weight);
      sum += weight * weight;
    }
    return { weights, norm: Math.sqrt(sum) };
  }

  /** From 0 (no word in common) to 1 (the same words). */
  static similarity(a: Vector, b: Vector): number {
    if (!a.norm || !b.norm) return 0;
    const [small, large] = a.weights.size <= b.weights.size ? [a, b] : [b, a];
    let dot = 0;
    for (const [term, weight] of small.weights) {
      const other = large.weights.get(term);
      if (other !== undefined) dot += weight * other;
    }
    return dot / (a.norm * b.norm);
  }
}

/**
 * Up to `limit` of `candidates` for the texts in `queries`: first the pinned ones; then, in turns,
 * the closest remaining candidate of each query, so that every query brings its own; then the rest, in their order.
 */
export function pickByResemblance<T>(options: {
  queries: readonly string[]; candidates: readonly T[]; textOf: (candidate: T) => string; limit: number; pinned?: (candidate: T) => boolean;
}): T[] {
  const { queries, candidates, textOf, limit } = options;
  if (limit < 1) return [];
  const pinned = options.pinned ? candidates.filter(options.pinned) : [];
  // When the fichas alone overflow the window, an old, previously dismissed
  // match still needs to compete. Preserve the input order for ties.
  if (pinned.length > limit) return pickByResemblance({ queries, candidates: pinned, textOf, limit });
  const chosen = new Set(pinned);
  const rest = candidates.filter(candidate => !chosen.has(candidate));
  if (chosen.size >= limit || rest.length <= limit - chosen.size) return [...chosen, ...rest].slice(0, limit);
  const model = new Resemblance(candidates.map(textOf));
  const vectors = rest.map(candidate => model.vector(textOf(candidate)));
  // Copies of the same complaint should not get extra turns at the expense
  // of the other queries.
  const rankings = [...new Set(queries.map(query => query.trim().toLowerCase().replace(/\s+/g, ' ')))].map(query => {
    const vector = model.vector(query);
    return rest.map((candidate, index) => ({ candidate, index, score: Resemblance.similarity(vector, vectors[index]) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(entry => entry.candidate);
  });
  const next = rankings.map(() => 0);
  for (let added = true; added && chosen.size < limit;) {
    added = false;
    for (let query = 0; query < rankings.length && chosen.size < limit; query++) {
      const ranking = rankings[query];
      while (next[query] < ranking.length && chosen.has(ranking[next[query]])) next[query]++;
      if (next[query] < ranking.length) { chosen.add(ranking[next[query]++]); added = true; }
    }
  }
  for (const candidate of rest) if (chosen.size < limit) chosen.add(candidate);
  return [...chosen];
}

/**
 * Up to `limit` of `candidates` to compare among themselves: first the `strong` ones, in their order; then the
 * pairs that share the most words, both members; then the rest, in their order. The result keeps the order of
 * `candidates`. With room for everyone, everyone travels.
 */
export function pickForUnion<T>(candidates: readonly T[], textOf: (candidate: T) => string, limit: number,
  strong: (candidate: T) => boolean = () => false): T[] {
  if (candidates.length <= limit) return [...candidates];
  if (limit < 1) return [];
  const chosen = new Set<number>();
  candidates.forEach((candidate, index) => { if (chosen.size < limit && strong(candidate)) chosen.add(index); });
  if (chosen.size === limit) return [...chosen].map(index => candidates[index]);
  const model = new Resemblance(candidates.map(textOf));
  const vectors = candidates.map(candidate => model.vector(textOf(candidate)));
  const pairs: { a: number; b: number; score: number }[] = [];
  for (let a = 0; a < vectors.length; a++) {
    if (!vectors[a].norm) continue;
    for (let b = a + 1; b < vectors.length; b++) {
      const score = Resemblance.similarity(vectors[a], vectors[b]);
      if (score > 0) pairs.push({ a, b, score });
    }
  }
  pairs.sort((x, y) => y.score - x.score || x.a - y.a || x.b - y.b);
  for (const { a, b } of pairs) {
    if (chosen.size >= limit) break;
    // With one place left, prefer a partner for somebody already travelling.
    if (chosen.size + 1 === limit && !chosen.has(a) && !chosen.has(b)) continue;
    chosen.add(a);
    if (chosen.size < limit) chosen.add(b);
  }
  for (let index = 0; index < candidates.length && chosen.size < limit; index++) chosen.add(index);
  return [...chosen].sort((x, y) => x - y).map(index => candidates[index]);
}
