// The fake extractor, like the real one, must end its literal on a word boundary.
export function quotePrefix(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const prefix = clean.slice(0, limit);
  return (/\s/.test(clean[limit]) ? prefix : prefix.replace(/\S+$/, '')).trim();
}
