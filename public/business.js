import { factors, assumptions, scenarios, evaluateBusiness, forecast, basis } from './economics.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = new Intl.NumberFormat('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2});
const summary = item => item.score == null ? 'Sin puntuación'
  : `${item.score}/100 · Cobertura del ${item.coverage} % · Confianza ${item.confidence.toLowerCase()}`;
const report = (card,id) => card.business?.find(e=>e.taskId===id);

export function renderBusiness(card, locked) {
  const targets = [null,...(card.hypotheses||[]).filter(h=>!h.archived)];
  return `<section class="business" aria-label="Viabilidad comercial">
    <h3>Viabilidad comercial</h3>
    <p>Valora quién pagaría y cuánto quedaría después de gastos. Es una evaluación local y opcional.</p>
    ${targets.map(h=>{
      const id=h?.id||'', item=report(card,id);
      const old=item && item.basis!==basis(card,h);
      const central=forecast(item?.plans?.[1]);
      return `<div class="business-action"><div>
        ${targets.length>1?`<strong>${esc(h?.task||'Oportunidad completa')}</strong>`:''}
        ${item?`<p>${old?'La propuesta cambió. Revisa los datos anteriores.':summary(item)}</p>
          ${central&&!old?`<p>Escenario central · ${money.format(central.result)} USD al mes</p>`:''}`:''}
      </div><button class="button" type="button" data-business="${esc(card.id)}" data-task="${esc(id)}" aria-haspopup="dialog" ${locked?'disabled':''}>${item?'Revisar evaluación':'Evaluar negocio'}</button></div>`;
    }).join('')}
  </section>`;
}

function options(values, selected) {
  return values.map(([value,label])=>`<option value="${value}" ${value===selected?'selected':''}>${label}</option>`).join('');
}
function editor(card, task, item) {
  const scores = [['','Sin datos'],[0,'0 · Nula'],[1,'1 · Muy baja'],[2,'2 · Baja'],[3,'3 · Media'],[4,'4 · Alta'],[5,'5 · Muy alta']];
  const quotes=(card.signalEvidence||[]).filter(q=>!task||task.evidenceIds.includes(q.id));
  return `<form>
    <div class="dialog-heading"><h2 id="business-title">Viabilidad comercial</h2><button class="text-button" type="button" data-close>Cerrar</button></div>
    <div class="dialog-body">
      <h3>${esc(task?.task||card.title)}</h3>
      <p>${esc(task?.solution||card.idea?.oneLiner||card.problem)}</p>
      ${!task&&card.idea?.whoPays?`<p>Pagador propuesto · ${esc(card.idea.whoPays)}</p>`:''}
      ${quotes.length?`<details><summary>Consultar citas de la ficha (${quotes.length})</summary><ol>${quotes.map(q=>`<li>${esc(q.quote)}</li>`).join('')}</ol></details>`:''}
      <p class="field-help">Una nota alta es favorable. Deja «Sin datos» si falta evidencia. Solo pesan los criterios evaluados. La confianza baja si falta información.</p>
      <button type="button" class="text-button" data-forecast>Ir a los escenarios mensuales ↓</button>
      <div class="business-result" role="status"></div>
      ${factors.map(([key,label,initial,hint])=>{
        const row=item?.ratings[key];
        return `<fieldset data-factor="${key}"><legend>${label}</legend><p>${hint}</p>
          <div class="business-fields">
            <label>Nota<select name="${key}-score">${options(scores,row?.score??'')}</select></label>
            <label>Peso<input name="${key}-weight" type="number" min="0" max="100" step="1" required value="${row?.weight??initial}"></label>
            <label>Confianza<select name="${key}-confidence">${options([[1,'Baja'],[2,'Media'],[3,'Alta']],row?.confidence??1)}</select></label>
          </div>
          <div class="business-notes" ${row?.score==null&&!row?.source&&!row?.reason?'hidden':''}>
            <label>Evidencia o referencia<input maxlength="500" name="${key}-source" value="${esc(row?.source)}"></label>
            <label>Por qué merece esa nota<textarea maxlength="500" rows="2" name="${key}-reason">${esc(row?.reason)}</textarea></label>
          </div>
        </fieldset>`;
      }).join('')}
      <h3 tabindex="-1" data-forecast-heading>Escenarios mensuales</h3>
      <p>Importes en USD antes de impuestos y de tu sueldo. Incluye las altas en el total de clientes. Escribe 0 si un gasto no aplica.</p>
      ${scenarios.map((label,i)=>`<details class="business-plan" ${i===1?'open':''}><summary>${label} <span data-total="${i}"></span></summary>
        <div class="business-fields">${assumptions.map(([key,title])=>`<label>${title}<input type="number" min="0" max="${key==='fee'?100:1000000}" step="${['customers','newCustomers'].includes(key)?1:0.01}" name="${i}-${key}" value="${esc(item?.plans?.[i]?.[key])}"></label>`).join('')}</div>
        <p data-result="${i}"></p></details>`).join('')}
      <p class="field-help">El punto de equilibrio mantiene fijas las altas y la infraestructura de ese mes. <a href="https://trustmrr.com/" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Consultar TrustMRR ↗</a> abre otra web. Usa solo evidencias propias o autorizadas.</p>
      ${item?'<button type="button" class="text-button" data-remove>Eliminar esta evaluación</button>':''}
    </div>
    <div class="dialog-footer"><span role="alert"></span><button type="submit" class="button primary">Guardar evaluación</button></div>
  </form>`;
}

