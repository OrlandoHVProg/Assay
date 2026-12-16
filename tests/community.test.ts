import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { evaluateBusiness, forecast, factors } from '../public/economics.js';
import { IDEA_SCHEMA } from '../src/idea.ts';
import { LAB_SCHEMA } from '../src/lab.ts';
import { providerConfig, providerClient } from '../src/providers.ts';
import { createApplication } from '../src/server.ts';

const ratings=()=>Object.fromEntries(factors.map(([key,,weight])=>[key,{weight,score:null,source:'',reason:'',confidence:1}]));
const plan={customers:40,price:12,fee:3,hosting:20,ai:1,newCustomers:4,cac:15};
test('negocio: cobertura, confianza, pesos, pruebas y ceros son independientes',()=>{
  const rows=ratings();
  assert.equal(evaluateBusiness({ratings:rows}).score,null);
  rows.pain.score=5;
  assert.throws(()=>evaluateBusiness({ratings:rows}),/evidencia/);
  Object.assign(rows.pain,{source:'Entrevista',reason:'Coste semanal',confidence:3});
  const result=evaluateBusiness({ratings:rows});
  assert.deepEqual([result.score,result.coverage,result.confidence,result.missing.length],[100,20,'Baja',6]);
  rows.payment={...rows.pain,score:0,weight:60};
  assert.equal(evaluateBusiness({ratings:rows}).score,25);
  rows.pain.weight=-1;
  assert.throws(()=>evaluateBusiness({ratings:rows}),/pesos/);
});
test('escenarios: comisión, IA, altas, gastos fijos y márgenes imposibles',()=>{
  assert.equal(forecast({...plan,cac:null}),null);
  assert.deepEqual(forecast(plan),{revenue:480,result:345.60,breakEven:8});
  assert.deepEqual(forecast({...plan,ai:13}),{revenue:480,result:-134.40,breakEven:null});
  for(const patch of [{customers:-1},{customers:0.1},{newCustomers:41},{ai:1.234},{fee:101}]){
    assert.throws(()=>evaluateBusiness({ratings:ratings(),plans:[{...plan,...patch}]}));
  }
});
const request={category:'research',purpose:'Clasificar',system:'Resume',messages:[{role:'user',content:'Turnos'}],maxTokens:100,outputSchema:{type:'object'}};
function setup(name, reply, webEnabled=false) {
  const events=[];
  const ledger=Object.fromEntries(['reserve','settle','markDispatched','recordProviderReceipt','release'].map(key=>[key,(...args)=>events.push([key,...args])]));
  const config=providerConfig({ASSAY_PROVIDER:name,ASSAY_OLLAMA_MODEL:'mistral',OPENAI_API_KEY:'fake-open',GEMINI_API_KEY:'fake-google',ASSAY_WEB_PROVIDER:webEnabled?'anthropic':''});
  const calls=[];
  const transport=async(url,params)=>{calls.push({url,...params,body:JSON.parse(params.body)});return reply();};
  const web={quote:async input=>({model:input.model??'native'})};
  return {events,calls,client:providerClient(config,ledger,transport,new AbortController().signal,web)};
}
for(const [name,payload] of Object.entries({
  openai:{usage:{prompt_tokens:130,completion_tokens:10},choices:[{finish_reason:'stop',message:{content:'{}'}}]},
  gemini:{usageMetadata:{promptTokenCount:130,totalTokenCount:140},candidates:[{finishReason:'STOP',content:{parts:[{text:'{}'}]}}]},
  ollama:{done:true,message:{content:'{}'}},
})){
  test(name+' reintenta antes de conectar y mantiene una sola liquidación',async()=>{
    let attempts=0;
    const {events,calls,client}=setup(name,()=>{
      if(++attempts===1)throw new TypeError('fetch failed',{cause:Object.assign(new Error(),{code:'UND_ERR_CONNECT_TIMEOUT'})});
      return Response.json(payload);
    });
    await client.complete(request);
    assert.equal(calls.length,2);
    assert.deepEqual(calls[0].body,calls[1].body);
    assert.deepEqual(events.map(event=>event[0]),name==='ollama'?[]:['reserve','markDispatched','settle']);
  });
  test(name+' usa su propio transporte, contabiliza consumo y nunca inventa citas',async()=>{
    const {events,calls,client}=setup(name,()=>Response.json(payload));
    const quote=await client.quote(request);
    assert.equal(calls.length,0);
    const result=await client.complete(request);
    assert.equal(result.text,'{}');
    assert.deepEqual(result.citations,[]);
    const [call]=calls;
    assert.equal(call.redirect,'error');
    assert.equal(JSON.stringify(call.body).includes('fake-'),false);
    if(name==='ollama'){
      assert.equal(call.url,'http://127.0.0.1:11434/api/chat');
      assert.deepEqual(events,[]);
      assert.equal(result.costUsd,0);
      assert.equal(JSON.stringify(call.headers).includes('fake-'),false);
    }else{
      assert.deepEqual(events.map(e=>e[0]),['reserve','markDispatched','settle']);
      assert.ok(quote.maxUsd>=result.costUsd&&result.costUsd>0);
      assert.equal(result.usage.output_tokens,10);
      if(name==='gemini')assert.equal(call.headers['x-goog-api-key'],'fake-google');
      else assert.equal(call.headers.Authorization,'Bearer fake-open');
    }
    await assert.rejects(client.complete({...request,webSearch:true}),/ASSAY_WEB_PROVIDER/);
    assert.equal(calls.length,1);
  });
}
test('consumo incierto conserva la reserva, rechazo la libera y la búsqueda requiere autorización expresa',async()=>{
  for(const [reply,last] of [[()=>{throw Error('detalle confidencial');},'recordProviderReceipt'],[()=>Response.json({}),'recordProviderReceipt'],[()=>new Response('',{status:401}),'release']]){
    const {client,events}=setup('openai',reply,true);
    assert.equal((await client.quote({...request,webSearch:true,model:'other'})).model,'native');
    await assert.rejects(client.complete(request),e=>!e.message.includes('confidencial'));
    assert.equal(events.at(-1)[0],last);
  }
  assert.throws(()=>providerConfig({ASSAY_PROVIDER:'unknown'}));
  assert.throws(()=>providerConfig({ASSAY_PROVIDER:'ollama',ASSAY_OLLAMA_MODEL:'x:cloud'}));
});
test('configuración nueva, persistencia por tarea, versión obsoleta y aislamiento de demo',async()=>{
  const dataDir=await mkdtemp(join(tmpdir(),'assay-community-'));
  const opts={dataDir,tickEnabled:false,emptyBudget:true,openCli:{path:null},providerEnv:{ASSAY_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-google'}};
  let app=await createApplication(opts);
  try{
    let address=await app.listen(0);
    const post=async(path,body)=>fetch(address+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const read=async()=> (await (await fetch(address+'/api/opportunities/card')).json()).card;
    const state=app.snapshot();
    assert.equal(state.budget.limitUsd,0);
    assert.equal(state.connection.provider,'gemini');
    assert.ok(!JSON.stringify(state).includes('fixture-google'));
    assert.equal((await post('settings/models',{})).ok,false);
    assert.equal((await post('settings',{monthlyLimitUsd:9,allocations:{life:0,research:9,margin:0},billingDay:1})).ok,true);
    await app.engine.mutate(world=>world.opportunities.push({id:'card',title:'Caso',problem:'Problema',agentIds:[],evidenceIds:[],
      status:'candidate',createdAt:1,updatedAt:1,provenance:{realSignal:true},signalEvidence:[],hypotheses:[
        {id:'sample',task:'tarea',solution:'enlace',test:'prueba',question:'pregunta',evidenceIds:[],archived:false}]}));
    const path='opportunities/card/business';
    const original=await read();
    const body={caseVersion:original.caseVersion,ratings:ratings(),plans:[plan],taskId:'sample',score:100};
    assert.equal((await post(path,{...body,taskId:'other'})).ok,false);
    assert.equal((await post(path,body)).status,200);
    assert.equal((await post(path,body)).ok,false);
    const current=await read();
    assert.equal(current.business[0].score,null);
    assert.equal((await post(path,{...body,taskId:'',caseVersion:current.caseVersion})).ok,true);
    await app.close();
    app=await createApplication({...opts,providerEnv:{},demo:true});
    address=await app.listen(0);
    assert.equal((await read()).business.length,2);
    assert.equal(app.snapshot().budget.limitUsd,9);
    for(const action of ['settings','settings/models','signals/run','opportunities/card/research'])assert.equal((await post(action,{})).status,403);
  }finally{await app.close();await rm(dataDir,{recursive:true,force:true});}
});

test('Ollama receives bounded local schemas and the job language without mutating shared prompts',async()=>{
  const {client,calls}=setup('ollama',()=>Response.json({done:true,message:{content:'{}'}}));
  const before=JSON.stringify([IDEA_SCHEMA,LAB_SCHEMA]);
  await client.complete({...request,outputSchema:IDEA_SCHEMA,responseLanguage:'en'});
  await client.complete({...request,outputSchema:LAB_SCHEMA,responseLanguage:'es'});
  const [idea,lab]=calls.map(call=>call.body);
  assert.equal(idea.think,false);
  assert.match(idea.messages[0].content,/Write all prose in English/);
  assert.match(lab.messages[0].content,/Escribe en español/);
  assert.equal(idea.format.properties.mvpScope.minItems,1);
  assert.equal(idea.format.properties.routes.properties.tool.properties.test.minLength,1);
  assert.equal(lab.format.properties.cast.minItems,4);
  assert.equal(lab.format.properties.cast.maxItems,5);
  assert.equal(lab.format.properties.week.maxItems,10);
  assert.equal(JSON.stringify([IDEA_SCHEMA,LAB_SCHEMA]),before);
});

test('SearXNG exige activación expresa y conserva solo la cita original seleccionada en el explorador',async()=>{
  for (const value of ['http://search.example.org','https://user@example.com','https://example.com/?key=example']) {
    assert.throws(()=>providerConfig({ASSAY_PROVIDER:'ollama',ASSAY_OLLAMA_MODEL:'local',ASSAY_WEB_PROVIDER:'searxng',ASSAY_SEARXNG_URL:value}));
  }
  const config=providerConfig({ASSAY_PROVIDER:'ollama',ASSAY_OLLAMA_MODEL:'local',ASSAY_WEB_PROVIDER:'searxng',ASSAY_SEARXNG_URL:'https://example.test/search/'});
  const url='https://forum.example.test/question';
  const content='No puedo calcular los extras con mi herramienta actual.';
  let phase='ok',calls=0;
  const client=providerClient(config!,{},async(target,options)=>{
    if (target==='https://example.test/search') {
      if(phase==='empty')return Response.json({results:[]});
      if(phase==='error')return new Response('private details',{status:403});
      return Response.json({results:[{url,content},{url,content:'otro fragmento de la misma página'},{url:'https://else.example.test',content}]});
    }
    calls++;
    assert.equal(target,'http://127.0.0.1:11434/api/chat');
    return Response.json({done:true,message:{content:JSON.stringify({urls:[url,'https://fabricated.example.test'],summary:'Nota inventada'})}});
  },new AbortController().signal,{});
  const input={...request,webSearch:true,messages:[{role:'user',content:JSON.stringify({niche:{name:'Diseño'},query:'extras'})}]};
  const result=await client.complete(input);
  assert.deepEqual(result.citations.map(c=>[c.url,c.citedText]),[[url,content]]);
  for(phase of ['empty','error'])await assert.rejects(client.complete(input),e=>/SearXNG/.test(e.message)&&!e.message.includes('private details'));
  assert.equal(calls,1);
});
