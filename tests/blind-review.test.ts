import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generate, compare } from '../scripts/blind-review.mjs';

const quote = {id:'private-q',quote:'Pierdo la tarde cambiando el cuadrante.',originKey:'private-user',url:'https://example.test/1'};
const row = {id:'private-card', group:'coverage',title:'private-title',summary:'private-summary',reason:'private-reason',verdict:'private-verdict',
 quotes:[quote], research:{alternatives:[{name:'Prueba',url:'https://example.test',fit:'private-fit'}]}};
test('el banco ciego agrupa por expediente, conserva acciones y separa desacuerdos de cierres dudosos', t => {
  const dir = mkdtempSync(join(tmpdir(),'assay-review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const output = join(dir,'banco');
  const input = [row,{...row,id:'signal-private-card',group:'unión'}, {...row,id:'otra',group:'espera',quotes:[{...quote,id:'2'}]}];
  assert.deepEqual(generate(input,output),{expedientes:2,acciones:3,citas:2,apariciones:3});
  assert.throws(()=>generate(input,output),/EEXIST/);
  assert.throws(()=>compare(output),/incompleta/);
  const codes=new Set();
  for(const label of ['A','B']){
    const file=join(output,'lectura-'+label+'.json');
    const text=readFileSync(file,'utf8');
    assert.doesNotMatch(text,/private|coverage|espera|unión/);
    const sheet=JSON.parse(text);
    assert.equal(sheet.casos.length,2);
    for(const entry of sheet.casos){
      assert.equal(entry.material.citas.length,1);
      assert.equal(entry.material.citas[0].texto,quote.quote);
      assert.equal(entry.material.alternativas[0].nombre,'Prueba');
      codes.add(entry.codigo);
      for(const field of Object.keys(entry.respuestas))entry.respuestas[field]='sí';
      if(label==='B')entry.respuestas.justificaCierre='no';
    }
    writeFileSync(file,JSON.stringify(sheet));
  }
  assert.equal(codes.size,4);
  const result=compare(output);
  assert.deepEqual(result.cierresPorRevisar,['private-card']);
  assert.equal(result.conDesacuerdo,2);
  assert.equal(result.casos[0].acciones.length,2);
  assert.deepEqual(result.casos[0].desacuerdos,['justificaCierre']);
  const file=join(output,'lectura-B.json');
  writeFileSync(file,readFileSync(file,'utf8').replace('Pierdo','Gano'));
  assert.throws(()=>compare(output),/alterada/);
});

test('el formato agrupado de la auditoría conserva los estratos privados, las alternativas y los cierres dudosos', t => {
  const dir=mkdtempSync(join(tmpdir(),'assay-grouped-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const output=join(dir,'banco');
  const example={id:'signal-private-card',signals:[quote],sourceFits:[{name:'Prueba',url:quote.url,fit:'private-fit'}]};
  const input={explorar:[],cubiertas:[example],descartadasInforme:[],unidas:[{...example,id:'private-card'}],enEspera:[]};
  assert.throws(()=>generate({...input,desconocido:[]},output),/Estrato/);
  assert.deepEqual(generate(input,output),{expedientes:1,acciones:2,citas:1,apariciones:2});
  for(const label of ['A','B']){
    const file=join(output,'lectura-'+label+'.json');
    const text=readFileSync(file,'utf8');
    assert.doesNotMatch(text,/private|cubiertas|unidas/);
    const sheet=JSON.parse(text);
    const entry=sheet.casos[0];
    assert.equal(entry.material.alternativas[0].nombre,'Prueba');
    for(const key of Object.keys(entry.respuestas))entry.respuestas[key]='duda';
    writeFileSync(file,JSON.stringify(sheet));
  }
  const result=compare(output);
  assert.deepEqual(result.cierresPorRevisar,['private-card']);
  assert.deepEqual(result.casos[0].acciones.map((a:{accion:string})=>a.accion),['cubiertas','unidas']);
});

test('una cita contradictoria o un expediente sin identificador impiden publicar el banco',()=>{
  assert.throws(()=>generate([row,{...row,quotes:[{...quote,quote:'Otra frase'}]}],''),/incompatibles/);
  assert.throws(()=>generate([{...row,id:''} ],''),/identificador/);
});

test('treinta acciones sobre veintisiete expedientes producen veintisiete lecturas por persona',t=>{
  const dir=mkdtempSync(join(tmpdir(),'assay-review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const output=join(dir,'banco');
  const unique=Array.from({length:27},(_,i)=>({...row,id:'caso-'+i,
    quotes:Array.from({length:5},(_,j)=>({...quote,id:i+'-'+j,quote:'Caso '+i+' cita '+j}))}));
  const repeated=unique.slice(0,3).map(item=>({...item,id:'signal-'+item.id,group:'unión',quotes:[...item.quotes]}));
  repeated[0].quotes.push(repeated[0].quotes[0]);
  assert.deepEqual(generate({cases:[...unique,...repeated]},output),{expedientes:27,acciones:30,citas:135,apariciones:151});
  for(const label of ['A','B']){
    const sheet=JSON.parse(readFileSync(join(output,'lectura-'+label+'.json'),'utf8'));
    assert.equal(sheet.casos.length,27);
    assert.ok(sheet.casos.every((entry:any)=>entry.material.citas.length===5));
  }
});
