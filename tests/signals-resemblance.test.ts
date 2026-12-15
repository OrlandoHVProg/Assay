import test from 'node:test';
import assert from 'node:assert/strict';
import { Resemblance, pickByResemblance, pickForUnion, termsOf } from '../src/signals/resemblance.ts';

test('las palabras de un texto: sin tildes, sin las más comunes y recortadas para que se encuentren sus variantes', () => {
  assert.deepEqual([...termsOf('Facturación de autónomos con la app')], ['factur', 'autono']);
  assert.deepEqual([...termsOf('facturas de autonomo')], ['factur', 'autono']);
  // «calendario» and «calendar» meet; a plural loses its «s»; numbers and short words are out.
  assert.deepEqual([...termsOf('Sincronizar el calendario')], ['sincro', 'calend']);
  assert.deepEqual([...termsOf('sync with Google Calendar in 2024')], ['sync', 'google', 'calend']);
  assert.deepEqual([...termsOf('gastos fotos')], ['gasto', 'foto']);
  assert.deepEqual([...termsOf(42 as any)], []);
  assert.deepEqual([...termsOf('')], []);
});

test('el parecido: una palabra que está en todos los textos no acerca nada; una rara, mucho', () => {
  const corpus = ['Exportar el cuadrante de turnos a PDF', 'Cuadrante de turnos compartido con el equipo', 'Dividir gastos del piso', 'Turnos de guardia del hospital'];
  const model = new Resemblance(corpus);
  const pdf = model.vector('No puedo pasar el cuadrante a PDF');
  const scores = corpus.map(text => Resemblance.similarity(pdf, model.vector(text)));
  assert.equal(scores.indexOf(Math.max(...scores)), 0);
  assert.equal(scores[2], 0);
  assert.ok(Resemblance.similarity(model.vector('Dividir gastos del piso'), model.vector('Dividir gastos del piso')) > 0.999);
  // Words the set never uses weigh nothing: a text made only of them resembles nothing.
  assert.equal(Resemblance.similarity(model.vector('zzz qqq'), model.vector(corpus[0])), 0);
  const everywhere = new Resemblance(['problema uno', 'problema dos']);
  assert.equal(Resemblance.similarity(everywhere.vector('problema'), everywhere.vector('problema uno')), 0);
});

type Item = { id: string; text: string; pinned?: boolean };
const items = (texts: string[]): Item[] => texts.map((text, index) => ({ id: `p${index}`, text }));

test('para agrupar: primero los fijados, después lo más parecido a cada queja por turnos, y el resto en su orden', () => {
  const candidates: Item[] = [
    ...items(Array.from({ length: 20 }, (_, index) => `Tema suelto número ${index} sobre asunto${index}`)),
    { id: 'pdf', text: 'Exportar el cuadrante de turnos a PDF' },
    { id: 'piso', text: 'Dividir los gastos del piso entre compañeros' },
    { id: 'ficha', text: 'Algo que ya tiene ficha', pinned: true },
  ];
  const textOf = (item: Item) => item.text;
  const picked = pickByResemblance({ queries: ['No consigo pasar el cuadrante de turnos a PDF', 'Repartir los gastos del piso'], candidates, textOf, limit: 5, pinned: item => Boolean(item.pinned) });
  // The ficha first; then the closest of each complaint; then the rest in their order.
  assert.deepEqual(picked.map(item => item.id), ['ficha', 'pdf', 'piso', 'p0', 'p1']);
  // Room for everyone: the pinned ones first and the rest in their order, without computing anything.
  assert.deepEqual(pickByResemblance({ queries: [], candidates: candidates.slice(19), textOf, limit: 10, pinned: item => Boolean(item.pinned) }).map(item => item.id),
    ['ficha', 'p19', 'pdf', 'piso']);
  // More pinned than room: only pinned ones, in their order.
  const pinned = items(['a', 'b', 'c']).map(item => ({ ...item, pinned: true }));
  assert.deepEqual(pickByResemblance({ queries: ['a'], candidates: pinned, textOf, limit: 2, pinned: item => Boolean(item.pinned) }).map(item => item.id), ['p0', 'p1']);
  assert.deepEqual(pickByResemblance({ queries: ['a'], candidates, textOf, limit: 0 }), []);
  // Each complaint brings its own before any brings a second.
  const turns = pickByResemblance({ queries: ['cuadrante turnos PDF', 'gastos piso'], textOf, limit: 2, candidates: [
    { id: 'pdf-1', text: 'Cuadrante de turnos en PDF' }, { id: 'pdf-2', text: 'Imprimir el cuadrante de turnos en PDF' },
    { id: 'piso-1', text: 'Gastos del piso compartido' }, ...items(['uno x', 'dos y', 'tres z']),
  ] });
  assert.deepEqual(turns.map(item => item.id).sort(), ['pdf-1', 'piso-1']);
});

