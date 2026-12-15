import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { evaluateBusiness, basis, factors } from '../public/economics.js';

// Never load .env, use a real database, start the scheduler or contact a service in this process.
process.env.ASSAY_DEMO='1';
for(const key of ['ANTHROPIC_API_KEY','OPENAI_API_KEY','GEMINI_API_KEY','REDDIT_CLIENT_ID','REDDIT_CLIENT_SECRET','ASSAY_DATA_DIR'])delete process.env[key];
globalThis.fetch=async()=>{throw new Error('Demo sin red.');};
const {createApplication}=await import('../src/server.ts');
const english=process.argv.includes('--en');
const extras=process.argv.includes('--extras');
const language=english?'en':'es';
const copy=(es,en)=>english?en:es;
const directory=await mkdtemp(join(tmpdir(),'assay-demo-'));
let app,closing=false;
async function close(){
  if(closing)return;
  closing=true;
  await app?.close();
  await rm(directory,{force:true,recursive:true});
}
try{
  app=await createApplication({dataDir:directory,emptyBudget:true,demo:true,providerEnv:{ASSAY_LANGUAGE:language},tickEnabled:false,
    openCli:{path:null},allowedOrigins:[],fetchImpl:globalThis.fetch});
  await app.engine.control({action:'pause'});
  const niche=app.signals.saveNiche({id:extras?'extras-demo':'cocina-demo',name:extras?copy('Freelance · Ejemplo','Freelance · Example'):copy('Restauración · Ejemplo','Restaurants · Example'),language,country:english?'us':'es'});
  const quotes=extras?[
    copy('Hice 6 cambios extra. No cobré ni uno.','I did 6 extra revisions. I got paid for none.'),
    copy('El cliente pide otra versión por chat y luego discute la factura.','The client asks for another version in chat, then disputes the invoice.'),
    copy('Pierdo horas buscando qué cambios aprobó el cliente.','I lose hours checking which revisions the client approved.'),
  ]:english?[
    'Every Friday I spend an hour on the phone confirming shift swaps.',
    'When someone swaps a shift in the group chat, I have to print the schedule again.',
    'I never know whether the manager saw my shift change until I get to the restaurant.',
  ]:[
    'Cada viernes pierdo una hora llamando para confirmar los cambios de turno.',
    'Si alguien cambia el turno en el chat, tengo que volver a imprimir el horario.',
    'No sé si la encargada ha visto mi cambio hasta que llego al restaurante.',
  ];
  const clusterId=randomUUID(),id=extras?'demo-extras':'demo-turnos',title=extras?copy('Cobrar cambios fuera de presupuesto','Bill for out-of-scope revisions'):copy('Confirmar cambios de turno sin cadenas de mensajes','Confirm shift swaps without endless messages');
  const now=Date.now();
  app.storage.db.prepare(`INSERT INTO signal_clusters
    (id,niche_id,semantic_key,title,problem,opportunity_id,nature,solver,created_at,updated_at)
    VALUES (?,?,?,?,?,?,'unmet_need','third_party',?,?)`).run(clusterId,niche.id,extras?'extras':'confirmar-turnos',title,quotes[0],id,now,now);
  const statement=app.storage.db.prepare(`INSERT INTO signal_signals
    (id,item_id,niche_id,source,url,origin_key,kind,problem,who,current_tool,failure_mode,workaround,
      frequency,intensity,quote,verification,cluster_id,created_at)
    VALUES (?,?,?,'manual',?,?,'complaint',?,?,'Chat',?,?,
      'weekly',4,?,'verbatim',?,?)`);
  const signalEvidence=quotes.map((quote,i)=>{
    const originKey='demo-'+i,url='https://example.test/'+(extras?'extras':'turnos')+'/'+i;
    statement.run(originKey,'mensaje-'+i,niche.id,url,originKey,title,extras?'Freelance':copy("Personal de restaurante","Restaurant staff"),
      extras?copy('Extras sin cobrar','Unpaid revisions'):copy("Sin confirmación","No confirmation"),
      extras?copy('Revisar el chat','Check the chat'):copy("Llamar","Call the team"),quote,clusterId,now);
    return {id:originKey,source:'manual',url,originKey,quote,kind:'complaint',verification:'verbatim',frequency:'weekly',intensity:4};
  });
  const card={id,title,problem:extras?copy('Los clientes piden cambios por chat sin aprobar el precio.','Clients ask for extra work in chat without signing off on the price.'):copy('Los cambios acordados en el chat se pierden al actualizar el cuadrante.','Shift changes agreed in chat get lost when the schedule is updated.'),
    createdAt:now,updatedAt:now,clusterId,nicheId:niche.id,agentIds:[],evidenceIds:[],limitations:[copy('Datos inventados para la demo.','Fictional demo data.')],
    provenance:{realSignal:true},status:'candidate',synthetic:false,confidenceLabel:copy('Ejemplo ficticio','Fictional example'),solver:'third_party',
    signalNature:'unmet_need',researchPriority:'high',signalEvidence};
  const ratings=Object.fromEntries(factors.map(([key,,weight])=>[key,{weight,score:null,confidence:1,source:'',reason:''}]));
  Object.assign(ratings.pain,{score:4,confidence:2,source:copy('Cita de ejemplo 1','Sample quote 1'),reason:copy('El equipo pierde una hora cada semana.','The team loses an hour each week.')});
  Object.assign(ratings.solo,{score:3,source:copy('Estimación de ejemplo','Sample estimate'),reason:copy('Probar un enlace de confirmación antes de integrar calendarios.','Test a confirmation link before integrating calendars.')});
  if(extras) {
    const {changeHypothesis}=await import('../src/hypotheses.ts');
    changeHypothesis(card,{action:'save', task:title, evidenceIds:signalEvidence.map(row=>row.id),
      question:'', alternative:'', limitation:'',
      solution:copy('Un enlace para aprobar el precio de cada extra.','A link to approve the price of each revision.'),
      test:copy('¿Pagarían 10 USD al mes por usarlo?', 'Would freelancers pay $10 a month?')},now,0);
    ratings.pain.reason=quotes[0];
    ratings.solo.reason=copy('Probar el enlace antes de integrar la facturación.','Test the link before integrating invoicing.');
  }
  const base=extras?{customers:2,price:10,fee:3,hosting:14,ai:0,newCustomers:2,cac:10}:{customers:40,price:12,fee:3,hosting:20,ai:1,newCustomers:4,cac:15};
  const hypothesis=card.hypotheses?.[0];
  const low=extras?{...base,customers:1,newCustomers:1}:{...base,customers:10};
  card.business=[{taskId:hypothesis?.id||'',basis:basis(card,hypothesis),savedAt:now,
    ...evaluateBusiness({ratings,plans:[low,base,{...base,customers:extras?20:80}]})}];
  await app.engine.mutate(world=>world.opportunities.push(card));
  const address=await app.listen(Number(process.env.ASSAY_DEMO_PORT||4318));
  console.log(`${copy('Demo local con datos ficticios · Sin gasto','Local demo · Fictional data · No charges')}\n${address}/?lang=${language}#opportunities/case/${id}/idea`);
  process.on('SIGINT',close);
  process.on('SIGTERM',close);
}catch(error){await close();throw error;}
