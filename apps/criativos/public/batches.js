import {composePrompt} from './core.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={pending:'Na fila',running:'Gerando',done:'Concluído',error:'Falhou',cancelled:'Interrompido',cancelling:'Interrompendo',interrupted:'Interrompido pelo servidor'};
const active=s=>['running','cancelling'].includes(s);
const zip=(id,mode='ready')=>`/apps/criativos/api/data/batches/${id}/download?mode=${mode}`;
const token=()=>[...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
const read=k=>{try{return JSON.parse(sessionStorage.getItem(k));}catch{return null;}};
const write=(k,v)=>{try{v==null?sessionStorage.removeItem(k):sessionStorage.setItem(k,JSON.stringify(v));}catch{}};
export function mountBatches(){
 document.head.insertAdjacentHTML('beforeend','<link rel="stylesheet" href="/apps/criativos/batches.css">');
 document.querySelector('nav').insertAdjacentHTML('beforeend','<button class="nav-item" data-page="batches"><span>▦</span> Lotes de imagens</button>');
 document.querySelector('#generation-form .panel-heading').insertAdjacentHTML('afterend',`<div class="batch-mode"><label for="generation-mode">Modo de geração</label><select id="generation-mode"><option value="single">Um prompt</option><option value="batch">Em lote · vários prompts e variações</option></select></div>`);
 $('generation-branding').insertAdjacentHTML('beforebegin',`<fieldset id="batch-builder" hidden><legend>Prompts e variações do lote</legend><p class="hint">Selecione os prompts desejados. Repita uma linha para variar cenário, cores, público ou outro detalhe do mesmo prompt.</p><div id="batch-rows"></div><button type="button" id="batch-add" class="button light">+ Adicionar outra combinação</button><p id="batch-estimate" class="batch-estimate" role="status"></p><p class="hint">Até 10 combinações e 40 imagens por lote. Cada imagem utiliza os créditos da API selecionada.</p></fieldset>`);
 $('results').insertAdjacentHTML('beforebegin',`<section id="batch-progress" class="batch-progress" hidden><h3 id="batch-title"></h3><p id="batch-status" role="status" aria-live="polite"></p><progress id="batch-meter" max="1" value="0" aria-label="Progresso do lote"></progress><div class="batch-actions"><button id="batch-cancel" type="button" class="button light" hidden>Interromper pendentes</button><button id="batch-resume" type="button" class="button light">Atualizar acompanhamento</button><a id="batch-zip" class="button primary" hidden>↓ Baixar lote em ZIP</a><a id="batch-originals" class="button light" hidden>Baixar originais</a></div><p class="hint">O ZIP pronto usa o tamanho escolhido e a logo salva em cada imagem. O recorte é centralizado; confira no editor se o criativo tiver textos próximos às bordas.</p><details><summary>Etapas e falhas do lote</summary><div id="batch-items"></div></details></section>`);
 document.querySelector('main').insertAdjacentHTML('beforeend',`<section id="page-batches" class="page" hidden><div class="page-heading"><div><div class="eyebrow">SUA FILA DE CRIATIVOS</div><h1>Lotes de imagens</h1><p>Acompanhe os lotes e baixe as imagens prontas de uma só vez.</p></div><button id="batch-history-refresh" class="button light">Atualizar</button></div><div id="batch-history" class="batch-history"></div><div class="batch-actions"><button id="batch-prev" class="button light">← Anteriores</button><span id="batch-pages"></span><button id="batch-next" class="button light">Próximos →</button></div></section>`);
}
export function initBatches({api,toast,page,templates,onBusy,onResults,onEdit,isBusy}){
 let rows=templates().slice(0,10).map(t=>({key:crypto.randomUUID(),templateId:t.id,selected:false,count:4,detail:''})),activeId=null,selected=null,epoch=0,offset=0;
 const guard=fn=>async(...args)=>{try{await fn(...args);}catch(e){toast(e.message);}};
 const isMode=()=>$('generation-mode').value==='batch';
 function estimate(){const chosen=rows.filter(r=>r.selected),total=chosen.reduce((s,r)=>s+Number(r.count||0),0);$('batch-estimate').textContent=`${chosen.length} combinações × suas quantidades = ${total} imagens`;
  if(!isBusy())$('generate').textContent=isMode()?`✦ Gerar lote (${total} imagens)`:'✦ Gerar criativos →';$('batch-add').disabled=rows.length>=10;
 }
 function renderRows(){
  const all=templates();$('batch-rows').innerHTML=rows.map((r,index)=>`<div class="batch-row"><label class="checkbox-label"><input type="checkbox" data-batch-check="${r.key}" ${r.selected?'checked':''}> Usar combinação ${index+1}</label><div class="batch-row-fields"><label>Prompt<select data-batch-template="${r.key}">${all.map(t=>`<option value="${esc(t.id)}" ${t.id===r.templateId?'selected':''}>${esc(t.name)}</option>`).join('')}</select></label><label>Imagens<input type="number" data-batch-count="${r.key}" min="1" max="4" value="${r.count}"></label></div><label>Detalhe desta combinação <span class="optional">opcional</span><textarea data-batch-detail="${r.key}" maxlength="2000" rows="2" placeholder="Ex.: fundo azul; cenário externo; pessoa de 40 anos…">${esc(r.detail)}</textarea></label><div class="batch-actions"><button type="button" class="text-button" data-batch-duplicate="${r.key}">Duplicar para variar</button><button type="button" class="text-button" data-batch-remove="${r.key}">Remover</button></div></div>`).join('');
  for(const [attr,field,event] of [['check','selected','change'],['template','templateId','change'],['count','count','input'],['detail','detail','input']])document.querySelectorAll(`[data-batch-${attr}]`).forEach(el=>el.addEventListener(event,()=>{const r=rows.find(r=>r.key===el.dataset['batch'+attr[0].toUpperCase()+attr.slice(1)]);r[field]=attr==='check'?el.checked:attr==='count'?Number(el.value):el.value;estimate();}));
  document.querySelectorAll('[data-batch-duplicate]').forEach(el=>el.onclick=()=>{if(rows.length>=10)return toast('Use até 10 combinações por lote.');const old=rows.find(r=>r.key===el.dataset.batchDuplicate);rows.push({...old,key:crypto.randomUUID(),selected:true});renderRows();});
  document.querySelectorAll('[data-batch-remove]').forEach(el=>el.onclick=()=>{rows=rows.filter(r=>r.key!==el.dataset.batchRemove);renderRows();});estimate();
 }
 function updateTemplates(){const all=templates();rows=rows.map(r=>all.some(t=>t.id===r.templateId)?r:{...r,templateId:all[0]?.id,selected:false});for(const t of all)if(rows.length<10&&!rows.some(r=>r.templateId===t.id))rows.push({key:crypto.randomUUID(),templateId:t.id,selected:false,count:4,detail:''});renderRows();}
 function mode(){const enabled=isMode();$('batch-builder').hidden=!enabled;$('preset').disabled=enabled;document.querySelector('.quantity-row').hidden=enabled;document.querySelector('.quantity-row').previousElementSibling.hidden=enabled;estimate();}
 $('generation-mode').onchange=mode;$('batch-add').onclick=()=>{if(rows.length>=10)return;rows.push({key:crypto.randomUUID(),templateId:$('preset').value||templates()[0].id,selected:true,count:4,detail:''});renderRows();};
 async function history(){const d=await api('batches?offset='+offset);$('batch-history').innerHTML=d.items.map(b=>`<article class="panel batch-history-card"><span class="badge">${esc(labels[b.status]||b.status)}</span><h3>${esc(b.theme)}</h3><p>${b.ready} de ${b.total} prontas · ${b.failed} falhas · ${esc(b.provider)} · ${new Date(b.created).toLocaleString('pt-BR')}</p><div class="batch-actions"><button class="button light" data-batch-open="${b.id}">Abrir lote</button>${b.ready?`<a class="button primary" href="${zip(b.id)}">↓ Baixar ZIP</a><a class="button light" href="${zip(b.id,'original')}">Originais</a>`:''}</div></article>`).join('')||'<p>Nenhum lote criado. Selecione o modo Em lote em Gerar criativos.</p>';
  $('batch-pages').textContent=`${d.total?offset+1:0}–${Math.min(offset+20,d.total)} de ${d.total}`;$('batch-prev').disabled=offset===0;$('batch-next').disabled=offset+20>=d.total;
  document.querySelectorAll('[data-batch-open]').forEach(b=>b.onclick=guard(async()=>{if((isBusy()&&!activeId)||(activeId&&activeId!==b.dataset.batchOpen))return toast('Aguarde ou interrompa o lote atual antes de abrir outro.');await open(b.dataset.batchOpen);page('generator');}));return d;
 }
 async function display(b){
  selected=b;$('batch-progress').hidden=false;$('batch-title').textContent=b.theme;
  const ready=b.items.filter(i=>i.status==='done').length,failed=b.items.filter(i=>i.status==='error').length,settled=b.items.filter(i=>!['pending','running'].includes(i.status)).length;
  $('batch-status').textContent=`${labels[b.status]||b.status} · ${ready} de ${b.items.length} imagens prontas · ${failed} falhas${b.status==='cancelling'?' · A imagem já enviada à IA será concluída; as pendentes serão interrompidas.':''}`;
  $('batch-meter').max=b.items.length;$('batch-meter').value=settled;$('batch-cancel').hidden=!active(b.status);$('batch-cancel').disabled=b.status==='cancelling';
  for(const id of ['batch-zip','batch-originals'])$(id).hidden=!ready;$('batch-zip').href=zip(b.id);$('batch-originals').href=zip(b.id,'original');
  $('batch-items').innerHTML=b.items.map((i,index)=>`<div class="batch-item"><strong>${index+1}. ${esc(i.promptName)}</strong>${i.detail?`<p>${esc(i.detail)}</p>`:''}<span>${esc(labels[i.status]||i.status)}</span>${i.error?`<p class="batch-error">${esc(i.error)}</p>`:''}${i.status==='done'?` <button class="text-button" data-batch-edit="${i.imageId}">Editar imagem</button>`:''}</div>`).join('');document.querySelectorAll('[data-batch-edit]').forEach(button=>button.onclick=guard(()=>onEdit(button.dataset.batchEdit)));
  await onResults(b.id);
 }
 async function open(id){
  const ticket=++epoch;const b=await api('batches/'+id);if(ticket!==epoch)return;activeId=active(b.status)?id:null;onBusy(Boolean(activeId));write('creative-last-batch',id);await display(b);
  if(activeId)void poll(id,ticket);else estimate();
 }
 async function poll(id,ticket){
  try{while(ticket===epoch){await new Promise(r=>setTimeout(r,3000));const b=await api('batches/'+id);if(ticket!==epoch)return;await display(b);if(!active(b.status)){activeId=null;onBusy(false);estimate();await history();return;}}}
  catch{if(ticket===epoch)$('batch-status').textContent='Acompanhamento interrompido. O lote continua no servidor. Clique em Atualizar acompanhamento para consultar, sem iniciar outra geração.';}
 }
 async function submit(common){
  if(activeId){await open(activeId);return;}
  const chosen=rows.filter(r=>r.selected);if(!chosen.length)throw Error('Selecione pelo menos um prompt para o lote.');if(chosen.length>10)throw Error('Use até 10 combinações.');
  if(chosen.some(r=>!Number.isInteger(r.count)||r.count<1||r.count>4))throw Error('Escolha de 1 a 4 imagens por combinação.');
  const pending=read('creative-pending-batch');
  const body=pending||{id:token(),theme:common.theme,provider:common.provider,model:common.model,width:common.width,height:common.height,branding:common.branding,rows:chosen.map(r=>{const t=templates().find(t=>t.id===r.templateId);if(!t)throw Error('Um prompt foi removido. Revise o lote.');return {promptName:t.name,detail:r.detail.trim(),count:r.count,prompt:composePrompt(t.prompt,common.theme,[common.extra,r.detail.trim()].filter(Boolean).join('\n'),common.width,common.height,common.allowText)};})};
  write('creative-pending-batch',body);onBusy(true);
  try{const response=await api('batches','POST',body);write('creative-pending-batch',null);await open(response.id);await history();}
  catch(e){if((e.status>=400&&e.status<500)||e.status===507)write('creative-pending-batch',null);onBusy(false);estimate();throw e;}
 }
 $('batch-cancel').onclick=guard(async()=>{if(!selected)return;await api('batches/'+selected.id+'/cancel','POST');await open(selected.id);});$('batch-resume').onclick=guard(async()=>{if(selected)await open(selected.id);});
 $('batch-history-refresh').onclick=guard(history);$('batch-prev').onclick=guard(async()=>{offset=Math.max(0,offset-20);await history();});$('batch-next').onclick=guard(async()=>{offset+=20;await history();});renderRows();mode();
 const ready=(async()=>{try{const h=await history(),id=h.items.find(b=>active(b.status))?.id||read('creative-last-batch');if(id&&!isBusy())await open(id);}catch(e){toast('Não foi possível carregar os lotes: '+e.message);}})();
 return {isMode,hasActive:()=>Boolean(activeId),submit,updateTemplates,ready};
}
