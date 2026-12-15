import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/propuestas/demo.js', import.meta.url), 'utf8');
type Case = {
  id: string;
  stage: string;
  assessment: string;
  idea: string;
  lab: string;
  prototype: boolean;
  neighborhood: string;
  interviewDecision: string;
  interviewNote: string;
  history: { label: string; note: string }[];
};
type Action = { id: string; label: string; primary: boolean };
type Session = {
  get(): Case[];
  act(id: string, action: string, note?: string): { ok: boolean; item: Case };
};
type Demo = {
  open(view: string): Session;
  actions(item: Case): Action[];
  previewHref(item: Case, view: string): string;
};

function load(storage = new Map<string, string>()) {
  const context = {
    AssayDemo: null as Demo | null,
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
    location: { protocol: 'https:' }, URLSearchParams, structuredClone,
  };
  runInNewContext(source, context);
  assert.ok(context.AssayDemo);
  return context.AssayDemo;
}

function read(session: Session, id: string) {
  const item = session.get().find(entry => entry.id === id);
  assert.ok(item);
  return item;
}

test('la evidencia provisional conserva una vía de investigación sin habilitar la idea', () => {
  const demo = load();
  const session = demo.open('mesa');
  const current = read(session, 'foros');
  assert.equal(current.assessment, 'provisional');
  assert.equal(demo.actions(current).find(action => action.primary)?.id, 'investigate');
  assert.equal(session.act(current.id, 'shape').ok, false);
  assert.equal(session.act(current.id, 'prepare', 'Hablar con lectores').ok, false);
  assert.equal(session.act(current.id, 'investigate').item.assessment, 'supported');
  assert.equal(session.act(current.id, 'shape').ok, true);
  assert.equal(session.act('bici', 'investigate').ok, false);
  assert.equal(session.act('paquetes', 'investigate').item.stage, 'paused');
});

test('entrevistas, ensayo y prototipo son accesibles por separado y sobreviven a la recarga', () => {
  const storage = new Map<string, string>();
  const demo = load(storage);
  const session = demo.open('tablero');

  assert.equal(session.act('taxi', 'investigate').item.stage, 'research');
  assert.equal(session.act('taxi', 'decline', 'Faltan pasajeros frecuentes').item.interviewDecision, 'declined');
  assert.equal(session.act('taxi', 'prepare').ok, false);
  assert.equal(session.act('taxi', 'prepare', 'Comparar el recibo').item.stage, 'ready');
  assert.equal(session.act('taxi', 'shape').item.stage, 'ready');
  const prototype = session.act('taxi', 'prototype').item;
  assert.equal(prototype.lab, '');
  assert.equal(prototype.prototype, true);
  assert.equal(demo.previewHref(prototype, 'tablero'), './prototipo.html?ficha=taxi&desde=tablero');
  assert.ok(session.act('taxi', 'lab').item.lab);
  assert.ok(session.act('taxi', 'neighborhood').item.neighborhood);
  const restored = load(storage).open('tablero');
  assert.equal(read(restored, 'taxi').interviewNote, 'Comparar el recibo');
  assert.equal(read(restored, 'taxi').prototype, true);
  assert.equal(read(load(storage).open('mesa'), 'taxi').stage, 'inbox');

  const researched = restored.act('taxi', 'investigate').item;
  assert.equal(researched.stage, 'research');
  assert.equal(researched.prototype, false);
  assert.equal(researched.interviewDecision, '');
  for (const label of ['Informe anterior', 'Idea anterior', 'Ensayo anterior', 'Prototipo anterior', 'Decisión anterior sobre entrevistas']) {
    assert.ok(researched.history.some(entry => entry.label === label), label);
  }
});

test('las fichas ya guardadas conservan su avance cuando aparecen las opciones nuevas', () => {
  const storage = new Map<string, string>();
  const cases = load().open('mesa').get();
  const old = cases.map(({ assessment, interviewDecision, interviewNote, prototype, lab, neighborhood, ...fixture }) => fixture);
  const saved = old.find(item => item.id === 'taxi')!;
  saved.stage = 'ready';
  saved.idea = 'Comparar la tarifa';
  Object.assign(saved, { verdict: 'Merece explorar', note: 'Preguntar por la tarifa nocturna' });
  storage.set('assay-propuesta-v1-mesa', JSON.stringify(old));

  const demo = load(storage);
  const restored = read(demo.open('mesa'), 'taxi');
  assert.equal(restored.idea, 'Comparar la tarifa');
  assert.equal(restored.interviewDecision, 'ready');
  assert.equal(restored.interviewNote, 'Preguntar por la tarifa nocturna');
  assert.ok(demo.actions(restored).some(action => action.id === 'lab'));
  assert.ok(demo.actions(restored).some(action => action.id === 'prototype'));
});
