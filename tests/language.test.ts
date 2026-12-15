import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { outputLanguage, systemForLanguage } from '../src/language.ts';
import { createApplication } from '../src/server.ts';
import { classificationConcern } from '../src/signals/classification.ts';
import catalog from '../public/english.js';

test('Concurrent jobs keep their own language while the scheduler uses the instance default', async () => {
  const language = outputLanguage('es');
  const results = await Promise.all(['en','es','invalid'].map(header => language.run(header,async()=>{
    await new Promise(resolve=>setImmediate(resolve));
    return language.current();
  })));
  assert.deepEqual(results,['en','es','es']);
  assert.equal(language.current(),'es');
  const base='Devuelve exclusivamente JSON en español con semanticKey y "unmet_need".';
  assert.equal(systemForLanguage(base,'es'),base);
  const english=systemForLanguage(base,'en');
  assert.match(english,/en inglés/);
  assert.match(english,/semanticKey y "unmet_need"/);
  assert.match(english,/quotes verbatim/);
});

test('English is an installation option and a restart never replaces edited niches',async()=>{
  const dataDir=await mkdtemp(join(tmpdir(),'assay-languages-'));
  const open=(lang:string)=>createApplication({dataDir,demo:true,providerEnv:{ASSAY_LANGUAGE:lang},tickEnabled:false,emptyBudget:true,openCli:{path:null}});
  let app;
  try {
    app=await open('en');
    const address=await app.listen(0);
    assert.match(await (await fetch(address)).text(),/<html lang="en"/);
    const seeds=app.signals.listNiches();
    assert.equal(seeds.length,9);
    assert.ok(seeds.every(n=>n.language==='en'));
    app.signals.saveNiche({...seeds[0],name:'Mi consulta · keep verbatim'});
    await app.close();
    app=await open('es');
    assert.equal(app.signals.listNiches().find(n=>n.id===seeds[0].id)?.name,'Mi consulta · keep verbatim');
  } finally {
    await app?.close();
    await rm(dataDir,{recursive:true,force:true,maxRetries:5});
  }
});

test('English catalog covers literal UI keys and contains only plain text',()=>{
  const dir=new URL('../public/',import.meta.url);
  const missing=new Set();
  for(const name of readdirSync(dir).filter(file=>file.endsWith('.js')&&file!=='english.js')){
    const code=readFileSync(new URL(name,dir),'utf8');
    for(const [,key] of code.matchAll(/trUI\("([^"\\]+)"\)/g)) {
      if(key&&!Object.hasOwn(catalog,key))missing.add(key);
    }
    for(const [,key] of code.matchAll(/trUI\('([^'\\]+)'\)/g)) {
      if(!Object.hasOwn(catalog,key))missing.add(key);
    }
  }
  assert.deepEqual([...missing],[]);
  for(const value of Object.values(catalog)){
    assert.ok(value.trim());
    assert.doesNotMatch(value,/[<>]|%s/);
  }
});

test('English interview eligibility shows the number of sources out of three', () => {
  const suffix = catalog['de 3. Puedes vincular una fuente o registrar qué falta.'];
  assert.match('2 ' + suffix, /^2 of 3\. /);
});

test('English access concerns are flagged for review while literal values stay stable',()=>{
  const text=systemForLanguage('«Acceso por comprobar» o "desconocido" si no consta. Valor: "unmet_need".','en');
  assert.match(text,/«Access not verified» o "unknown"/);
  assert.match(text,/"unmet_need"/);
  for(const natureReason of ['Access not verified. A connection is needed.', 'Acceso por comprobar.']){
    assert.equal(classificationConcern({solver:'third_party',nature:'unmet_need',natureReason}),'uncertain');
  }
});
