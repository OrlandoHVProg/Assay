import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { icon } from '../public/icons.js';

const PUBLIC = new URL('../public/', import.meta.url);
// What the interface draws: every page script and the page itself. icons.js defines the set, it does not use it.
const SOURCES = readdirSync(PUBLIC)
  .filter(name => /\.(js|html)$/.test(name) && name !== 'icons.js')
  .map(name => ({ name, source: readFileSync(new URL(name, PUBLIC), 'utf8') }));

const EMPTY = /^<svg[^>]*><\/svg>$/;
const drawn = (name: string) => !EMPTY.test(icon(name));
const literals = (code: string) => [...code.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)].map(match => match[1] ?? match[2]).filter(Boolean);
/** The first argument of a call: icon(name, extra) takes its name from it, never from the class that may follow. */
function firstArgument(args: string): string {
  let depth = 0, quote = '';
  for (let index = 0; index < args.length; index++) {
    const char = args[index];
    if (quote) { if (char === quote && args[index - 1] !== '\\') quote = ''; }
    else if (char === "'" || char === '"' || char === '`') quote = char;
    else if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) depth--;
    else if (char === ',' && depth === 0) return args.slice(0, index);
  }
  return args;
}

/** The argument text of every call to `name(...)`, with nested parentheses kept whole. */
function callArguments(source: string, name: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(new RegExp(`(?<![\\w.$])${name}\\(`, 'g'))) {
    const start = match.index + match[0].length;
    let depth = 1, end = start;
    while (end < source.length && depth > 0) {
      if (source[end] === '(') depth++;
      else if (source[end] === ')') depth--;
      end++;
    }
    found.push(source.slice(start, end - 1));
  }
  return found;
}

/**
 * Every icon name the interface asks for, with where it asks for it. Besides `icon('…')` and `data-icon`, the names
 * that reach icon() through a variable: maps named *_ICONS, `icon:'…'` in the neighbourhood's activity states, the
 * symbol of a paid stage (last argument of paid, in app.js) and the key of a camera control (second argument of
 * control, in neighborhood3d.js; app.js has another control() that talks to the server).
 */
function iconNames(files: { name: string; source: string }[]): Map<string, string> {
  const names = new Map<string, string>();
  const add = (name: string, where: string) => { if (!names.has(name)) names.set(name, where); };
  for (const { name: file, source } of files) {
    for (const args of callArguments(source, 'icon')) for (const name of literals(firstArgument(args))) add(name, `${file}: icon(${args})`);
    for (const match of source.matchAll(/data-icon="([^"]*)"/g)) add(match[1], `${file}: data-icon`);
    for (const match of source.matchAll(/\bicon:'([^']*)'/g)) add(match[1], `${file}: icon:'${match[1]}'`);
    for (const map of source.matchAll(/\b[A-Z_]*ICONS\s*=\s*\{([^}]*)\}/g)) for (const value of map[1].matchAll(/:\s*'([^']*)'/g)) add(value[1], `${file}: ${map[0].split('=')[0].trim()}`);
    if (file === 'app.js') for (const args of callArguments(source, 'paid')) { const name = literals(args).at(-1); if (name) add(name, `${file}: paid(${args})`); }
    if (file === 'neighborhood3d.js') for (const args of callArguments(source, 'control')) { const name = literals(args)[1]; if (name) add(name, `${file}: control(${args.slice(0, 40)}…)`); }
  }
  return names;
}

test('un nombre de icono que no existe no dibuja nada: ni destello ni ningún otro icono de respaldo', () => {
  assert.match(icon('no-existe'), EMPTY);
  assert.match(icon('constructor'), EMPTY);
  assert.match(icon('__proto__'), EMPTY);
  assert.ok(drawn('chevron') && drawn('thinking'), 'los iconos que existen sí dibujan');
  // El destello de cuatro puntas (el de la IA) salió del juego y no vuelve.
  assert.match(icon('spark'), EMPTY);
});

test('todo nombre de icono que usa la interfaz existe en icons.js', () => {
  const names = iconNames(SOURCES);
  assert.ok(SOURCES.some(file => file.name === 'index.html') && SOURCES.length > 5, 'se esperaba recorrer index.html y los módulos de public/');
  // The scan must find each kind of use, or an empty result would pass for a clean one.
  for (const expected of ['signal', 'close', 'chevron', 'external', 'need', 'ban', 'bulb', 'flask', 'thinking', 'food', 'minus', 'reset', 'arrow-left'])
    assert.ok(names.has(expected), `el barrido no encontró «${expected}»`);
  const missing = [...names].filter(([name]) => !drawn(name)).map(([name, where]) => `«${name}» en ${where}`);
  assert.deepEqual(missing, []);
});

test('el barrido de nombres de icono atrapa una errata en cada forma de uso', () => {
  const planted = iconNames([
    { name: 'signals-view.js', source: [
      "${icon(busy?'refresh':'chevrom','spin')}",
      '<span data-icon="sinal"></span>',
      "reflect:{icon:'spark',label:'Reflexionando'}",
      "const STAGE_ICONS={idea:'bulbo'};",
    ].join('\n') },
    { name: 'app.js', source: "paid('lab','Ensayar','Ensayando…','frasco'); control({action:'speed',speed:2});" },
    { name: 'neighborhood3d.js', source: "control('Alejar','menos',()=>{zoom=Math.max(1,zoom/1.3);});" },
  ]);
  // The class after a name and the body of app.js's control() are not icon names.
  assert.deepEqual([...planted.keys()].filter(name => !drawn(name)).sort(), ['bulbo', 'chevrom', 'frasco', 'menos', 'sinal', 'spark']);
});

test('todos los iconos del juego llevan el mismo trazo: ningún dibujo lo cambia por su cuenta', () => {
  const set = readFileSync(new URL('icons.js', PUBLIC), 'utf8');
  const drawings = set.slice(set.indexOf('const paths'), set.indexOf('export function icon'));
  assert.ok(drawings.includes('chevron:'), 'se esperaba leer los dibujos de icons.js');
  assert.doesNotMatch(drawings, /stroke-width/);
  assert.match(icon('pause'), /^<svg[^>]* stroke-width="1.6"[^>]*><path d="M8 5v14M16 5v14"\/><\/svg>$/);
});
