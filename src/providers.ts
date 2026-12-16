import { groundedSearch, searchEndpoint, SEARCH_BYTES } from './web-search.ts';
import { randomUUID } from 'node:crypto';
import { NotSentError, sendModelRequest } from './retry.ts';
import { ClaudeError, ClaudePreflightError } from './claude.ts';
import type { ClaudeClient, CompleteInput, CompleteResult, Ledger } from './claude.ts';

// Price per million text tokens, standard tier. Cached input is budgeted at full price.
const providers = {
  openai: { label: 'OpenAI', model: 'gpt-4.1-mini', key: 'OPENAI_API_KEY', input: 0.40, output: 1.60, max: 16384 },
  gemini: { label: 'Gemini', model: 'gemini-3.1-flash-lite', key: 'GEMINI_API_KEY', input: 0.25, output: 1.50, max: 65536 },
  ollama: { label: 'Ollama', model: '', key: '', input: 0, output: 0, max: 65536 },
};
export function providerConfig(env: NodeJS.ProcessEnv) {
  const name = env.ASSAY_PROVIDER?.trim() || 'anthropic';
  if (!['anthropic','openai','gemini','ollama'].includes(name)) throw new Error('ASSAY_PROVIDER no reconocido.');
  const web = env.ASSAY_WEB_PROVIDER?.trim() || (name === 'anthropic' ? 'anthropic' : 'off');
  if (!['anthropic','off','searxng'].includes(web) || (name === 'anthropic' && web === 'searxng'))
    throw new Error('Usa ASSAY_WEB_PROVIDER=anthropic u off. Con OpenAI, Gemini y Ollama también puedes elegir searxng.');
  if (name === 'anthropic') return null;
  const provider = name as keyof typeof providers;
  const spec = providers[provider];
  const model = spec.model || env.ASSAY_OLLAMA_MODEL?.trim() || '';
  if (provider === 'ollama' && (!/^[\w.\-/:]{1,120}$/.test(model) || /cloud/i.test(model)))
    throw new Error('Indica un modelo local en ASSAY_OLLAMA_MODEL.');
  return { ...spec, provider, model, credential: env[spec.key]?.trim() || '',
    web: web === 'anthropic', search: web === 'searxng' ? searchEndpoint(env.ASSAY_SEARXNG_URL) : undefined };
}
type Config = NonNullable<ReturnType<typeof providerConfig>>;

// Keep the shared schema compatible with Claude. Ollama can additionally bound
// lists during decoding, before a small model repeats rows to its token limit.
function localFormat(schema: Record<string, unknown>) {
  const format = structuredClone(schema);
  type Field = { type?: string; minItems?: number; maxItems?: number; items?: { properties?: Record<string, Field> } };
  const fields = format.properties as Record<string, Field> | undefined;
  if (!fields) return format;
  function limit(field: Field | undefined, min: number, max: number) {
    if (field?.type === 'array') Object.assign(field, { minItems:min, maxItems:max });
  }
  if (fields.routes && fields.oneLiner) {
    limit(fields.differentiation, 0, 5);
    // Each route has eight required non-empty strings. Keep the provider from
    // using an empty string as a substitute for an untested assumption.
    const routes = fields.routes as {properties?:Record<string,{properties?:Record<string,Field>}>};
    for (const route of Object.values(routes.properties ?? {})) {
      for (const field of Object.values(route.properties ?? {})) {
        if (field.type === 'string') Object.assign(field, { minLength:1 });
      }
    }
    for (const key of ['mvpScope','outOfScope','interviewQuestions','riskiestAssumptions']) limit(fields[key], 1, 6);
  } else if (fields.cast && fields.week) {
    limit(fields.cast, 4, 5);
    limit(fields.cast.items?.properties?.anchoredOn, 1, 4);
    limit(fields.week, 5, 10);
    limit(fields.objections, 1, 6);
    limit(fields.interviewGuide, 1, 5);
    limit(fields.interviewGuide?.items?.properties?.questions, 1, 5);
    for (const key of ['adoptionBlockers','edgeCases','suggestedQueries','killCriteria']) limit(fields[key], 0, 6);
  }
  return format;
}

