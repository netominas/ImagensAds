import {placementPeriod,validatePlacementPeriod} from './report-period.js';
export function campaignUpdatesPanel({api}){
 const $=id=>document.getElementById(id),panel=$('campaign-updates'),disclosure=$('updates-disclosure'),start=$('updates-start'),end=$('updates-end'),preset=$('updates-preset'),form=$('updates-dates'),reload=$('updates-reload');let scope=null,key='',version=0,loaded='',loading=false;
 const money=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v),pct=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}).format(v);
 const stamp=v=>new Date(v).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const date=v=>v.split('-').reverse().join('/');
 function message(text){$('updates-message').textContent=text;}
 function clear(){loaded='';$('updates-body').replaceChildren();$('updates-table').hidden=true;message('');}
 function paint(data){
  const body=$('updates-body');body.replaceChildren();
  for(const item of data.items){
   const row=document.createElement('tr'),time=row.insertCell();time.textContent=date(item.day)+' · '+stamp(item.captured_at);time.title='Google Ads: '+stamp(item.ads_at)+' · Ad Manager: '+stamp(item.gam_at);const mode=document.createElement('small');mode.textContent=item.mode==='manual'?'Manual':'Agendada';time.append(mode);
   for(const [key,format] of [['cost',money],['revenue',money],['profit',money],['roi',pct],['cost_per_conversion',money],['ecpm',money]]){const c=row.insertCell();c.textContent=format(item[key]);if((key==='profit'||key==='roi')&&item[key]!=null)c.className=item[key]<0?'negative':'positive';}
   for(const [key,format] of [['cost',money],['revenue',money],['profit',money],['roi',pct]]){const c=row.insertCell();c.textContent=format(item.delta[key]);if((key==='profit'||key==='roi')&&item.delta[key]!=null)c.className=item.delta[key]<0?'negative':'positive';}
   const note=row.insertCell(),notes=[];
   if(item.delta.status==='first')notes.push('Primeira coleta do dia');
   else if(item.delta.status==='basis_changed')notes.push('Base de cálculo alterada; nova referência');
   else if(item.delta.status==='incomplete')notes.push('Comparação indisponível: dados pendentes');
   else{notes.push('Desde '+stamp(item.delta.since));if(item.delta.status==='revision')notes.push('Revisão dos valores importados');}
   if(!item.comparable)notes.push('Lucro e ROI aguardam conciliação');if(item.provisional_fx)notes.push('Câmbio provisório');note.textContent=notes.join(' · ');body.append(row);
  }
  $('updates-table').hidden=!data.items.length;
  message(data.items.length?data.items.length+' atualização(ões) de '+date(data.start)+' a '+date(data.end)+' · '+new Set(data.items.map(item=>item.day)).size+' dia(s) com registros'+(data.site?' · '+data.site:' · Campanha inteira')+'. Valores em BRL. Custo/Conv e eCPM aparecem nas coletas salvas após a inclusão dessas métricas; eCPM permanece bruto.':data.days.length?'Sem coletas salvas neste período. Há registros em: '+data.days.slice(0,8).map(date).join(', ')+'.':'O histórico começa após a implantação deste recurso. Aguarde uma coleta completa de Google Ads + Ad Manager. Não há recuperação das atualizações anteriores.');
 }
 async function load(){
  if(!scope||!disclosure.open||!form.reportValidity())return;let range;try{range=validatePlacementPeriod(start.value,end.value);}catch(error){message(error.message.replace('para os placements','para o histórico'));return;}const token=++version,request={account:scope.account,campaign:scope.campaign,site:scope.site,...range};loading=true;reload.disabled=true;clear();message('Carregando histórico salvo…');
  try{const data=await api('/campaign-updates?'+new URLSearchParams(request));if(token!==version)return;loaded=JSON.stringify(request);paint(data);}catch(error){if(token===version)message(error.message);}finally{if(token===version){loading=false;reload.disabled=false;}}
 }
 function setDates(range){start.value=range.start;end.value=range.end;}
 function period(value){if(value!=='30')return placementPeriod(value);const range=placementPeriod('today'),first=new Date(range.end+'T12:00:00Z');first.setUTCDate(first.getUTCDate()-29);return {start:first.toISOString().slice(0,10),end:range.end};}
 disclosure.addEventListener('toggle',()=>{if(disclosure.open&&!loaded&&!loading)void load();});reload.onclick=()=>void load();
 form.onsubmit=event=>{event.preventDefault();void load();};
 preset.onchange=()=>{if(preset.value==='custom'){start.focus();return;}setDates(period(preset.value));void load();};
 for(const input of [start,end])input.oninput=()=>{preset.value='custom';};
 return {show(context){
  panel.hidden=!context;const next=context?JSON.stringify([context.account,context.campaign,context.site]):'',changed=next!==key,revision=context?.revision!==scope?.revision;
  scope=context;key=next;if(changed){version++;loading=false;reload.disabled=false;clear();disclosure.open=false;const today=period('today').end;start.max=today;end.max=today;const selected=context?.day||today;setDates({start:selected,end:selected});preset.value=selected===today?'today':selected===period('yesterday').start?'yesterday':'custom';}
  else if(context&&revision&&disclosure.open)void load();
 }};
}
