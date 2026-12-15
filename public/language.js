// The server also imports the math modules. It always keeps their stored values in Spanish.
const preference = 'assay:language';
function readLanguage() {
  if (typeof document === 'undefined') return 'es';
  const query = new URLSearchParams(location.search).get('lang');
  const valid = value => value === 'en' || value === 'es';
  if (valid(query)) {
    try { localStorage.setItem(preference, query); } catch { /* The URL works without storage. */ }
    return query;
  }
  try {
    const saved = localStorage.getItem(preference);
    if (valid(saved)) return saved;
  } catch { /* Fall back to the installation language. */ }
  return document.documentElement.lang === 'en' ? 'en' : 'es';
}

export const language = readLanguage();
export const appLocale = language === 'en' ? 'en-US' : 'es-ES';
const catalog = language === 'en' ? (await import('./english.js')).default : {};
export function trUI(key) {
  return typeof key === 'string' && Object.hasOwn(catalog, key) ? catalog[key] : key;
}

// Translate the initial, static document once, before mounting icons and application data.
// Render functions translate only their own copy. Never walk live user content.
export function initializeLanguage() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language;
  if (language === 'en') {
    document.title = trUI(document.title);
    document.querySelector('meta[name=description]').content =
      'Find real problems in reviews and forums, verify quotes, compare alternatives and test product ideas.';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const key = node.data.trim();
      if (key && Object.hasOwn(catalog, key)) node.data = node.data.replace(key, () => trUI(key));
    }
    for (const attr of ['aria-label','title','placeholder','alt','aria-description','aria-valuetext']) {
      for (const node of document.querySelectorAll('['+attr+']')) {
        node.setAttribute(attr, trUI(node.getAttribute(attr)));
      }
    }
  }
  const link = document.getElementById('change-language');
  const next = language === 'es' ? 'en' : 'es';
  link.lang = next;
  link.textContent = next === 'en' ? 'English' : 'Español';
  link.title = next === 'en' ? 'Switch to English' : 'Cambiar a español';
  link.addEventListener('click', () => {
    const editing = document.querySelectorAll('main textarea, main input[type=text], main input[type=url]');
    if ([...editing].some(field => field.value && field.value !== field.defaultValue) &&
        !confirm(language === 'en' ? 'Switch language and discard unsaved text?' : '¿Cambiar de idioma y descartar el texto sin guardar?')) return;
    const url = new URL(location.href);
    url.searchParams.set('lang', next);
    location.assign(url.href);
  });
}
