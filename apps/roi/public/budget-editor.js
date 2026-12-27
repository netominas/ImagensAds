import {campaignTypeLabel} from './campaign-report.js';
export function defaultBudgetSchedule(now=new Date()){
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const tomorrow=new Date(day+'T12:00:00Z');
 tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
 return tomorrow.toISOString().slice(0,10)+'T06:00';
}
export function budgetEditor({api,onChanged,onOpen=()=>{},readOnly=false}){
 const $=id=>document.getElementById(id),dialog=$('budget-dialog'),form=$('budget-form');let current,quote,scope,busy=false,operation=null;
 const money=(micros,currency)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(Number(micros)/1e6);
 const values=new Map(),fetched=new Map(),pendingAccounts=new Set();
 function paint(){for(const badge of document.querySelectorAll('.campaign-type[data-type-account]')){const data=values.get(badge.dataset.typeAccount+':'+badge.dataset.typeCampaign);if(data?.campaign_type){badge.textContent=campaignTypeLabel(data.campaign_type);if(!badge.matches('a'))badge.title='Tipo de campanha no Google Ads: '+data.campaign_type;}}for(const button of document.querySelectorAll('.campaign-budget-button[data-budget-account]')){
  const data=values.get(button.dataset.budgetAccount+':'+button.dataset.budgetCampaign);
  if(data){const label=money(data.micros,data.currency)+(data.period==='DAILY'?'/dia':' total');button.textContent=(readOnly?'':'✎ ')+label;button.title=(readOnly?'Orçamento atual: ':'Alterar orçamento atual: ')+label+(data.shared?' · compartilhado':'')+(data.stale?' · última consulta falhou; valor salvo':'')+(data.updated?' · consultado em '+new Date(data.updated).toLocaleString('pt-BR'):'');button.setAttribute('aria-label',(readOnly?'Orçamento da campanha ':'Alterar orçamento da campanha ')+button.dataset.budgetCampaign+': '+label);}
  else{button.textContent=(readOnly?'':'✎ ')+(pendingAccounts.has(button.dataset.budgetAccount)?'…':'—');button.title=pendingAccounts.has(button.dataset.budgetAccount)?'Carregando orçamento atual':readOnly?'Orçamento indisponível.':'Orçamento indisponível. Clique para consultar e editar.';button.setAttribute('aria-label','Consultar orçamento da campanha '+button.dataset.budgetCampaign);}
 }}
 function rememberValue(data){for(const c of data.campaigns||[{id:data.campaign}])values.set(data.account+':'+c.id,{...values.get(data.account+':'+c.id),...data,campaign_type:c.type||(c.id===data.campaign?data.campaign_type:null)||values.get(data.account+':'+c.id)?.campaign_type||null,campaign:c.id,micros:data.next??data.micros,updated:new Date().toISOString(),stale:false});paint();}
 async function loadValues(){
  const accounts=[...new Set([...document.querySelectorAll('.campaign-budget-button[data-budget-account],.campaign-type[data-type-account]')].map(b=>b.dataset.budgetAccount||b.dataset.typeAccount))].filter(a=>!pendingAccounts.has(a)&&Date.now()-(fetched.get(a)||0)>=30*60000);if(!accounts.length){paint();return;}
  accounts.forEach(a=>pendingAccounts.add(a));paint();
  try{const data=await api('/campaign-budgets?'+new URLSearchParams({accounts:accounts.join(',')}));for(const item of data.items){const key=item.account+':'+item.campaign,old=values.get(key);if(!old?.updated||Date.parse(item.updated)>=Date.parse(old.updated))values.set(key,item);}for(const a of accounts){const times=data.items.filter(item=>item.account===a).map(item=>Date.parse(item.updated)).filter(Number.isFinite);fetched.set(a,(data.warnings||[]).some(w=>w.account===a)?Date.now()-29*60000:times.length?Math.min(...times):Date.now());}}
  catch{for(const a of accounts)fetched.set(a,Date.now()-29*60000);}
  finally{accounts.forEach(a=>pendingAccounts.delete(a));paint();}
 }
 function message(text){$('budget-message').textContent=text;}
 function lock(value){busy=value;for(const field of form.elements)field.disabled=value;$('budget-close').disabled=value;$('budget-confirm').disabled=value;$('budget-check').disabled=value;}
 function resetQuote(){quote=null;$('budget-review').hidden=true;$('budget-confirm').hidden=true;$('budget-shared').checked=false;}
 function remember(value){try{if(value)localStorage.setItem('roi-budget-pending',JSON.stringify(value));else localStorage.removeItem('roi-budget-pending');}catch{}}
 function pending(){try{return JSON.parse(localStorage.getItem('roi-budget-pending'));}catch{return null;}}
 async function completed(result){
  rememberValue(result);
  operation=null;remember(null);$('budget-review').hidden=true;$('budget-confirm').hidden=true;$('budget-check').hidden=true;form.hidden=true;
  $('budget-current').textContent=money(result.next,result.currency)+(result.period==='DAILY'?' por dia':' no total');message('Orçamento atualizado no Google Ads. A alteração foi registrada no histórico de '+result.campaigns.length+' campanha(s).');
  await onChanged(result);
 }
 async function check(){
  if(!operation)return;lock(true);message('Consultando o resultado do envio…');
  try{const result=await api('/budget-operation?id='+encodeURIComponent(operation));if(result.status==='DONE')await completed(result);else if(result.status==='FAILED'){remember(null);message(result.error||'A alteração não foi aplicada. Feche e reabra o ajuste.');$('budget-check').hidden=true;}else{message(result.error||'O envio ainda está em andamento. Consulte o resultado novamente.');$('budget-check').hidden=false;}}
  catch(error){message(error.message+' Use Consultar resultado antes de repetir qualquer ajuste.');$('budget-check').hidden=false;}
  finally{lock(false);}
 }
 const localTime=value=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
 function showSchedule(item){
  const status=$('budget-schedule-status'),cancel=$('budget-cancel-schedule');
  status.hidden=!item;cancel.hidden=item?.status!=='SCHEDULED';
  if(!item)return;
  const states={SCHEDULED:'Agendado',CANCELLED:'Cancelado',DONE:'Aplicado',FAILED:'Falhou',UNKNOWN:'Conferir no Google Ads',CHECKING:'Conferindo',SENDING:'Enviando'};
  status.textContent=(states[item.status]||item.status)+' · '+localTime(item.scheduledAt)+' (Brasília) · '+money(item.micros,item.currency)+' → '+money(item.next,item.currency)+(item.error?' · '+item.error:'');
  cancel.onclick=async()=>{
   if(busy)return;lock(true);
   try{showSchedule(await api('/budget-schedule-cancel',{id:item.id}));resetQuote();}
   catch(error){message(error.message);}
   finally{lock(false);}
  };
 }
 $('budget-when').onchange=()=>{
  resetQuote();const later=$('budget-when').value==='later';
  if(later&&!$('budget-date').value)$('budget-date').value=defaultBudgetSchedule();
  $('budget-date-label').hidden=!later;$('budget-date').required=later;
 };
 $('budget-date').oninput=resetQuote;
 async function open(account,campaign){
  if(readOnly||busy||dialog.open)return;onOpen();scope={account,campaign};current=null;operation=null;resetQuote();form.reset();showSchedule(null);$('budget-date-label').hidden=true;$('budget-date').required=false;form.hidden=true;$('budget-check').hidden=true;$('budget-current').textContent='Consultando…';$('budget-name').textContent='Campanha '+campaign;message('Carregando orçamento atual do Google Ads…');dialog.showModal();lock(true);
  try{
   current=await api('/budget?'+new URLSearchParams(scope));showSchedule(current.schedule);rememberValue(current);$('budget-name').textContent=current.name;$('budget-current').textContent=money(current.micros,current.currency)+(current.period==='DAILY'?' por dia':' no total');$('budget-currency').textContent='Moeda da conta: '+current.currency;
   const existing=pending();if(existing?.account===account&&(existing.campaign===campaign||current.campaigns.some(c=>c.id===existing.campaign))){operation=existing.id;$('budget-check').hidden=false;message('Há um envio anterior a conferir. Use Consultar resultado.');}
   else if(current.blocked)message('Há uma alteração em andamento ou com resultado incerto neste orçamento. Confira o Google Ads antes de novos ajustes.');
   else{form.hidden=false;message('Defina o novo valor ou o percentual de aumento.');}
  }catch(error){message(error.message);}
  finally{lock(false);}
 }
 $('budget-close').onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 $('budget-mode').onchange=()=>{resetQuote();$('budget-value').value='';$('budget-value-label').textContent=$('budget-mode').value==='increase_percent'?'Aumentar em (%)':'Novo orçamento ('+(current?.currency||'')+')';};
 $('budget-value').oninput=resetQuote;
 form.onsubmit=async event=>{
  event.preventDefault();if(busy||!current||!form.reportValidity())return;lock(true);resetQuote();message('Validando o ajuste no Google Ads…');
  try{
   const later=$('budget-when').value==='later';
   const when=later?Date.parse($('budget-date').value+':00-03:00'):null;
   if(later&&(!Number.isFinite(when)||when<=Date.now()))throw Error('Escolha um horário futuro de Brasília.');
   quote=await api('/budget-preview',{...scope,expected:current.micros,mode:$('budget-mode').value,value:$('budget-value').value.trim()});
   quote.scheduledAt=later?new Date(when).toISOString():null;
   $('budget-confirm').textContent=later?'Confirmar agendamento':'Confirmar e aplicar no Google Ads';
   $('budget-before').textContent=money(quote.micros,quote.currency);$('budget-after').textContent=money(quote.next,quote.currency);$('budget-affected').replaceChildren(...quote.campaigns.map(c=>{const li=document.createElement('li');li.textContent=c.name+' · '+c.id;return li;}));
   $('budget-shared-label').hidden=!quote.shared;$('budget-review-label').textContent=quote.shared?'Orçamento compartilhado: todas estas campanhas serão afetadas.':'Campanha que receberá o ajuste';$('budget-review').hidden=false;$('budget-confirm').hidden=false;message(later?'Aplicação única em '+localTime(quote.scheduledAt)+' (Brasília). Se o orçamento mudar ou o painel ficar indisponível por cinco minutos após esse horário, revise o ajuste.':'Confira os valores e confirme para aplicar no Google Ads.');
  }catch(error){message(error.message);}
  finally{lock(false);}
 };
 $('budget-confirm').onclick=async()=>{
  if(busy||!quote)return;if(quote.shared&&!$('budget-shared').checked){message('Marque a confirmação das campanhas que compartilham este orçamento.');return;}
  if(quote.scheduledAt){
   lock(true);
   try{
    const item=await api('/budget-schedule',{id:quote.id,scheduledAt:quote.scheduledAt,confirmShared:$('budget-shared').checked});
    showSchedule(item);resetQuote();form.hidden=true;message('Agendamento salvo. A execução ocorre mesmo com o painel fechado.');
   }catch(error){message(error.message);}
   finally{lock(false);}
   return;
  }
  operation=quote.id;remember({...scope,id:operation});lock(true);$('budget-confirm').hidden=true;message('Aplicando no Google Ads…');
  try{await completed(await api('/budget-apply',{id:operation,confirmShared:$('budget-shared').checked}));}
  catch(error){form.hidden=true;message(error.message+' Consulte o resultado antes de repetir o envio.');$('budget-check').hidden=false;}
  finally{lock(false);}
 };
 $('budget-check').onclick=()=>void check();
 function showBadge(slot,account,campaign){
  const badge=document.createElement(readOnly?'span':'button');
  badge.className='campaign-budget-button';
  Object.assign(badge.dataset,{budgetAccount:account,budgetCampaign:campaign});
  if(!readOnly){
   badge.type='button';
   badge.setAttribute('aria-haspopup','dialog');
   badge.setAttribute('aria-controls','budget-dialog');
   badge.onclick=()=>void open(account,campaign);
  }
  slot.replaceChildren(badge);
  paint();
 }
 return {open,showBadge,bind(){if(!readOnly)document.querySelectorAll('[data-budget-account]').forEach(button=>button.onclick=()=>void open(button.dataset.budgetAccount,button.dataset.budgetCampaign));void loadValues();}};
}
