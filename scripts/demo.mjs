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
const directory=await mkdtemp(join(tmpdir(),'assay-demo-'));
let app,closing=false;
async function close(){
  if(closing)return;
  closing=true;
  await app?.close();
  await rm(directory,{force:true,recursive:true});
}
try{
  app=await createApplication({dataDir:directory,emptyBudget:true,demo:true,tickEnabled:false,
    openCli:{path:null},allowedOrigins:[],fetchImpl:globalThis.fetch});
  await app.engine.control({action:'pause'});
  const niche=app.signals.saveNiche({id:'cocina-demo',name:'Restauración · Ejemplo',language:'es',country:'es'});
  const quotes=[
    'Cada viernes pierdo una hora llamando para confirmar los cambios de turno.',
    'Si alguien cambia el turno en el chat, tengo que volver a imprimir el horario.',
    'No sé si la encargada ha visto mi cambio hasta que llego al restaurante.',
  ];
  const clusterId=randomUUID(),id='demo-turnos',title='Confirmar cambios de turno sin cadenas de mensajes';
  const now=Date.now();
  app.storage.db.prepare(`INSERT INTO signal_clusters
    (id,niche_id,semantic_key,title,problem,opportunity_id,nature,solver,created_at,updated_at)
    VALUES (?,?,'confirmar-turnos',?,?,?,'unmet_need','third_party',?,?)`).run(clusterId,niche.id,title,quotes[0],id,now,now);
  const statement=app.storage.db.prepare(`INSERT INTO signal_signals
    (id,item_id,niche_id,source,url,origin_key,kind,problem,who,current_tool,failure_mode,workaround,
      frequency,intensity,quote,verification,cluster_id,created_at)
    VALUES (?,?,?,'manual',?,?,'complaint',?,'Personal de restaurante','Chat','Sin confirmación','Llamar',
      'weekly',4,?,'verbatim',?,?)`);
  const signalEvidence=quotes.map((quote,i)=>{
    const originKey='demo-'+i,url='https://example.test/turnos/'+i;
    statement.run(originKey,'mensaje-'+i,niche.id,url,originKey,title,quote,clusterId,now);
    return {id:originKey,source:'manual',url,originKey,quote,kind:'complaint',verification:'verbatim',frequency:'weekly',intensity:4};
  });
  const card={id,title,problem:'Los cambios acordados en el chat se pierden al actualizar el cuadrante.',
    createdAt:now,updatedAt:now,clusterId,nicheId:niche.id,agentIds:[],evidenceIds:[],limitations:['Datos inventados para la demo.'],
    provenance:{realSignal:true},status:'candidate',synthetic:false,confidenceLabel:'Ejemplo ficticio',solver:'third_party',
    signalNature:'unmet_need',researchPriority:'high',signalEvidence};
  const ratings=Object.fromEntries(factors.map(([key,,weight])=>[key,{weight,score:null,confidence:1,source:'',reason:''}]));
  Object.assign(ratings.pain,{score:4,confidence:2,source:'Cita de ejemplo 1',reason:'El equipo pierde una hora cada semana.'});
  Object.assign(ratings.solo,{score:3,source:'Estimación de ejemplo',reason:'Probar un enlace de confirmación antes de integrar calendarios.'});
  const base={customers:40,price:12,fee:3,hosting:20,ai:1,newCustomers:4,cac:15};
  card.business=[{taskId:'',basis:basis(card),savedAt:now,...evaluateBusiness({ratings,plans:[{...base,customers:10},base,{...base,customers:80}]})}];
  await app.engine.mutate(world=>world.opportunities.push(card));
  const address=await app.listen(Number(process.env.ASSAY_DEMO_PORT||4318));
  console.log(`Demo local con datos ficticios · Sin gasto\n${address}/#opportunities/case/demo-turnos/idea`);
  process.on('SIGINT',close);
  process.on('SIGTERM',close);
}catch(error){await close();throw error;}