test('varias copias de una queja no quitan el único sitio al resto de trabajos', () => {
  const candidates = items(['Revisar el cuadrante de turnos', 'Revisar el cuadrante mensual', 'Pedir vacaciones', 'Otro asunto']);
  const picked = pickByResemblance({ queries: ['revisar cuadrante', '  REVISAR   CUADRANTE ', 'pedir vacaciones'],
    candidates, textOf: item => item.text, limit: 2 });
  assert.equal(picked[1].id, 'p2');
});

test('la última plaza en una unión permite contrastar una pareja completa', () => {
  const candidates = items(['Compartir guardias por teléfono', 'Exportar nóminas', 'Exportar nóminas', 'Compartir guardias en papel']);
  const picked = pickForUnion(candidates, item => item.text, 2, item => item.id === 'p0');
  assert.deepEqual(picked.map(item => item.id), ['p0', 'p3']);
});

test('para unir: primero los fuertes, después las parejas que más se parecen, y todo en el orden de entrada', () => {
  const textOf = (item: Item) => item.text;
  const candidates: Item[] = [
    { id: 'fuerte', text: 'Problema con dos orígenes' },
    ...items(Array.from({ length: 10 }, (_, index) => `Asunto suelto ${index} de tema${index}`)),
    { id: 'pdf-a', text: 'Exportar el cuadrante de turnos a PDF' },
    { id: 'pdf-b', text: 'Pasar el cuadrante de turnos a PDF para imprimirlo' },
  ];
  const picked = pickForUnion(candidates, textOf, 4, item => item.id === 'fuerte');
  // The strong one, the closest pair, and one more in the order they came; the order of entry is kept.
  assert.deepEqual(picked.map(item => item.id), ['fuerte', 'p0', 'pdf-a', 'pdf-b']);
  // With room for everyone, everyone travels as they came.
  assert.deepEqual(pickForUnion(candidates, textOf, 50).map(item => item.id), candidates.map(item => item.id));
  assert.deepEqual(pickForUnion(candidates, textOf, 0), []);
  // Without any word in common, the order of entry decides, as before.
  assert.deepEqual(pickForUnion(items(['uno', 'dos', 'tres']), textOf, 2).map(item => item.id), ['p0', 'p1']);
});

test('elegir entre cientos es rápido: 600 problemas para unir y 60 quejas contra 600 problemas', () => {
  const words = ['turnos', 'gastos', 'facturas', 'calendario', 'fotos', 'copias', 'recetas', 'viajes', 'tareas', 'notas', 'mapas', 'claves'];
  const many = Array.from({ length: 600 }, (_, index) => ({ id: `c${index}`, text: `${words[index % 12]} ${words[(index * 7) % 12]} detalle${index}` }));
  const started = performance.now();
  assert.equal(pickForUnion(many, item => item.text, 150).length, 150);
  assert.equal(pickByResemblance({ queries: many.slice(0, 60).map(item => item.text), candidates: many, textOf: item => item.text, limit: 80 }).length, 80);
  assert.ok(performance.now() - started < 2000);
});
