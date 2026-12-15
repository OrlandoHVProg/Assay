import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderContrast } from '../public/contrast.js';
import { renderResearchReport } from '../public/signals-view.js';

const url = 'https://example.test/plan';
const title = 'Menú con la despensa';
const criterion = 'Descontar ingredientes eliminados';
const report = {
  assessment: 'provisional', summary: 'La lista puede quedar desactualizada.',
  nextTest: 'Borrar un ingrediente y repetir la receta.',
  counterEvidence: ['Una receta ya descuenta los ingredientes.', 'Otra permite editar la lista.'],
  sources: [{ url, title: 'Reseña de la cocina' }],
  searchResults: [{ url: url + '/b', title: 'El mismo resultado de búsqueda' }, { url: url + '/c', title: 'Otra pista' }],
  alternatives: [
    { name: 'Cocina A', fit: 'Usa recetas.', limitations: 'Lista manual.', complaints: ['No actualiza la lista.'], url, sourceVerified: true },
    { name: 'Cocina B', fit: 'Escanea recibos.', url: url + '/b' },
  ],
  decisiveEvidence: { criterion },
};
const card = { id: 'menu', title, provenance: { realSignal: true }, research: report };

test('comparar permite registrar la prueba de cada alternativa sin presentar una pista como cita', () => {
  const panel = renderContrast(card);
  assert.match(panel, /2 alternativas/);
  assert.match(panel, /Cocina A.*Con cita.*Usa recetas.*Lista manual.*No actualiza la lista.*data-contrast-tool="Cocina A"/s);
  assert.match(panel, /Cocina B.*Sin verificar.*Escanea recibos.*data-contrast-tool="Cocina B"/s);
  assert.match(panel, /Pistas sin cita aceptada.*Otra pista/s);
  assert.doesNotMatch(panel, /El mismo resultado de búsqueda/);
  assert.equal((panel.match(/data-contrast-tool=/g) ?? []).length, 2);
  assert.equal((renderContrast(card, { locked: true }).match(/data-contrast-tool=[^>]+disabled/g) ?? []).length, 2);
  assert.doesNotMatch(renderContrast({ ...card, status: 'dismissed' }), /data-contrast-tool=/);
});

test('la prueba muestra el criterio solo cuando la investigación es vigente y tiene respaldo', () => {
  const supported = { ...card, research: { ...report, assessment: 'supported' } };
  assert.match(renderContrast(card), /data-task="Menú con la despensa"/);
  assert.match(renderContrast(supported), /data-task="Descontar ingredientes eliminados"/);
  const previous = renderContrast({ ...supported, reviewRequired: true });
  assert.match(previous, /data-task="Menú con la despensa"/);
  assert.match(previous, /Alternativas y pistas del informe anterior/);
  const hostile = renderContrast({ ...card, title: '<title>', research: {
    alternatives: [{ name: '"<script>', url: 'javascript:1', complaints: ['<img>'], limitations: '<item>' }],
  } });
  assert.match(hostile, /data-task="&lt;title&gt;"/);
  assert.match(hostile, /data-contrast-tool="&quot;&lt;script&gt;"/);
  assert.doesNotMatch(hostile, /<script>|<img>|<item>|javascript:/);
});

test('la comparación evita repeticiones sin recortar informes anteriores, fuentes ni objeciones adicionales', () => {
  const live = renderResearchReport(report, 'Investigación', { real: true, leadingProof: true, comparisonShown: true });
  assert.doesNotMatch(live, /Cocina A|Cocina B|desactualizada|Borrar un ingrediente|Una receta ya descuenta/);
  assert.match(live, /Otra permite editar la lista/);
  assert.match(live, /Reseña de la cocina/);
  const previous = renderResearchReport(report, 'Informe anterior', { real: true });
  for (const text of ['Cocina A', 'Cocina B', report.summary, report.nextTest, ...report.counterEvidence]) {
    assert.ok(previous.includes(text), text);
  }
  const unnamed = renderResearchReport({ ...report, alternatives: [{ fit: 'Sin nombre' }] }, 'Prueba', { comparisonShown: true });
  assert.match(unnamed, /Sin nombre/);
});
