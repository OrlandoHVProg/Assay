// node scripts/cohort-report.mjs copia.sqlite 2026-12-12T00:00:00+01:00
// All operation amounts and allocation details are integer micro-USD.
// Uses admission dates through the snapshot, including work with no resulting card.
import { DatabaseSync } from 'node:sqlite';
import { cohortReport } from '../src/cohort.ts';

const [path, since] = process.argv.slice(2);
try {
  if (!path || !since) throw Error('Uso: node scripts/cohort-report.mjs copia.sqlite AAAA-MM-DD');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('BEGIN');
    const report = cohortReport(db, since);
    db.exec('COMMIT');
    console.log(JSON.stringify(report, null, 2));
  } finally { db.close(); }
} catch (error) { console.error(error.message); process.exitCode = 1; }
