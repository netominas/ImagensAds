import {cpaIndicator} from './campaign-bidding.js';
export function cpaEditor({api,onChanged,onOpen=()=>{},readOnly=false}){
 const $=id=>document.getElementById(id),dialog=$('cpa-dialog'),form=$('cpa-form');let current,quote,scope,busy=false,operation=null;
 const money=(micros,currency)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency,maximumFractionDigits:6}).format(Number(micros)/1e6);
 const currentAmount=data=>data.micros==null?'Sem CPA desejado':money(data.micros,data.currency);
 const values=new Map(),fetched=new Set();
 function paint(){
  for(const badge of document.querySelectorAll('[data-cpa-account]')){
   const data=values.get(badge.dataset.cpaAccount+':'+badge.dataset.cpaCampaign);
   if(!data||data.checked_at<badge.dataset.cpaChecked)return;
   const holder=document.createElement('div');holder.innerHTML=cpaIndicator(data,{valueOnly:badge.classList.contains('campaign-cpa-value'),account:badge.dataset.cpaAccount,campaign:badge.dataset.cpaCampaign,readOnly});
   if(holder.firstElementChild)badge.replaceWith(holder.firstElementChild);
  }
  for(const button of document.querySelectorAll('[data-quick-roi-account]')){const data=values.get(button.dataset.quickRoiAccount+':'+button.dataset.quickRoiCampaign);if(data){let old;try{old=JSON.parse(button.dataset.quickRoiBidding||'null');}catch{}if(!old||data.checked_at>=old.checked_at)button.dataset.quickRoiBidding=JSON.stringify(data);}}
 }
 function rememberValue(data){const bidding={type:data.next?(data.nextType??data.type):data.type,target_cpa:data.next||data.micros?Number(data.next??data.micros)/1e6:null,currency:data.currency,portfolio:data.shared,checked_at:new Date().toISOString()};for(const c of data.campaigns)values.set(data.account+':'+c.id,bidding);paint();}
 async function loadValues(){const accounts=[...new Set([...document.querySelectorAll('[data-cpa-account]')].map(b=>b.dataset.cpaAccount))].filter(a=>!fetched.has(a));if(!accounts.length)return;accounts.forEach(a=>fetched.add(a));try{const data=await api('/campaign-cpas?'+new URLSearchParams({accounts:accounts.join(',')}));for(const item of data.items){const key=item.account+':'+item.campaign,old=values.get(key);if(!old||old.checked_at<item.bidding.checked_at)values.set(key,item.bidding);}paint();}catch{accounts.forEach(a=>fetched.delete(a));}}
 function message(text){$('cpa-message').textContent=text;}
 function lock(value){busy=value;for(const field of form.elements)field.disabled=value;$('cpa-close').disabled=value;$('cpa-confirm').disabled=value;$('cpa-check').disabled=value;}
 function resetQuote(){quote=null;$('cpa-review').hidden=true;$('cpa-confirm').hidden=true;$('cpa-shared').checked=false;}
 function remember(value){try{if(value)localStorage.setItem('roi-cpa-pending',JSON.stringify(value));else localStorage.removeItem('roi-cpa-pending');}catch{}}
 function pending(){try{return JSON.parse(localStorage.getItem('roi-cpa-pending'));}catch{return null;}}
 async function completed(result){
  rememberValue(result);
  operation=null;remember(null);$('cpa-review').hidden=true;$('cpa-confirm').hidden=true;$('cpa-check').hidden=true;form.hidden=true;
  $('cpa-current').textContent=money(result.next,result.currency);message('CPA alvo atualizado no Google Ads. A alteração foi registrada no histórico de '+result.campaigns.length+' campanha(s).');
  await onChanged(result);
 }
 async function check(){
  if(!operation)return;lock(true);message('Consultando o resultado do envio…');
  try{const result=await api('/cpa-operation?id='+encodeURIComponent(operation));if(result.status==='DONE')await completed(result);else if(result.status==='FAILED'){remember(null);message(result.error||'A alteração não foi aplicada. Feche e reabra o ajuste.');$('cpa-check').hidden=true;}else{message(result.error||'O envio ainda está em andamento. Consulte o resultado novamente.');$('cpa-check').hidden=false;}}
  catch(error){message(error.message+' Use Consultar resultado antes de repetir qualquer ajuste.');$('cpa-check').hidden=false;}
  finally{lock(false);}
 }
 async function open(account,campaign){
  if(readOnly||busy||dialog.open)return;onOpen();scope={account,campaign};current=null;operation=null;resetQuote();form.reset();form.hidden=true;$('cpa-check').hidden=true;$('cpa-current').textContent='Consultando…';$('cpa-name').textContent='Campanha '+campaign;message('Carregando CPA alvo atual do Google Ads…');dialog.showModal();lock(true);
  try{
   current=await api('/cpa?'+new URLSearchParams(scope));rememberValue(current);$('cpa-name').textContent=current.name;$('cpa-current').textContent=currentAmount(current);$('cpa-currency').textContent='Moeda da conta: '+current.currency;
   const existing=pending();if(existing?.account===account&&(existing.campaign===campaign||current.campaigns.some(c=>c.id===existing.campaign))){operation=existing.id;$('cpa-check').hidden=false;message('Há um envio anterior a conferir. Use Consultar resultado.');}
   else if(current.blocked)message('Há uma alteração em andamento ou com resultado incerto neste CPA alvo. Confira o Google Ads antes de novos ajustes.');
   else{form.hidden=false;message('Defina o novo CPA desejado.');}
  }catch(error){message(error.message);}
  finally{lock(false);}
 }
 $('cpa-close').onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 $('cpa-value').oninput=resetQuote;
 form.onsubmit=async event=>{
  event.preventDefault();if(busy||!current||!form.reportValidity())return;lock(true);resetQuote();message('Validando o ajuste no Google Ads…');
  try{
   quote=await api('/cpa-preview',{...scope,expected:current.micros,mode:'amount',value:$('cpa-value').value.trim()});
   $('cpa-before').textContent=currentAmount(quote);$('cpa-after').textContent=money(quote.next,quote.currency);$('cpa-affected').replaceChildren(...quote.campaigns.map(c=>{const li=document.createElement('li');li.textContent=c.name+' · '+c.id;return li;}));
   $('cpa-shared-label').hidden=!quote.shared;$('cpa-review-label').textContent=quote.shared?'Estratégia compartilhada: o CPA alvo de todas estas campanhas será alterado.':'Campanha que receberá o ajuste';$('cpa-review').hidden=false;$('cpa-confirm').hidden=false;message(quote.micros===null?(quote.nextType!==quote.type?'Ao confirmar, o Google Ads mudará a estratégia de Maximizar conversões para CPA desejado.':'Ao confirmar, o Google Ads ativará o CPA desejado em Maximizar conversões.'):'Confira os valores e confirme para aplicar no Google Ads.');
  }catch(error){message(error.message);}
  finally{lock(false);}
 };
 $('cpa-confirm').onclick=async()=>{
  if(busy||!quote)return;if(quote.shared&&!$('cpa-shared').checked){message('Marque a confirmação das campanhas que compartilham este CPA alvo.');return;}
  operation=quote.id;remember({...scope,id:operation});lock(true);$('cpa-confirm').hidden=true;message('Aplicando no Google Ads…');
  try{await completed(await api('/cpa-apply',{id:operation,confirmShared:$('cpa-shared').checked}));}
  catch(error){form.hidden=true;message(error.message+' Consulte o resultado antes de repetir o envio.');$('cpa-check').hidden=false;}
  finally{lock(false);}
 };
 $('cpa-check').onclick=()=>void check();
 document.addEventListener('click',event=>{const button=event.target.closest('[data-cpa-account]');if(!readOnly&&button?.tagName==='BUTTON'){event.preventDefault();void open(button.dataset.cpaAccount,button.dataset.cpaCampaign);}});
 return {open,bind(){paint();void loadValues();}};
}
