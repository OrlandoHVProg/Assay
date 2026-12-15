import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { SignalStore } from '../src/signals/store.ts';
import { CLASSIFICATION_VERSION, classificationMaterial } from '../src/signals/cluster.ts';
import { manualItem } from '../src/signals/sources.ts';

const now = Date.UTC(2026, 11, 13);
const verdict = { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model', phase: 'classify' } as const;

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const open = () => new SignalStore(db, { now: () => now });
  const store = open();
  const niche = store.saveNiche({ id: 'horas', name: 'Horas extra', language: 'es', country: 'es' });
  const nicheId = niche.id;
  const make = (key: string) => store.upsertCluster({
    nicheId, semanticKey: key, title: 'Control de ' + key, problem: 'Hay que contar las horas a mano.',
  }).cluster.id;
  let index = 0;
  function testimony(id: string, label: string, tool = '') {
    const text = 'Siempre tengo que contar las horas y rehacer el parte semanal de ' + label;
    const raw = manualItem({ nicheId, text: text + ' · parte ' + ++index, url: 'https://example.test/horas/' + index }, now);
    const [item] = store.insertRawItems([raw]).inserted;
    const [signal] = store.insertSignals([{
      itemId: item.id, quote: text, kind: 'request', problem: 'Contar horas', who: '', currentTool: tool,
      workaround: '', intensity: 3, frequency: 'weekly', failureMode: '', verification: 'verbatim',
    }]);
    store.assignSignals(id, [signal.id]);
    return signal.id;
  }
  const automatic = () => store.classificationCandidates(nicheId, 'automatic').map(cluster => cluster.id);
  return { db, open, store, niche, make, testimony, automatic };
}