function build(config: Config, input: CompleteInput) {
  const { model, provider, credential, max } = config;
  const tokens = input.maxTokens;
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > max) throw new ClaudePreflightError('Límite de salida incompatible');
  if (provider !== 'ollama' && !credential) throw new ClaudePreflightError(`Falta ${config.key}`);
  const schema = provider === 'ollama' && input.outputSchema ? localFormat(input.outputSchema) : input.outputSchema;
  const instruction = input.responseLanguage === 'en'
    ? 'Return only valid JSON following this schema. Write all prose in English, keeping quotes and enum values unchanged.'
    : 'Devuelve solo JSON válido que cumpla este esquema. Escribe en español y conserva citas y enumeraciones.';
  const system = input.system + (schema ? '\n'+instruction+'\n'+JSON.stringify(schema) : '');
  const messages = [{ role: 'system', content: system }, ...input.messages];
  const headers: Record<string,string> = { 'Content-Type': 'application/json' };
  if (provider === 'gemini') return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: { ...headers, 'x-goog-api-key': credential },
    body: { systemInstruction: { parts: [{ text: system }] },
      contents: input.messages.map(m=>({ role: m.role==='assistant'?'model':'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: tokens, ...(schema && { responseMimeType:'application/json' }) } },
  };
  if (provider === 'openai') return {
    url:'https://api.openai.com/v1/chat/completions', headers:{ ...headers, Authorization:'Bearer '+credential },
    body:{ model, messages, store:false, max_completion_tokens:tokens, ...(schema && { response_format:{ type:'json_object' } }) },
  };
  return { url:'http://127.0.0.1:11434/api/chat', headers,
    body:{ model, messages, stream:false, think:false, options:{ num_predict:tokens, temperature:0.2 }, ...(schema && { format:schema }) } };
}

// Alternative providers never inherit the Anthropic key. Native web citations must originate
// from the web tool, so delegating research requires a separate, explicit opt-in.
export function providerClient(config:Config, ledger:Ledger, transport:typeof fetch, shutdown:AbortSignal, web:ClaudeClient) {
  const { provider, model } = config;
  function allowWeb(input: CompleteInput) {
    if (!config.web) throw new ClaudePreflightError('Para investigar con citas elige ASSAY_WEB_PROVIDER=searxng o configura Anthropic');
    return { ...input, model:undefined };
  }
  function prepare(input:CompleteInput, extraBytes = 0) {
    const {url,headers,body}=build(config,input);
    const payload=JSON.stringify(body);
    // Upper estimate for text-only prompts including the role and protocol overhead.
    const inputLimit=Buffer.byteLength(payload)+extraBytes+1024+64*input.messages.length;
    const maxUsd=Math.ceil(config.input*inputLimit + config.output*input.maxTokens)/1e6;
    return {url,headers,payload,maxUsd};
  }
  return {
    setModels(life:string,research:string) { web.setModels(life,research); },
    async quote(input:CompleteInput) {
      if(input.webSearch && !config.search)return web.quote(allowWeb(input));
      return {model,category:input.category,maxUsd:prepare(input,input.webSearch ? SEARCH_BYTES : 0).maxUsd,scope:'first_request' as const};
    },
    async complete(input:CompleteInput):Promise<CompleteResult> {
      if (input.webSearch && config.search) {
        const ceiling = prepare(input, SEARCH_BYTES).maxUsd;
        return groundedSearch(input,config.search,transport,shutdown,request=>{
          if (prepare(request).maxUsd > ceiling) throw new ClaudePreflightError('La búsqueda supera la reserva prevista');
          return generate(request);
        });
      }
      if(input.webSearch)return web.complete(allowWeb(input));
      return generate(input);
    },
  };
  async function generate(input:CompleteInput):Promise<CompleteResult> {
    const {url,headers,payload,maxUsd}=prepare(input);
    const signal=AbortSignal.any([shutdown,AbortSignal.timeout(180000)]);
    signal.throwIfAborted();
    const id=randomUUID();
    if(maxUsd){
      ledger.reserve({id,model,category:input.category,purpose:input.purpose,maxUsd,trackDispatch:true});
      try { ledger.markDispatched?.(id); } catch(error) { ledger.release(id); throw error; }
    }
    let status:number|undefined;
    const uncertain=(cause:string)=>{
      if(!maxUsd)return new ClaudeError('local_error','Ollama no devolvió una respuesta válida. Comprueba el servicio y el modelo local.');
      ledger.recordProviderReceipt?.(id,{cause,model,httpStatus:status});
      return new ClaudeError('uncertain_charge','Consumo sin confirmar. Revisa la reserva en Consumo antes de repetir.',{reservationId:id,status});
    };
    let response:Response;
    try { response=await sendModelRequest(()=>transport(url,{method:'POST',headers,body:payload,signal,redirect:'error'}),signal); }
    catch (error) {
      if (error instanceof NotSentError) {
        if (maxUsd) ledger.release(id);
        throw new ClaudeError('not_sent','No se pudo conectar. La petición no se envió.');
      }
      throw uncertain('connection_error');
    }
    status=response.status;
    if(!response.ok){
      if(![400,401,403,404,413,422,429].includes(status))throw uncertain('http_error');
      if(maxUsd)ledger.release(id);
      throw new ClaudeError('provider_error',`${config.label} rechazó la petición (HTTP ${status}). Revisa las credenciales y el modelo.`,{status});
    }
    const result:any=await response.json().catch(()=>null);
    if(!result)throw uncertain('unreadable_response');
    const open=provider==='openai', google=provider==='gemini';
    const prompt=open?result.usage?.prompt_tokens:google?result.usageMetadata?.promptTokenCount:result.prompt_eval_count;
    const output=open?result.usage?.completion_tokens:google?result.usageMetadata?.totalTokenCount-prompt:result.eval_count;
    if(maxUsd&&![prompt,output].every(x=>Number.isSafeInteger(x)&&x>=0))throw uncertain('invalid_usage');
    const usage={input_tokens:prompt??0,output_tokens:output??0,model};
    const costUsd=maxUsd?Math.ceil(config.input*prompt + config.output*output)/1e6:0;
    if(maxUsd){
      try { ledger.settle(id,{actualUsd:costUsd,usage}); } catch {throw uncertain('settlement_failed');}
      if(costUsd>maxUsd)throw new ClaudeError('reservation_exceeded','Se superó la reserva. Revisa Consumo.',{costUsd});
    }
    const choice=result.choices?.[0], candidate=result.candidates?.[0];
    const parts=candidate?.content?.parts;
    const text=open?choice?.message?.content:google?(Array.isArray(parts)?parts.filter(p=>!p?.thought).map(p=>p?.text).join(''):''):result.message?.content;
    const stopped=open?choice?.finish_reason==='stop':google?candidate?.finishReason==='STOP':result.done===true&&result.done_reason!=='length';
    if(!stopped||typeof text!=='string'||!text.trim())throw new ClaudeError('empty_response','El proveedor no completó la respuesta.',{costUsd});
    return { text,usage,costUsd,sources:[],citations:[] };
  }
}
