import {placementPeriod,validatePlacementPeriod} from './report-period.js';
const brasiliaHour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'});
export function groupUpdateHours(items){
 const hours=Array.from({length:24},()=>({cost:0,revenue:0,days:new Set()}));
 for(const {delta,day,captured_at} of items){
  if(delta.status!=='ok'||!Number.isFinite(delta.cost)||!Number.isFinite(delta.revenue))continue;
  const start=Date.parse(delta.since),end=Date.parse(captured_at),duration=end-start;
  if(!Number.isFinite(duration)||duration<=0||duration>90*60000)continue;
  const bucket=hours[Number(brasiliaHour.format(start+duration/2))];
  bucket.days.add(day);bucket.cost+=delta.cost;bucket.revenue+=delta.revenue;
 }
 return hours.map(({cost,revenue,days},hour)=>{
  const profit=revenue-cost;
  return {hour,days:days.size,cost:days.size?cost:null,revenue:days.size?revenue:null,profit:days.size?profit:null,roi:cost>0?profit/cost:null};
 });
}
export function campaignUpdatesPanel({api}){
 const $=id=>document.getElementById(id),panel=$('campaign-updates'),disclosure=$('updates-disclosure'),start=$('updates-start'),end=$('updates-end'),preset=$('updates-preset'),form=$('updates-dates'),reload=$('updates-reload');let scope=null,key='',version=0,loaded='',loading=false;
 const money=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v),pct=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}).format(v);
 const stamp=v=>new Date(v).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const date=v=>v.split('-').reverse().join('/');
 function message(text){$('updates-message').textContent=text;}
 const view=$('updates-view'),help=$('updates-explanation'),originalHelp=help.textContent;
 let cached=null;
 view.onchange=()=>{
  help.textContent=view.value==='hour'?'Cada faixa soma as variações dos dias selecionados, usando o ponto médio entre coletas no horário de Brasília. Entram intervalos comparáveis de até 90 minutos. Um traço indica valor indisponível.':originalHelp;
  if(cached)paint(cached);
 };
 function clear(){cached=null;$('updates-hours').hidden=true;loaded='';$('updates-body').replaceChildren();$('updates-table').hidden=true;message('');}
 function paint(data){
  cached=data;
  const hourly=view.value==='hour';
  $('updates-hours').hidden=!hourly||!data.items.length;
  if(hourly&&data.items.length){
   $('updates-table').hidden=true;
   const days=(Date.parse(data.end)-Date.parse(data.start))/86400000+1;
   const rows=groupUpdateHours(data.items),label=h=>String(h).padStart(2,'0')+':00';
   $('updates-hours-body').replaceChildren(...rows.map(r=>{
    const row=document.createElement('tr');
    for(const value of [label(r.hour)+'–'+label(r.hour+1),money(r.cost),money(r.revenue),money(r.profit),pct(r.roi),r.days+' de '+days])row.insertCell().textContent=value;
    for(const [index,value] of [[3,r.profit],[4,r.roi]])if(value!=null)row.cells[index].className=value<0?'negative':'positive';
    return row;
   }));
   message('Acumulado de '+date(data.start)+' a '+date(data.end)+' · '+(data.site||'Campanha inteira')+' · '+rows.filter(r=>r.days).length+' faixas com dados comparáveis.');
   return;
  }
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
