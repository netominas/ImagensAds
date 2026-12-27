import {placementGridPanel} from './placement-grid.js';
import {bindReportPeriod,placementPeriod,validatePlacementPeriod} from './report-period.js';
import {stickyReportHeader} from './sticky-report.js';
export function placementsPanel({api,readOnly=false,canExclude=false,onExcluded}){
 const $=id=>document.getElementById(id),panel=$('placements-panel'),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:2}).format(v),pct=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(v),date=v=>v?.split('-').reverse().join('/')||'';
 const status={deductions_pending:'Descontos pendentes',matched:'Vinculado',cost_only:'Sem receita vinculada',revenue_only:'Sem custo identificado',timezone:'Fusos diferentes',incomplete:'Coleta pendente',ambiguous_campaign:'Campanha ambígua',revenue_overlap:'Receita divergente',unmapped_type:'Formato ainda não conciliado'};
 const columns=[['placement','Placement'],['clicks','Cliques Ads'],['cost','Custo'],['revenue','Receita'],['profit','Lucro'],['roi','ROI %'],['ecpm','eCPM'],['pmr','PMR'],['cpc','CPC GAM'],['conversion_rate','Conversão'],['cost_per_conversion','Custo/Conv'],['ads_cpc','CPC Ads']];
 let context=null,key='',version=0,timer=null,busy=false,data=null,sort='cost',direction=-1,exportRows=[],ownPeriod=false;
 const grid=placementGridPanel({api,readOnly});$('placements-grid').onclick=()=>{if(context)grid.open({...context,name:document.getElementById('campaign-detail-name').textContent});};
 stickyReportHeader(panel);$('placements-refresh').textContent=readOnly?'Recarregar placements':'Atualizar placements';
 function message(text){$('placements-message').textContent=text;}
 function filtered(){const q=$('placements-search').value.trim().toLocaleLowerCase('pt-BR'),filter=$('placements-filter').value;return (data?.rows||[]).filter(r=>!q||r.placement.toLocaleLowerCase('pt-BR').includes(q)).filter(r=>filter==='all'||(filter==='matched'?r.comparable:!r.comparable)).sort((a,b)=>{const x=a[sort],y=b[sort];if(x==null)return y==null?0:1;if(y==null)return -1;return (typeof x==='string'?x.localeCompare(y,'pt-BR'):x-y)*direction;});}
 const detail=$('placement-detail'),detailForm=$('placement-detail-period'),fields=detailForm.elements;
 const detailColumns=[...columns.slice(1),['impressions','Impressões Ads'],['gross_revenue','Receita bruta'],['revenue_share','Revenue Share'],['company_tax','Imposto']];
 let detailKey=null,detailVersion=0;
 bindReportPeriod(detailForm,fields.preset);
 $('placement-detail-close').onclick=()=>detail.close();
 detail.addEventListener('close',()=>{detailVersion++;detailKey=null;});
 detailForm.onsubmit=async event=>{
  event.preventDefault();
  const current=++detailVersion,body=$('placement-detail-body'),feedback=$('placement-detail-message');
  body.replaceChildren();
  try{
   const range=validatePlacementPeriod(fields.start.value,fields.end.value);
   feedback.textContent='Carregando dados do canal…';
   const report=await api('/placement-detail?'+new URLSearchParams({...context,...range,key:detailKey}));
   if(current!==detailVersion||!detail.open)return;
   const add=(label,row,state)=>{
    const tr=body.insertRow(),heading=document.createElement('th');heading.scope='row';heading.textContent=label;tr.append(heading);
    tr.insertCell().textContent=status[row?.status]||state;
    for(const [key] of detailColumns){
     const cell=tr.insertCell(),value=row?.[key];
     cell.textContent=value==null?'—':['clicks','impressions'].includes(key)?String(value):['roi','pmr','conversion_rate'].includes(key)?pct(value):money(value);
     if(value!=null&&['profit','roi'].includes(key))cell.className=value<0?'negative':'positive';
    }
   };
   add('Total do período',report.total,'Sem dados do canal');
   for(const day of report.days)add(date(day.date),day.row,day.stale?'Falha na atualização':!day.complete?'Coleta pendente':'Sem registro');
   feedback.textContent=[...(report.end===report.today?['O dia de hoje é parcial.']:[]),...report.warnings].join(' ');
  }catch(error){if(current===detailVersion)feedback.textContent=error.message;}
 };
 function openDetail(row){
  detailKey=row.key;
  $('placement-detail-name').textContent=row.placement;
  $('placement-detail-campaign').textContent=$('campaign-detail-name').textContent+' · Todos os sites da campanha';
  $('placement-detail-head').innerHTML='<tr>'+['Data','Situação',...detailColumns.map(c=>c[1])].map(label=>'<th scope="col">'+label+'</th>').join('')+'</tr>';
  fields.start.value=context.start;fields.end.value=context.end;fields.preset.value=$('placements-preset').value;
  fields.start.max=fields.end.max=placementPeriod('today').end;
  detail.showModal();detailForm.requestSubmit();
 }
 const dialog=$('placement-exclusion-dialog'),hostInput=$('placement-exclusion-host'),submit=$('placement-exclusion-submit');
 let selection=null,sending=false;
 function exclusionAction(row){
  if(!canExclude||!row.exclusion_targets?.length)return '';
  const allConfirmed=row.exclusion_targets.every(t=>t.confirmed);
  return '<button type="button" class="campaign-budget-button" data-exclude-key="'+esc(row.key)+'">'+(allConfirmed?'Revisar exclusão':'Excluir canal')+'</button>';
 }
 $('placements-body').addEventListener('click',event=>{
  const channel=event.target.closest('[data-detail-key]');
  if(channel){const row=data?.rows.find(r=>r.key===channel.dataset.detailKey);if(row)openDetail(row);return;}
  const button=event.target.closest('[data-exclude-key]');
  if(!button||!context||sending)return;
  const row=data?.rows.find(r=>r.key===button.dataset.excludeKey);
  if(!row?.exclusion_targets?.length)return;
  openExclusion(context,row);
 });
 function openExclusion(scope,row,group=null){
  if(!canExclude||sending||dialog.open||!row.exclusion_targets?.length)return;
  selection={scope:{...scope},group};
  $('placement-exclusion-title').textContent=group?'Excluir canal deste grupo':'Excluir canal da campanha';
  $('placement-exclusion-scope').textContent=(group?'A exclusão vale somente para este grupo.':'A exclusão vale para todos os grupos desta campanha.')+' Excluir um domínio pode bloquear também seus subdomínios e páginas.';
  $('placement-exclusion-campaign').textContent=$('campaign-detail-name').textContent+' · ID '+scope.campaign+(group?' · Grupo '+group.name+' (ID '+scope.adgroup+')':'');
  hostInput.replaceChildren(...row.exclusion_targets.map(t=>new Option(t.host+(t.confirmed?' · exclusão registrada':''),t.host)));
  if(hostInput.options.length>1)hostInput.add(new Option('Selecione o endereço','',true,true),0);
  $('placement-exclusion-message').textContent='';
  submit.disabled=!hostInput.value;
  dialog.showModal();
 }
 hostInput.onchange=()=>{submit.disabled=!hostInput.value;};
 $('placement-exclusion-cancel').onclick=()=>dialog.close();
 $('placement-exclusion-form').onsubmit=async event=>{
  event.preventDefault();
  if(!selection||sending||!hostInput.value)return;
  const current=version,host=hostInput.value,{scope,group}=selection;
  sending=true;hostInput.disabled=true;submit.disabled=true;
  $('placement-exclusion-message').textContent='Conferindo a exclusão no Google Ads…';
  try{
   const result=await api(group?'/adgroup-revenue/exclude':'/placements/exclude',{...scope,host});
   if(current===version){
    if(group){dialog.close();group.done(host,result);}
    else{
    for(const row of data?.rows||[])for(const t of row.exclusion_targets||[])if(t.host===host)t.confirmed=true;
    render();dialog.close();message(host+(result.alreadyExcluded?' já estava excluído desta campanha.':' excluído desta campanha.'));
    }
   }
  }catch(error){if(current===version)$('placement-exclusion-message').textContent=error.message;return;}
  finally{sending=false;hostInput.disabled=false;submit.disabled=!hostInput.value;}
  if(current===version)await onExcluded?.();
 };
 function render(){
  const rows=filtered();exportRows=rows;$('placements-count').textContent=data?.rows.length||0;$('placements-showing').textContent=rows.length+' placements';$('placements-period').textContent=(context?date(context.start)+' a '+date(context.end):'')+(data?.deductions?.enabled?' · Descontos ativos · receita após Revenue Share e imposto configurados':'');$('placements-export').disabled=!rows.length;
  $('placements-head').innerHTML='<tr>'+columns.map(([k,label])=>'<th scope="col" aria-sort="'+(sort===k?(direction===1?'ascending':'descending'):'none')+'"><button type="button" data-placement-sort="'+k+'">'+label+(sort===k?(direction===1?' ↑':' ↓'):'')+'</button></th>').join('')+'</tr>';
  $('placements-head').querySelectorAll('[data-placement-sort]').forEach(b=>b.onclick=()=>{if(sort===b.dataset.placementSort)direction*=-1;else{sort=b.dataset.placementSort;direction=sort==='placement'?1:-1;}render();});
  $('placements-body').innerHTML=rows.length?rows.map(r=>'<tr><td><button type="button" class="text-link" data-detail-key="'+esc(r.key)+'">'+esc(r.placement)+'</button><small>'+esc(status[r.status]||r.status)+' · '+esc(({WEBSITE:'Site',MOBILE_APPLICATION:'Aplicativo',YOUTUBE_CHANNEL:'Canal YouTube',YOUTUBE_VIDEO:'Vídeo YouTube'})[r.type]||r.type)+'</small>'+exclusionAction(r)+'</td>'+columns.slice(1).map(([k])=>'<td class="'+(['profit','roi'].includes(k)&&r[k]!=null?(r[k]<0?'negative':'positive'):'')+'">'+(k==='clicks'?(r.clicks??'—'):['roi','pmr','conversion_rate'].includes(k)?pct(r[k]):money(r[k]))+'</td>').join('')+'</tr>').join(''):'<tr><td class="empty" colspan="12">'+(data?.job?.status==='running'?'Importando placements em segundo plano…':data?.complete?'Nenhum placement para este período ou filtro.':'Os dados de placements ainda não foram importados para este período.')+'</td></tr>';
  const notice=$('placements-today-notice'),day=data?.current_day;
  notice.hidden=!day;
  notice.textContent=day?'O ROI de hoje ('+date(day.date)+') é parcial. '+(day.undetailed_cost==null?'Aguardando dados para calcular o custo de hoje sem detalhamento por canal.':'Custo da campanha de hoje ainda sem detalhamento por canal: '+money(day.undetailed_cost)+'.'):'';
  const t=data?.totals||{};$('placements-summary').innerHTML=[['Custo vinculado',money(t.cost)],['Receita vinculada',money(t.revenue)],['Lucro dos canais vinculados',money(t.profit)],['ROI dos canais vinculados',pct(t.roi)]].map(([label,value])=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>').join('');
  const c=data?.coverage;const coverage=$('placements-cost-coverage');coverage.hidden=!c;coverage.textContent=c?`Resultado parcial de ${c.matched} de ${c.placements} placements. Custo total da campanha (todos os sites): ${money(c.campaign_cost)} · Custo incluído no ROI: ${money(c.roi_cost)} · Custo fora do cálculo de ROI: ${money(c.outside_roi_cost)}. Do custo fora do cálculo, ${money(c.unmatched_detail_cost)} está detalhado sem conciliação e ${money(c.cost_difference)} corresponde à diferença entre o total da campanha e o detalhamento. Lucro e ROI acima se referem somente aos canais vinculados; não representam o resultado total da campanha.`:'';$('placements-coverage').textContent=c?`${c.matched} de ${c.placements} placements com ROI calculado. Custo total da campanha: ${money(c.campaign_cost)}. Custo detalhado por placement: ${money(c.detail_cost)}. Diferença sem rateio: ${money(c.cost_difference)}. Receita bruta identificada por utm_content: ${money(c.tracked_revenue)}. Atualizado: ${data.updated_at?new Date(data.updated_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'aguardando coleta'}.`:'';
  $('placements-sources').replaceChildren(...(data?.sources||[]).map(source=>{const li=document.createElement('li');li.textContent=source.name+' · '+(source.error|| (source.complete?'Coleta disponível':'Período ainda não importado'));return li;}));
 }
 function controls(){$('placements-refresh').disabled=busy||data?.job?.status==='running';}
 function schedule(delay=4000){clearTimeout(timer);if(context)timer=setTimeout(()=>void load(),delay);}
 async function load(){if(!context||busy)return;const current=version,scope={...context};busy=true;controls();try{
  const response=await api('/placements?'+new URLSearchParams(scope));if(current!==version)return;data=response;render();message(data.job?.status==='running'?'Atualizando placements e receita em segundo plano…':(data.warnings||[]).join(' '));
  if(data.job?.status==='running')schedule();
 }catch(e){if(current===version){message(e.message);}}finally{if(current===version){busy=false;controls();}}
 }
 $('placements-refresh').onclick=async()=>{if(!context||busy)return;if(readOnly){void load();return;}const current=version,scope={...context};busy=true;controls();try{await api('/placements/refresh',scope);if(current!==version)return;message('Atualizando placements e receita em segundo plano…');schedule();}catch(e){if(current===version)message(e.message);}finally{if(current===version){busy=false;controls();}}};
 function dateInputs(scope){
  const today=placementPeriod('today').end;$('placements-start').max=today;$('placements-end').max=today;
  if(!scope)return;$('placements-start').value=scope.start;$('placements-end').value=scope.end;
  $('placements-preset').value=['today','yesterday','7','14'].find(p=>{const range=placementPeriod(p);return range.start===scope.start&&range.end===scope.end;})||'custom';
 }
 function changeContext(scope){if(detail.open)detail.close();if(dialog.open)dialog.close();selection=null;context=scope?{...scope}:null;version++;clearTimeout(timer);data=null;busy=false;message('');render();controls();if(scope)void load();}
 function applyDates(){if(!context)return;try{const range=validatePlacementPeriod($('placements-start').value,$('placements-end').value);ownPeriod=true;dateInputs(range);changeContext({...context,...range});}catch(e){message(e.message);}}
 $('placements-dates').onsubmit=event=>{event.preventDefault();applyDates();};
 $('placements-preset').onchange=()=>{const preset=$('placements-preset').value;if(preset==='custom'){$('placements-start').focus();return;}dateInputs(placementPeriod(preset));applyDates();};
 for(const id of ['placements-start','placements-end'])$(id).oninput=()=>{$('placements-preset').value='custom';};
 $('placements-search').oninput=render;$('placements-filter').onchange=render;
 $('placements-export').onclick=()=>{if(!exportRows.length)return;const safe=value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"',records=[columns.map(c=>c[1]),...exportRows.map(r=>columns.map(([k])=>r[k]))],blob=new Blob(['\ufeff'+records.map(r=>r.map(safe).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='roi-placements-'+context.campaign+'-'+context.start+'-'+context.end+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return {openGroup:openExclusion,refresh:()=>context&&!busy?load():Promise.resolve(),show(scope){
  panel.hidden=!scope;const next=scope?JSON.stringify(scope):'';if(next===key)return;key=next;
  const sameCampaign=scope&&context&&scope.account===context.account&&scope.campaign===context.campaign;
  // Parent refreshes must not overwrite a period chosen inside this block.
  if(sameCampaign&&ownPeriod)return;
  if(!sameCampaign){grid.close();$('placements-disclosure').open=false;}
  ownPeriod=false;sort='cost';direction=-1;$('placements-search').value='';$('placements-filter').value='all';dateInputs(scope);changeContext(scope);
 }};
}