test('la migración conserva el histórico como referencia una sola vez, sin inventar modelo ni enviar dudas antiguas', t => {
  const { db, make, store, testimony, open, automatic, niche } = setup(t);
  const old = make('antiguo'), mine = make('manual'), none = make('nuevo');
  testimony(old, 'diciembre');
  store.setClusterNature(old, { ...verdict, reason: 'No queda claro si hay acceso.' });
  store.setClusterNature(mine, { ...verdict, source: 'owner' });
  const before = store.listClusters(niche.id);
  db.exec('DROP TABLE signal_classifications; ALTER TABLE signal_clusters DROP COLUMN classification_hash;');
  const first = open();
  const plan = first.classificationPlan();
  assert.deepEqual([plan.stale, plan.reasons.uncertain, plan.pending, plan.manual], [1, 1, 1, 1]);
  assert.deepEqual(automatic(), [none]);
  const detail = first.clusterDetail(old)!.classification!;
  assert.deepEqual([detail.model, detail.baseline, detail.evidenceIds.length, detail.version], [null, true, 1, CLASSIFICATION_VERSION]);
  const second = open();
  assert.deepEqual(second.classificationPlan(), plan);
  assert.deepEqual(second.listClusters(niche.id), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signal_classifications').get()!.n, 2);
});

test('la traza guarda exactamente las referencias de las citas y herramientas seleccionadas y conserva las decisiones previas', t => {
  const { db, make, store, testimony, niche, automatic } = setup(t);
  const id = make('guardias');
  const ids = Array.from({ length: 7 }, (_, i) => testimony(id, 'semana ' + i, 'Agenda ' + i));
  const signals = store.classificationSignals(id);
  const request = classificationMaterial(store.getCluster(id)!, signals);
  assert.deepEqual([request.payload.quotes.length, request.payload.namedTools.length], [4, 6]);
  assert.deepEqual(request.evidenceIds, ids.slice(1).reverse());
  store.setClusterNature(id, { ...verdict, niche, signals, model: 'modelo-prueba' });
  const trace = store.clusterDetail(id)!.classification!;
  assert.deepEqual(trace.evidenceIds, request.evidenceIds);
  assert.deepEqual([trace.phase, trace.model, trace.recordedAt], ['classify', 'modelo-prueba', now]);
  db.prepare("UPDATE signal_classifications SET version='antigua' WHERE cluster_id=?").run(id);
  assert.equal(store.classificationPlan().reasons.rules, 1);
  assert.deepEqual(automatic(), []);
  store.setClusterNature(id, { ...verdict, nature: 'missing_feature' });
  assert.equal(store.classificationPlan().stale, 0);
  const rows = db.prepare('SELECT version,verdict FROM signal_classifications WHERE cluster_id=? ORDER BY id').all(id);
  assert.deepEqual(rows.map(row => [row.version, JSON.parse(String(row.verdict)).nature]),
    [['antigua', 'unmet_need'], [CLASSIFICATION_VERSION, 'missing_feature']]);
});

test('dos intentos agotan la revisión automática de la misma evidencia y una corrección protege hasta que se restaura', t => {
  const { store, make, testimony, automatic } = setup(t);
  const id = make('jornadas');
  testimony(id, 'enero');
  store.setClusterNature(id, verdict);
  testimony(id, 'febrero');
  assert.deepEqual(automatic(), [id]);
  assert.deepEqual([1, 2, 3].map(() => store.recordNatureAttempts([id])), [1, 1, 0]);
  testimony(id, 'enero');
  assert.deepEqual(automatic(), []);
  assert.equal(store.classificationPlan().reasons.evidence, 1);
  testimony(id, 'marzo');
  assert.deepEqual(automatic(), [id]);
  store.setClusterNature(id, { ...verdict, nature: 'pricing', solver: 'owner_only', source: 'owner' });
  testimony(id, 'abril');
  assert.equal(store.setClusterNature(id, verdict).applied, false);
  assert.equal(store.classificationPlan().all, 0);
  assert.deepEqual(automatic(), []);
  store.restoreClusterNature(id);
  assert.equal(store.getCluster(id)!.nature, 'unmet_need');
  assert.deepEqual(automatic(), [id]);
  store.setClusterNature(id, verdict);
  assert.deepEqual(automatic(), []);
});

test('unir cambia la evidencia y separar restaura ambas referencias sin comprar otra revisión', t => {
  const { make, store, testimony, automatic } = setup(t);
  const a = make('viernes'), b = make('festivos');
  testimony(a, 'viernes');
  testimony(b, 'festivos');
  for (const id of [a, b]) store.setClusterNature(id, verdict);
  const before = store.classificationPlan();
  const { merge } = store.mergeClusters({ survivorId: a, absorbedIds: [b], title: 'Horas extra',
    problem: 'Sumar las horas del mes', solution: 'Generar el parte de horas' });
  assert.deepEqual(automatic(), [a]);
  assert.equal(store.classificationPlan().all, 1);
  store.undoMerge(merge.id);
  assert.deepEqual(automatic(), []);
  assert.deepEqual(store.classificationPlan(), before);
});

test('restaurar un veredicto automático anterior a la migración tiene en cuenta lo recibido mientras estaba corregido', t => {
  const { db, open, store, make, testimony } = setup(t);
  const id = make('almacen');
  testimony(id, 'marzo');
  store.setClusterNature(id, verdict);
  store.setClusterNature(id, { ...verdict, source: 'owner', nature: 'missing_feature' });
  db.exec('DROP TABLE signal_classifications; ALTER TABLE signal_clusters DROP COLUMN classification_hash;');
  const upgraded = open();
  testimony(id, 'abril');
  assert.equal(upgraded.classificationPlan().manual, 1);
  upgraded.restoreClusterNature(id);
  assert.equal(upgraded.classificationPlan().reasons.evidence, 1);
  assert.equal(upgraded.clusterDetail(id)!.classification!.baseline, true);
});

test('la separación de una unión antigua da una referencia al problema recuperado', t => {
  const { db, open, store, make, testimony } = setup(t);
  const a = make('guardias'), b = make('permisos');
  for (const id of [a, b]) {
    testimony(id, id);
    store.setClusterNature(id, verdict);
  }
  const { merge } = store.mergeClusters({ survivorId: a, absorbedIds: [b], title: 'Turnos',
    problem: 'Se pierde el registro semanal', solution: 'Guardar los cambios' });
  db.exec('DROP TABLE signal_classifications; ALTER TABLE signal_clusters DROP COLUMN classification_hash;');
  const upgraded = open();
  upgraded.undoMerge(merge.id);
  assert.equal(upgraded.clusterDetail(b)!.classification!.baseline, true);
  assert.equal(upgraded.clusterDetail(b)!.classification!.reason, 'current');
  testimony(b, 'permiso de lunes');
  assert.equal(upgraded.clusterDetail(b)!.classification!.reason, 'evidence');
});
