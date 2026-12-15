// Offline only. node scripts/blind-review.mjs muestra.json directorio-nuevo
// Distribute only lectura-A.json and lectura-B.json, to separate readers.
// After both return their sheets: node scripts/blind-review.mjs compare directorio-nuevo
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const str = value => typeof value === 'string' ? value.trim() : '';
const dimensions = ['literalidad', 'independencia', 'mismaTarea', 'pertinenciaAlternativa', 'justificaCierre'];
const choices = ['sí', 'no', 'duda', 'sin datos'];
function page(value) {
  try {
    const url = new URL(str(value));
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}

// The frozen December audit is grouped by action. Keep that information in the private key only.
function auditRows(input) {
  const strata = ['explorar', 'cubiertas', 'descartadasInforme', 'unidas', 'enEspera'];
  if (!input || !strata.some(key => Object.hasOwn(input, key))) return null;
  if (!Object.keys(input).every(key => strata.includes(key) && Array.isArray(input[key]))) {
    throw Error('Estrato de auditoría desconocido o incompleto.');
  }
  return Object.entries(input).flatMap(([group, entries]) => entries.map(row => ({ ...row, group })));
}

function collect(input) {
  const rows = Array.isArray(input) ? input : input?.cases ?? input?.casos ?? input?.rows ?? input?.muestra ?? input?.sample ?? auditRows(input);
  if (!Array.isArray(rows) || !rows.length) throw Error('Se esperaba una lista de expedientes con citas.');
  const dossiers = new Map(), citations = new Map();
  let appearances = 0;
  for (const [i, row] of rows.entries()) {
    const id = str(row?.clusterId ?? row?.opportunityId ?? row?.cardId ?? row?.id ?? row?.expediente).replace(/^signal-/, '');
    if (!id) throw Error('Falta el identificador de expediente en la fila ' + (i + 1));
    if (!dossiers.has(id)) dossiers.set(id, { id, acciones: [], quotes: new Map(), alternatives: new Map() });
    const dossier = dossiers.get(id);
    const action = str(row.action ?? row.accion ?? row.group ?? row.grupo ?? row.stratum ?? row.estrato);
    dossier.acciones.push({ fila: i + 1, accion: action, veredicto: str(row.verdict ?? row.veredicto ?? row.research?.recommendation ?? row.recommendation) });
    const quotes = row.signalEvidence ?? row.quotes ?? row.citas ?? row.signals ?? row.evidence;
    if (!Array.isArray(quotes) || !quotes.length) throw Error('Faltan citas en la fila ' + (i + 1));
    for (const quote of quotes) {
      const texto = str(quote?.quote ?? quote?.text ?? quote?.texto ?? quote?.cita);
      if (!texto) throw Error('Falta una cita literal en la fila ' + (i + 1));
      const url = page(quote.url ?? quote.sourceUrl);
      const key = str(quote.signalId ?? quote.id) || digest([url, texto]);
      if (citations.has(key) && citations.get(key) !== texto) throw Error('Una cita tiene textos incompatibles en la fila ' + (i + 1));
      citations.set(key, texto);
      appearances++;
      const previous = dossier.quotes.get(key);
      dossier.quotes.set(key, { texto, url: url || previous?.url || '', origen: str(quote.originKey) || previous?.origen || '' });
    }
    const research = row.research ?? row.informe ?? row;
    const passage = research.decisiveEvidence;
    const alternatives = research.alternatives ?? research.alternativas ?? row.sourceFits ?? [];
    for (const alt of [...alternatives, row.alternative, row.alternativa, passage?.alternative]) {
      const nombre = str(alt?.name ?? alt?.nombre ?? alt);
      if (!nombre) continue;
      const linked = nombre === passage?.alternative;
      const url = page(alt?.url ?? (linked ? passage.url : ''));
      const cita = linked && url && url === page(passage.url) ? str(passage.quote) : '';
      dossier.alternatives.set(digest([nombre, url, cita]), { nombre, url, cita });
    }
  }
  return { dossiers, totals: { acciones: rows.length, expedientes: dossiers.size, citas: citations.size, apariciones: appearances } };
}

function sheet(dossiers, clave, label) {
  const casos = [];
  for (const dossier of dossiers.values()) {
    const codigo = randomUUID();
    const origins = new Map();
    const citas = [...dossier.quotes.values()].map(({ texto, url, origen }) => {
      if (origen && !origins.has(origen)) origins.set(origen, origins.size + 1);
      return { texto, url, origen: origins.get(origen) ?? null };
    });
    const material = { citas, alternativas: [...dossier.alternatives.values()] };
    clave[codigo] = { lector: label, expediente: dossier.id, huella: digest(material) };
    casos.push({ codigo, material, respuestas: Object.fromEntries(dimensions.map(key => [key, ''])), nota: '' });
  }
  return { instrucciones: 'Valora cada criterio por separado. Sin datos indica que falta material para comprobarlo. No deduzcas independencia solo del número de enlaces.',
    opciones: choices, casos: casos.sort((a, b) => a.codigo.localeCompare(b.codigo)) };
}

export function generate(input, directory) {
  const { dossiers, totals } = collect(input);
  const clave = {};
  const a = sheet(dossiers, clave, 'A'), b = sheet(dossiers, clave, 'B');
  const expedientes = [...dossiers.values()].map(({ id, acciones }) => ({ id, acciones }));
  mkdirSync(directory, { mode: 0o700 });
  const save = (name, data) => writeFileSync(join(directory, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  save('clave-privada', { totals, clave, expedientes });
  save('lectura-A', a);
  save('lectura-B', b);
  return totals;
}

export function compare(directory) {
  const { totals, clave, expedientes } = read(join(directory, 'clave-privada.json'));
  function answers(label) {
    const byId = new Map();
    for (const { codigo, material, respuestas, nota } of read(join(directory, 'lectura-' + label + '.json')).casos) {
      const entry = clave[codigo];
      if (entry?.lector !== label || entry.huella !== digest(material) || byId.has(entry.expediente)) throw Error('Lectura alterada o repetida en ' + label);
      if (!dimensions.every(key => choices.includes(respuestas?.[key]))) throw Error('Lectura incompleta en ' + label + ' para ' + codigo);
      byId.set(entry.expediente, { respuestas, nota: str(nota) });
    }
    if (byId.size !== totals.expedientes) throw Error('Faltan expedientes en ' + label);
    return byId;
  }
  const a = answers('A'), b = answers('B');
  const casos = expedientes.map(({ id, acciones }) => {
    const A = a.get(id), B = b.get(id);
    const desacuerdos = dimensions.filter(key => A.respuestas[key] !== B.respuestas[key]);
    const cierre = acciones.some(action => /cierre|cerrad|cobertura|cubiert|coverage|resolved|dismiss|descart/i.test(action.accion + ' ' + action.veredicto));
    const revisarCierre = cierre && dimensions.some(key => A.respuestas[key] !== 'sí' || B.respuestas[key] !== 'sí');
    return { id, acciones, A, B, desacuerdos, revisarCierre };
  });
  return { ...totals, conDesacuerdo: casos.filter(item => item.desacuerdos.length).length,
    cierresPorRevisar: casos.filter(item => item.revisarCierre).map(item => item.id), casos };
}

if (import.meta.main) {
  try {
    const [file, directory] = process.argv.slice(2);
    if (!file || !directory) throw Error('Uso: node scripts/blind-review.mjs muestra.json|compare directorio');
    console.log(JSON.stringify(file === 'compare' ? compare(directory) : generate(read(file), directory), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
