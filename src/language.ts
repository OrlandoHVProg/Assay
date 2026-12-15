import { AsyncLocalStorage } from 'node:async_hooks';

export type Language = 'es' | 'en';

// A manual job can outlive its HTTP request. Keep its language across awaits without
// sharing it with scheduled runs or a different browser using the same instance.
export function outputLanguage(fallback: Language) {
  const local = new AsyncLocalStorage<Language>();
  return {
    run<T>(header: unknown, handler: () => T) {
      return local.run(header === 'en' || header === 'es' ? header : fallback, handler);
    },
    current() { return local.getStore() ?? fallback; },
  };
}

export function systemForLanguage(system: string, lang: Language) {
  if (lang === 'es') return system;
  const instruction = system.replaceAll(/\ben español\b/gi, 'en inglés')
    .replaceAll('«Acceso por comprobar»', '«Access not verified»')
    .replaceAll('"desconocido" si no consta', '"unknown" si no consta');
  return instruction + '\nWrite user-facing prose and interface labels in English. Keep original quotes verbatim. '
    + 'Preserve URLs, IDs, JSON keys, exact enums and required literal values. Use the specified search language for queries.';
}