export function installBusiness({doc,getCard,save,notify}) {
  doc.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-business]');
    if(!button?.dataset?.business)return;
    const card=getCard(button.dataset.business), taskId=button.dataset.task;
    const task=card?.hypotheses?.find(h=>h.id===taskId);
    if(!card?.caseVersion||taskId&&!task)return notify('Vuelve a abrir la ficha.',true);
    const dialog=doc.createElement('dialog');
    dialog.className='business-dialog';
    dialog.setAttribute('aria-labelledby','business-title');
    dialog.innerHTML=editor(card,task,report(card,taskId));
    doc.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    const form=dialog.querySelector('form'), error=form.querySelector('[role=alert]');
    form.querySelector('[data-forecast]').onclick=()=>{
      const heading=form.querySelector('[data-forecast-heading]');
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start'});
    };
    const value=name=>form.elements.namedItem(name).value;
    const number=name=>value(name)===''?null:Number(value(name));
    function preview(strict) {
      const ratings={};
      let missing='';
      for(const [key,label] of factors) {
        const score=number(key+'-score'), source=value(key+'-source'), reason=value(key+'-reason');
        const needsProof=score!==null&&(!source.trim()||!reason.trim());
        if(needsProof&&!missing)missing=label;
        const notes=form.querySelector(`[data-factor="${key}"] .business-notes`);
        notes.hidden=score===null&&!reason&&!source;
        for(const field of notes.children)field.lastElementChild.required=score!==null;
        ratings[key]={ score:needsProof&&!strict?null:score, weight:number(key+'-weight'),confidence:number(key+'-confidence'),source,reason };
      }
      const plans=scenarios.map((_,i)=>Object.fromEntries(assumptions.map(([key])=>[key,number(i+'-'+key)])));
      const item=evaluateBusiness({ratings,plans});
      form.querySelector('.business-result').textContent=summary(item)+(missing?' · Falta justificar «'+missing+'»':'');
      plans.forEach((plan,i)=>{
        const result=forecast(plan);
        form.querySelector(`[data-total="${i}"]`).textContent=result?money.format(result.result)+' USD':'Incompleto';
        form.querySelector(`[data-result="${i}"]`).textContent=result?`Ingresos de ${money.format(result.revenue)} USD. Resultado de ${money.format(result.result)} USD. `+
          (result.breakEven===null?'El margen por cliente no es positivo.':`Cubres los costes con ${result.breakEven} clientes.`):'Completa todos los campos para calcular.';
      });
      return {ratings,plans};
    }
    form.oninput=()=>{
      error.textContent='';
      try {preview(false);}catch(e){
        form.querySelector('.business-result').textContent=e.message;
        for(const node of form.querySelectorAll('[data-total],[data-result]'))node.textContent='';
      }
    };
    async function commit(remove=false) {
      const buttons=form.querySelectorAll('button');
      try{
        buttons.forEach(el=>el.disabled=true);
        await save(card.id,{caseVersion:card.caseVersion,taskId,...(remove?{remove:true}:preview(true))});
        dialog.close();
      }catch(e){error.textContent=e.message;}
      finally{buttons.forEach(el=>el.disabled=false);}
    }
    form.onsubmit=event=>{event.preventDefault();void commit();};
    const remove=form.querySelector('[data-remove]');
    if(remove)remove.onclick=()=>{if(confirm('¿Eliminar esta evaluación y sus escenarios?'))void commit(true);};
    preview(false);
    dialog.showModal();
  });
}
