import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { cohortReport } from '../src/cohort.ts';

const since = '2026-12-12T00:00:00+01:00';
const now = Date.parse(since) + 3600000;
const url = 'https://test.example/paso';
function opportunity(id:string, stale = false) {
  return { id, title:'Generar menús semanales', problem:'Generar menús con la despensa', nicheId:'cocina',
    status:'researched',provenance:{realSignal:true},solver:'third_party', researchRevision:'research-'+id,
    signalEvidence:['1','2','3'].map(id=>({id,quote:'Necesito menús semanales.',verification:'verbatim',url:url+id,originKey:'persona-'+id})),
    research:{assessment:'supported',recommendation:'explore',sources:[{url}],decisiveEvidence:{kind:'gap',url,
      quote:'No se puede generar un menú semanal con la despensa.',criterion:'Generar un menú semanal con la despensa'}},
    interviewReview:{ready:true,reviewedAt:now,stale,researchRevision:'research-'+id,evidenceIds:['1','2','3'],note:'privado'} };
}

function fixture(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE world_snapshot(id INTEGER PRIMARY KEY, snapshot TEXT);
    CREATE TABLE assay_operations(id TEXT PRIMARY KEY, kind TEXT, subject_id TEXT, started_at INTEGER, run_id TEXT);
    CREATE TABLE signal_runs(id TEXT PRIMARY KEY, summary TEXT);
    CREATE TABLE budget_requests(id TEXT PRIMARY KEY, created_at TEXT, operation_id TEXT, operation_group TEXT,
      operation_phase TEXT, status TEXT, actual_micro INTEGER, max_micro INTEGER, usage_json TEXT);
  `);
  db.prepare('INSERT INTO world_snapshot VALUES(1,?)').run(JSON.stringify({
    opportunities:[opportunity('a'), opportunity('b',true), {id:'simulada',provenance:{realSignal:false}}] }));
  const summary = {itemsAnalyzed:4,itemsAnalyzedByNiche:{cocina:3,viajes:1},createdOpportunityIds:['b','a'],updatedOpportunityIds:['a']};
  db.prepare('INSERT INTO signal_runs VALUES(?,?)').run('run',JSON.stringify(summary));
  const operation = db.prepare('INSERT INTO assay_operations VALUES(?,?,?,?,?)');
  operation.run('search','search',null,now,'run');
  operation.run('research-a','research','a',now,null);
  operation.run('research-b','research','b',now,null);
  operation.run('synthetic','research','simulada',now,null);
  const statement = db.prepare('INSERT INTO budget_requests VALUES(?,?,?,?,?,?,?,?,?)');
  function add(id:string, op:string|null, phase:string|null, amount:number, status='settled', time=now) {
    statement.run(id,new Date(time).toISOString(),op,'search',phase,status,status==='settled'?amount:null,amount,
      status==='released'?JSON.stringify({observerRelease:{reconciliationStatus:'unconfirmed'}}):null);
  }
  add('old','research-a','manual',500_000,'settled',now-3600001);
  add('capture1','search','capture',4);
  add('capture2','search','capture',3);
  add('research','research-a','auto_research',999_997);
  add('synthetic','synthetic','manual',1000);
  add('life',null,'simulation',2000);
  return { db, add, summary };
}

test('reparte cada microdólar una vez por nicho y por expediente, con residuo estable y gasto sin ficha', t=>{
  const {db,add}=fixture();
  t.after(()=>db.close());
  add('reserve','research-b','manual',432,'reserved');
  add('released','research-b','manual',178,'released');
  const report=cohortReport(db,since);
  assert.deepEqual(report.allocationMicroUsd,{direct:999997,shared:5,noCard:2,unallocated:0,unlinked:0,other:3000});
  assert.equal(report.ledgerUsd,1.003004);
  assert.equal(report.signalWorkUsd,1.000004);
  assert.equal(report.costPerApprovalUsd,1.000004);
  assert.equal(report.approvals,1);
  assert.equal(report.approvalsWithinTarget,1);
  assert.equal(report.cards[0].integralUsd,1);
  assert.equal(report.cards[1].integralUsd,null);
  assert.deepEqual([report.reservedUsd,report.unconfirmedUsd],[0.000432,0.000178]);
  assert.equal(report.operations.find(op=>op.operationId==='search')?.calls,2);
  assert.doesNotMatch(JSON.stringify(report),/privado|despensa/);
});

test('la falta de traza nunca equivale a coste cero ni se atribuye al primer expediente',t=>{
  const {db,add,summary}=fixture();
  t.after(()=>db.close());
  for(const bad of [{...summary,itemsAnalyzedByNiche:undefined},{...summary,itemsAnalyzed:8},{...summary,createdOpportunityIds:['perdida']}]){
    db.prepare('UPDATE signal_runs SET summary=?').run(JSON.stringify(bad));
    const report=cohortReport(db,since);
    assert.equal(report.allocationMicroUsd.unallocated,7);
    assert.equal(report.approvalsMissingCost,1);
    assert.equal(report.approvalsWithinTarget,0);
    assert.equal(report.cards[0].integralUsd,null);
  }
  add('historic',null,null,8500);
  db.prepare('UPDATE signal_runs SET summary=?').run(JSON.stringify({...summary,createdOpportunityIds:[],updatedOpportunityIds:[]}));
  const historical=cohortReport(db,since);
  assert.equal(historical.allocationMicroUsd.noCard,7);
  assert.equal(historical.allocationMicroUsd.unlinked,8500);
  assert.equal(historical.costPerApprovalUsd,null);
  assert.equal(historical.ledgerUsd,1.011504);
  assert.throws(()=>cohortReport(db,'2026-12-12T12:23'),/zona/);
});

test('sin aprobaciones el coste por éxito queda sin calcular y el comando solo lee la instantánea',t=>{
  const dir=mkdtempSync(join(tmpdir(),'assay-cohort-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'copia.sqlite');
  const {db}=fixture(path);
  db.prepare('UPDATE world_snapshot SET snapshot=?').run(JSON.stringify({opportunities:[opportunity('a',true),opportunity('b',true)]}));
  db.close();
  const bytes=readFileSync(path);
  const result=JSON.parse(execFileSync(process.execPath,['scripts/cohort-report.mjs',path,since],{encoding:'utf8'}));
  assert.equal(result.approvals,0);
  assert.equal(result.costPerApprovalUsd,null);
  assert.deepEqual(bytes,readFileSync(path));
});

test('una reserva sin vínculo con cargo pendiente impide declarar completo el coste por ficha', t => {
  const { db, add } = fixture();
  t.after(() => db.close());
  assert.equal(cohortReport(db, since).approvalsWithinTarget, 1);
  for (const status of ['reserved', 'released']) {
    add('pending', null, null, 80, status);
    const report = cohortReport(db, since);
    assert.equal(report.costPerApprovalUsd, null, status);
    assert.equal(report.approvalsMissingCost, 1, status);
    assert.equal(report.approvalsWithinTarget, 0, status);
    db.prepare('DELETE FROM budget_requests WHERE id = ?').run('pending');
  }
  assert.equal(cohortReport(db, since).approvalsWithinTarget, 1);
});
