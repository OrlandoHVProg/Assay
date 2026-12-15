import { createHash } from 'node:crypto';
import { normalizedStatement } from '../../public/validation.js';

// Only long, verbatim statements qualify. Preserve accent, punctuation,
// digits and negation. A fingerprint is evidence of copying, not identity.
export function statementKey(text: unknown): string | null {
  const normalized = normalizedStatement(text);
  return normalized && createHash('sha256').update(normalized).digest('hex');
}
