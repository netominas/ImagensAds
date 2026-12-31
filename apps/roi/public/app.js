import {campaignBell} from './campaign-bell.js';
import {campaignPricingPanel} from './campaign-pricing.js';
import {campaignUpdatesPanel} from './campaign-updates.js';
import {adgroupRevenuePanel} from './adgroup-revenue.js';
import {healthPanel} from './health.js';
import {sourceSelector} from './source-selector.js';
import {campaignDetailCpa,cpaIndicator,latestCampaignBidding} from './campaign-bidding.js';
import {campaignQuickROI} from './campaign-quick-roi.js';
import {roiGridPanel} from './roi-grid.js';
import {placementsPanel} from './placements.js';
import {campaignAnalysisPanel} from './campaign-analysis.js';
import {stickyReportHeader} from './sticky-report.js';
import {reportPeriod,previousMonth,placementPeriod} from './report-period.js';
import {paymentPanel} from './payments.js';
import {recentChanges,changesOnDate} from './recent-changes.js';
import {cpaEditor} from './cpa-editor.js';
import {budgetEditor} from './budget-editor.js';
import {campaignChangePanel,quickCampaignChange} from './campaign-changes.js';
import {adsMetrics} from './ads-metrics.js';
import {gamMetrics} from './gam-metrics.js';
import {campaignRows,dailyReport,campaignTypeLabel,siteDailyReport,campaignDateInfo,compareCampaignDates} from './campaign-report.js';
import {requireAccess,secureFetch} from '/access.js';
const viewer=await requireAccess();if(!viewer)throw Error('Sessão necessária.');
campaignBell(api);
const readOnly=viewer.role==='reader';document.body.classList.toggle('readonly',readOnly);document.querySelector('.users-nav').hidden=readOnly;document.querySelector('.script-report-nav').hidden=readOnly;document.querySelector('.automations-nav').hidden=readOnly;document.querySelector('.imports-nav').hidden=viewer.role!=='admin';document.querySelector('.settings-nav').hidden=readOnly;document.querySelector('.health-nav').hidden=viewer.role!=='admin';document.querySelector('.push-nav').hidden=viewer.role!=='admin';document.querySelector('.whatsapp-nav').hidden=viewer.role!=='admin'&&!viewer.whatsapp_sites?.length;
window.addEventListener('storage',e=>{if(e.key==='adstudio-logout')location.replace('/login');});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sidebarKey='roi-sidebar-hidden';
function setSidebarHidden(hidden,persist=false){document.body.classList.toggle('sidebar-hidden',hidden);$('roi-sidebar').hidden=hidden;$('sidebar-toggle').setAttribute('aria-expanded',String(!hidden));$('sidebar-collapse')?.setAttribute('aria-expanded',String(!hidden));const label=hidden?'Mostrar menu lateral':'Esconder menu lateral';$('sidebar-toggle').setAttribute('aria-label',label);$('sidebar-toggle').title=label;if(hidden)$('campaign-nav').open=false;if(persist&&!phoneLayout.matches)try{localStorage.setItem(sidebarKey,hidden?'true':'false');}catch{}}
const phoneLayout=matchMedia('(max-width: 700px)');
function restoreSidebar(){
 let hidden=phoneLayout.matches;
 if(!hidden)try{hidden=localStorage.getItem(sidebarKey)==='true';}catch{}
 setSidebarHidden(hidden);
}
restoreSidebar();
phoneLayout.addEventListener('change',restoreSidebar);
if('serviceWorker' in navigator)navigator.serviceWorker.register('/apps/roi/sw.js').catch(()=>{});

$('sidebar-toggle').onclick=()=>setSidebarHidden(!document.body.classList.contains('sidebar-hidden'),true);
if($('sidebar-collapse'))$('sidebar-collapse').onclick=()=>{setSidebarHidden(true,true);$('sidebar-toggle').focus();};
addEventListener('storage',event=>{if(event.key===sidebarKey&&!phoneLayout.matches)setSidebarHidden(event.newValue==='true');});
const state={view:'campaigns',searchOpen:false,catalog:null,run:null,busy:false,sort:'cost',direction:-1,exportRows:[],messages:[],archive:false,requestToken:0,loading:false,watching:null,readTimer:null};
const metricTitles={campaign_date:'Data de criação confirmada; quando indisponível, usa a data de início. Datas no fuso da conta Google Ads.',ads_cpc:'CPC médio Google Ads · ponderado pelos cliques, em BRL',conversion_rate:'Taxa de conversão Google Ads · ponderada pelas interações elegíveis',cost_per_conversion:'Custo por conversão Google Ads · em BRL, ponderado pelas conversões',ecpm:'eCPM Ad Exchange · receita por mil impressões, em BRL',cpc:'CPC Ad Exchange · valor ganho por clique, em BRL',pmr:'Taxa de correspondência programática: respostas programáticas ÷ solicitações elegíveis'};
const metricMoney=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:4}).format(v);
const deductionTitle=r=>state.run?.result?.deductions?.enabled?' title="'+esc('Receita GAM bruta: '+money(r.gross_revenue)+' · Revenue Share: '+money(r.revenue_share)+' · Imposto: '+money(r.company_tax))+'"':'';
const adsCells=r=>'<td>'+pct(r.conversion_rate)+'</td><td>'+money(r.cost_per_conversion)+'</td><td>'+metricMoney(r.ads_cpc)+'</td>';
const campaignMetricCells=r=>'<td>'+money(r.ecpm)+'</td><td>'+pct(r.pmr)+'</td><td>'+metricMoney(r.cpc)+'</td>'+adsCells(r);
const gamCells=r=>'<td>'+money(r.ecpm)+'</td><td>'+metricMoney(r.cpc)+'</td><td>'+pct(r.pmr)+'</td>';
const money=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v),pct=v=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}).format(v),pretty=id=>String(id||'').replace(/^(\d{3})(\d{3})(\d{4})$/,'$1-$2-$3');
const selectValues=id=>[...$(id).selectedOptions].map(o=>o.value),iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
async function api(path,body,method='POST'){const r=await secureFetch('/apps/roi/api'+path,body?{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();if(!r.ok)throw Error(data.error||'Falha na consulta.');return data;}
stickyReportHeader($('report-panel'));
const paymentsUI=paymentPanel({api});
const healthUI=healthPanel({api});
const analysisPanel=campaignAnalysisPanel({api,readOnly});
const updatesUI=campaignUpdatesPanel({api});
const placementsUI=placementsPanel({api,readOnly,canExclude:viewer.role==='admin',onExcluded:async()=>{recentUI.invalidate();await changePanel.refresh();}});
const adgroupsUI=adgroupRevenuePanel({api,readOnly,openExclusion:viewer.role==='admin'?placementsUI.openGroup:null});
const sourceChoices=Object.fromEntries(['accounts','networks'].map(id=>[id,sourceSelector({select:$(id),list:$(id+'-choices'),search:$(id+'-search'),count:$(id+'-count'),activityFilter:id==='accounts'?$('accounts-activity-filter'):null,onVerify:id==='accounts'?verifyAccountActivity:null})]));
const utilityView=()=>['networks','payments','settings','health'].includes(state.view);
const recentUI=recentChanges({api});
const quickROI=campaignQuickROI({api,money,pct,recentUI,readOnly,showBudget:(...args)=>budgetsUI.showBadge(...args),onOpen:()=>recentUI.close()});
let dayChanges={account:'',campaign:'',items:[]};
const changePanel=campaignChangePanel({api,onSaved:()=>recentUI.invalidate(),onLoaded:data=>{dayChanges=data;recentUI.seed(data);if(state.view==='campaign'&&state.account===data.account&&state.campaign===data.campaign)renderDailyTable();}});
const pricingUI=campaignPricingPanel({api,readOnly,onSaved:async()=>{recentUI.invalidate();await changePanel.refresh();}});
const quickChangeUI=quickCampaignChange({api,readOnly,onOpen:()=>{recentUI.close();quickROI.close();},onSaved:()=>recentUI.invalidate()});
const cpasUI=cpaEditor({api,readOnly,onOpen:()=>{recentUI.close();quickROI.close();},onChanged:async()=>{recentUI.invalidate();if(state.view==='campaign')await changePanel.refresh();}});
const budgetsUI=budgetEditor({api,readOnly,onOpen:()=>quickROI.close(),onChanged:async()=>{recentUI.invalidate();if(state.view==='campaign')await changePanel.refresh();}});
const infoButton=r=>`<button type="button" class="campaign-info-button" data-recent-account="${esc(r.account)}" data-recent-campaign="${esc(r.campaign)}" data-recent-name="${esc(r.name)}" aria-label="Alterações recentes de ${esc(r.name)}" aria-haspopup="dialog" aria-expanded="false" aria-controls="recent-changes-card"><span aria-hidden="true">i</span></button>`;
const budgetButton=r=>`<${readOnly?'span':'button type="button"'} class="campaign-budget-button" data-budget-account="${esc(r.account)}" data-budget-campaign="${esc(r.campaign)}" title="Orçamento da campanha">…</${readOnly?'span':'button'}>`;
const noteButton=r=>readOnly?'':`<button type="button" class="campaign-note-button" data-note-account="${esc(r.account)}" data-note-campaign="${esc(r.campaign)}" data-note-name="${esc(r.name)}" title="Adicionar alteração" aria-label="Adicionar alteração em ${esc(r.name)}" aria-haspopup="dialog" aria-controls="quick-change-dialog"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M15.5 4.5l4 4M10 14l1-4L18 3a2.8 2.8 0 0 1 4 4l-7 7-4 1z"/></svg></button>`;
const gridUI=roiGridPanel({api,readOnly,finalURLCell,infoButton,recentUI});
function fxDaysToRefresh(){
 const report=state.run?.result;
 return [...(report?.missing_fx_days||[]),...(report?.cached_fx_days||[])].sort();
}
function showReportNotices(messages) {
 const unique = [...new Set(messages)];
 const section = $('report-notices');
 section.hidden = unique.length === 0;
 if (section.hidden) section.open = false;
 $('report-notice-count').textContent = unique.length ? `(${unique.length})` : '';
 $('notice').textContent = unique.join('\n');
 const days=fxDaysToRefresh();
 $('refresh-fx').hidden=viewer.role!=='admin'||state.view==='networks'||state.archive||!days.length;
 const manual=$('manual-fx'),select=$('manual-fx-day');
 manual.hidden=$('refresh-fx').hidden;
 if(manual.hidden){manual.open=false;$('manual-fx-form').reset();return;}
 const selected=select.value;
 select.replaceChildren(...days.map(day=>new Option(day.split('-').reverse().join('/'),day)));
 if(days.includes(selected))select.value=selected;
}
function notices(){if(state.view==='networks'){showReportNotices(state.messages);return;}const messages=[...state.messages,...(state.run?.result?.warnings||[])];if(state.run?.result?.rows?.some(r=>!Array.isArray(r.gam_original)))messages.unshift('Sincronize para carregar eCPM, CPC e PMR. Este relatório foi salvo antes da inclusão dessas métricas.');if(state.run?.result?.rows?.some(r=>!Array.isArray(r.ads_original)))messages.unshift('Sincronize para carregar Taxa de conversão e Custo por conversão do Google Ads.');if(state.archive&&scopeChanged())messages.unshift('Este é um relatório histórico. Selecione Dados atuais para consultar o banco com outros filtros.');if(!state.archive&&state.run&&scopeChanged()&&!state.loading)messages.unshift('Os filtros diferem do período exibido. Confira as datas e as fontes selecionadas.');if(state.run?.result?.partial)messages.unshift(state.archive?'Coleta incompleta neste relatório histórico. Selecione Dados atuais para consultar o banco.':'Há fontes com dias pendentes. Os registros completos mantêm lucro e ROI; os demais aguardam cobertura e conciliação. Consulte os avisos e a cobertura das fontes.');showReportNotices(messages);}
function scopeChanged(){if(!state.run)return false;const c=state.run.config;return $('start').value!==c.start||$('end').value!==c.end||JSON.stringify(selectValues('accounts').sort())!==JSON.stringify([...c.accounts].sort())||JSON.stringify(selectValues('networks').sort())!==JSON.stringify([...c.networks].sort());}
function dates(){const preset=$('period').value;if(preset==='custom')return;if(preset==='14'){const range=placementPeriod('14');$('start').value=range.start;$('end').value=range.end;return;}if(preset==='last_month'){const range=previousMonth();$('start').value=range.start;$('end').value=range.end;return;}const end=new Date();if(!['today','7'].includes(preset))end.setDate(end.getDate()-1);const start=new Date(end);if(preset==='month')start.setDate(1);else if(!['today','yesterday'].includes(preset))start.setDate(end.getDate()-Number(preset)+1);$('start').value=iso(start);$('end').value=iso(end);}
function busy(value){state.busy=value;$('sync').disabled=value||!state.catalog;$('progress').hidden=!value;}
function campaignPath(selected=''){return '/apps/roi/'+(selected?'?'+new URLSearchParams({site:selected}):'');}
const dailyView=()=>['campaign','site-daily'].includes(state.view);
function siteReportPath(selected=''){
 const params=new URLSearchParams();
 if(selected){params.set('site',selected);params.set('view','daily');}
 if($('start').value&&$('end').value){params.set('start',$('start').value);params.set('end',$('end').value);}
 if(state.archive&&state.run)params.set('run',state.run.id);
 return '/apps/roi/sites'+(params.size?'?'+params:'');
}
function openReportLink(event){
 if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
 event.preventDefault();
 $('search').value='';$('match-filter').value='all';$('day-result').value='all';
 navigate(event.currentTarget.getAttribute('href'));
 window.scrollTo({top:0,behavior:'auto'});
}
function siteCell(site){
 const label='Abrir relatório diário de '+site;
 return `<button type="button" class="site-button" data-site="${esc(site)}"><strong>${esc(site)}</strong></button>
 <small class="site-row-actions"><a class="text-link" data-site="${esc(site)}" href="${esc(campaignPath(site))}">Abrir campanhas ↗</a>
 <a class="campaign-url-link" data-site-daily href="${esc(siteReportPath(site))}" aria-label="${esc(label)}" title="${esc(label)}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18M8 16v-4m5 4V8m5 8V5"/></svg></a></small>`;
}
function applySiteFromURL(){const selected=new URL(location.href).searchParams.get('site')||'';if(selected&&![...$('site').options].some(o=>o.value===selected)){const option=new Option(selected+(state.run?' (sem dados neste relatório)':''),selected);option.dataset.unavailable='true';$('site').add(option);}$('site').value=selected;}
function openSiteCampaigns(selected){$('search').value='';$('match-filter').value='all';state.sort='cost';state.direction=-1;navigate(campaignPath(selected));window.scrollTo({top:0,behavior:'auto'});if(matchMedia('(max-width:980px)').matches)$('campaign-nav').open=false;}
function renderCampaignNav(){const selected=$('site').value,isCampaign=['campaigns','campaign'].includes(state.view),options=[...$('site').options].filter(o=>o.value),result=state.run?.result;
 const counts=new Map(options.map(o=>[o.value,(result?.rows||[]).filter(r=>matchesSite(r,o.value)).length]));options.sort((a,b)=>counts.get(b.value)-counts.get(a.value)||a.value.localeCompare(b.value,'pt-BR'));
 $('campaign-menu').classList.toggle('selected',isCampaign);
 $('campaign-sites').innerHTML='<p class="campaign-sites-heading">Campanhas por site</p><a href="/apps/roi/" data-campaign-site=""'+(isCampaign&&!selected?' class="selected" aria-current="page"':'')+'><span class="site-label">Todas as campanhas</span></a>'+options.map(o=>{const count=counts.get(o.value)||0,active=isCampaign&&selected===o.value;return '<a href="'+esc(campaignPath(o.value))+'" data-campaign-site="'+esc(o.value)+'" aria-label="Campanhas de '+esc(o.value)+'" title="'+esc(o.textContent)+'"'+(active?' class="selected" aria-current="page"':'')+'><span class="site-label">'+esc(o.value)+'</span><small>'+count+'</small></a>';}).join('')+(options.length?'':'<p>Os sites aparecem após sincronizar um relatório.</p>');
 $('campaign-sites').querySelectorAll('[data-campaign-site]').forEach(a=>a.onclick=e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();openSiteCampaigns(a.dataset.campaignSite);});
 if(isCampaign&&matchMedia('(min-width:981px)').matches)$('campaign-nav').open=true;
}
function applyPeriodFromURL(){const period=reportPeriod(new URL(location.href));$('period').value=period.preset;$('start').value=period.start;$('end').value=period.end;}
function navigationReport(){clearTimeout(state.readTimer);++state.requestToken;state.loading=false;applyPeriodFromURL();const archived=new URL(location.href).searchParams.get('run');if(!archived){state.archive=false;$('history').value='database';}readView();if(archived&&state.run?.id===archived){showRun(state.run,true);return;}render();if(!archived&&!utilityView()&&state.catalog&&(!state.run||scopeChanged()||(!state.archive&&!state.run.database)))void loadDatabase();}
function navigate(path){history.pushState(null,'',path);navigationReport();}
function readView(){applySiteFromURL();const params=new URL(location.href).searchParams;state.campaign=params.get('campaign')||'';state.account=params.get('account')||'';const oldView=state.view;state.view=location.pathname.endsWith('/saude')?'health':location.pathname.endsWith('/configuracoes')?'settings':location.pathname.endsWith('/pagamentos')?'payments':location.pathname.endsWith('/redes')?'networks':location.pathname.endsWith('/sites')?'sites':location.pathname.endsWith('/vinculos')?'links':'campaigns';if(state.view==='campaigns'&&state.campaign&&state.account)state.view='campaign';if(state.view==='sites'&&params.get('site')&&params.get('view')==='daily')state.view='site-daily';if(oldView!==state.view){state.sort=dailyView()?'date':'cost';state.direction=dailyView()?1:-1;}const titles={health:['Saúde das campanhas','Saúde das campanhas','Regras de negócio e análises manuais de desempenho.'],settings:['Configurações','Configurações do ROI','Contas e redes incluídas nas coletas e relatórios.'],payments:['Contas e pagamentos','Contas e pagamentos','Perfis de pagamento das contas conectadas.'],networks:['Redes GAM','Redes Google Ad Manager','Conexões disponíveis e fontes de receita do ROI.'],campaigns:['Por campanha','Cada campanha,<br><span>seu resultado.</span>','Custos, receita e retorno. Uma visão conectada do seu negócio.'],sites:['Por sites','Uma visão ampla.<br><span>Site por site.</span>','Descubra onde seu investimento encontra o melhor retorno.'],'site-daily':['Por sites','Desempenho diário do site','Campanhas conciliadas por dia.'],links:['Conciliação','Números conectados.<br><span>Decisões confiáveis.</span>','Resolva UTMs sem vínculo e mantenha clareza sobre cada receita.']};$('campaign-search-panel').hidden=state.view!=='campaigns'||!state.searchOpen;const t=state.view==='campaign'?['Campanha','Relatório da campanha','Resultados diários da campanha.']:titles[state.view];$('breadcrumb').textContent=t[0];$('page-title').innerHTML=t[1];$('page-description').textContent=t[2];document.title=t[0]+' · ROI AK Workspace';const activeView=state.view==='site-daily'?'sites':state.view;document.querySelectorAll('[data-view]').forEach(a=>{a.classList.toggle('selected',a.dataset.view===activeView);a.setAttribute('aria-label',({health:'Saúde das campanhas',settings:'Configurações',campaigns:'Por campanha',sites:'Por sites',links:'Conciliação',payments:'Contas e pagamentos',networks:'Redes GAM'})[a.dataset.view]);if(a.dataset.view===activeView)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});$('links-panel').hidden=state.view!=='links';$('report-panel').hidden=['links','networks','payments','settings','health'].includes(state.view);$('export').hidden=['links','networks','payments','settings','health'].includes(state.view);$('search').placeholder=state.view==='sites'?'Buscar site':'Buscar nome da campanha';const selected=$('site').value;if(state.view==='campaigns'&&selected){$('breadcrumb').textContent='Campanhas · '+selected;$('page-title').innerHTML='Campanhas de<br><span>'+esc(selected)+'</span>';$('page-description').textContent='Custo, receita e ROI das campanhas deste site no relatório selecionado.';document.title=selected+' · Campanhas · ROI AK Workspace';}}
const statuses=r=>r.ambiguous?'UTM ambígua':r.missing_fx?'Câmbio pendente':r.timezone_mismatch?'Fusos diferentes':r.status==='matched'?'Confirmado':'Sem receita vinculada';
const matchesSite=(r,selected=$('site').value)=>!selected||(selected==='Sem site identificado'?(!r.site||r.site===selected):r.site===selected);
function rowsFiltered(){const result=state.run?.result;if(!result)return [];const selected=$('site').value,q=$('search').value.trim().toLocaleLowerCase('pt-BR'),filter=$('match-filter').value;let rows;
 if(state.view==='sites')rows=result.sites.filter(r=>matchesSite(r,selected)).filter(r=>!q||r.site.toLocaleLowerCase('pt-BR').includes(q)).filter(r=>filter==='all'||(filter==='matched'?!r.pending:r.pending));
 else rows=result.rows.filter(r=>matchesSite(r,selected)).filter(r=>!q||[r.name,r.campaign,r.account,r.site,...r.utms,...(r.final_urls||[])].join(' ').toLocaleLowerCase('pt-BR').includes(q)).filter(r=>filter==='all'||(filter==='matched'?r.comparable:!r.comparable));
 return rows.sort((a,b)=>{if(state.sort==='campaign_date')return compareCampaignDates(a,b,state.direction);const x=a[state.sort],y=b[state.sort];if(x==null)return y==null?0:1;if(y==null)return -1;return(typeof x==='string'?x.localeCompare(y,'pt-BR'):x-y)*state.direction;});}
function visibleCampaigns(){const site=$('site').value;return(state.run?.result?.rows||[]).filter(r=>matchesSite(r,site)&&r.comparable);}
function renderMetrics(){if(state.view==='campaign'){renderCampaignMetrics();return;}const siteDetail=state.view==='site-daily',rows=siteDetail&&scopeChanged()?[]:visibleCampaigns(),has=rows.length>0,cost=rows.reduce((s,r)=>s+r.cost,0),revenue=rows.reduce((s,r)=>s+r.revenue,0),profit=revenue-cost;
 $('k-cost').textContent=has?money(cost):'—';$('k-revenue').textContent=has?money(revenue):'—';$('k-profit').textContent=has?money(profit):'—';$('k-roi').textContent=has&&cost>0?pct(profit/cost):'—';for(const id of ['k-profit','k-roi'])$(id).className=has?(profit<0?'negative':'positive'):'';
 const all=(state.run?.result?.rows||[]).filter(r=>matchesSite(r)),pending=(state.run?.result?.pending||[]).filter(r=>matchesSite(r)),pendingCost=all.filter(r=>!r.comparable).reduce((s,r)=>s+r.cost,0),pendingRevenue=pending.reduce((s,r)=>s+(r.revenue_brl||0),0);
 $('coverage-title').textContent=state.run?`${rows.length} de ${all.length} vínculos confirmados`:'Aguardando conciliação';$('coverage-bar').style.width=(all.length?rows.length/all.length*100:0)+'%';$('coverage-copy').textContent='Os indicadores mostram somente os vínculos confirmados. Valores com pendências ficam fora do lucro e do ROI.';$('pending-cost').textContent=state.run&&!all.some(r=>r.cost_fx_missing)?money(pendingCost):'—';$('pending-revenue').textContent=state.run&&!pending.some(r=>r.revenue_brl===null)?money(pendingRevenue):'—';
 const quotes=Object.values(state.run?.result?.rates||{});$('fx-label').textContent=quotes.some(quote=>quote.cached)?'PTAX provisória · última disponível':quotes.length?'PTAX venda · por dia':'Sem conversão USD no relatório';drawChart(rows);
}
function drawChart(rows){const result=state.run?.result;if(!result||!rows.length){$('chart').textContent='Confirme os vínculos para visualizar a evolução.';return;}const points=new Map(),convert=r=>r.currency==='BRL'?r.amount:r.currency==='USD'&&result.rates[r.date]?r.amount*result.rates[r.date].rate:0;
 for(const r of rows){for(const [kind,entries]of [['cost',r.cost_original],['revenue',r.revenue_original]])for(const e of entries){if(!points.has(e.date))points.set(e.date,{date:e.date,cost:0,revenue:0});points.get(e.date)[kind]+=convert(e);}}
 const data=[...points.values()].sort((a,b)=>a.date.localeCompare(b.date)),max=Math.max(1,...data.flatMap(p=>[p.cost,p.revenue])),min=Math.min(0,...data.flatMap(p=>[p.cost,p.revenue])),x=i=>42+i*500/Math.max(1,data.length-1),y=v=>132-(v-min)/(max-min)*112;
 const line=key=>data.map((p,i)=>(i?'L':'M')+x(i).toFixed(2)+','+y(p[key]).toFixed(2)).join(' '),label=d=>d.slice(8,10)+'/'+d.slice(5,7);
 $('chart').innerHTML=`<svg viewBox="0 0 560 164" role="img" aria-label="Evolução diária do custo e receita vinculados"><path d="M42,20H542 M42,76H542 M42,132H542" stroke="#f0f1f5" fill="none"/><text x="0" y="24" font-size="8" fill="#a8b0b8">${esc(new Intl.NumberFormat('pt-BR',{notation:'compact'}).format(max))}</text><text x="7" y="136" font-size="8" fill="#a8b0b8">${esc(min.toFixed(0))}</text><path d="${line('cost')}" fill="none" stroke="#a7b1b7" stroke-width="2"/><path d="${line('revenue')}" fill="none" stroke="#3b82f6" stroke-width="2.5"/>${data.map((p,i)=>`<circle cx="${x(i)}" cy="${y(p.revenue)}" r="3" fill="#3b82f6"><title>${esc(p.date)} · Custo ${esc(money(p.cost))} · Receita ${esc(money(p.revenue))}</title></circle>`).join('')}<text x="42" y="157" font-size="9" fill="#9ca6af">${label(data[0].date)}</text><text x="542" y="157" text-anchor="end" font-size="9" fill="#9ca6af">${label(data.at(-1).date)}</text></svg>`;
}
function detailPath(row){const params=new URLSearchParams({account:row.account,campaign:row.campaign});if($('site').value||row.site)params.set('site',$('site').value||row.site);if(state.archive&&state.run)params.set('run',state.run.id);return '/apps/roi/?'+params;}
function selectedCampaignRows(){return campaignRows(state.run?.result,{account:state.account,campaign:state.campaign,site:$('site').value});}
function bindCampaignLinks(){document.querySelectorAll('[data-campaign-report]').forEach(a=>a.onclick=openReportLink);}
function renderCampaignDetail(){
 const detail=state.view==='campaign',siteDetail=state.view==='site-daily';$('site').closest('.site-control').hidden=dailyView();const controls=document.querySelector('.controls');controls.classList.toggle('campaign-controls',dailyView());controls.classList.toggle('campaign-list-controls',state.view==='campaigns');changePanel.show(detail?{account:state.account,campaign:state.campaign}:null);pricingUI.show(detail?{account:state.account,campaign:state.campaign}:null);analysisPanel.show(detail?{account:state.account,campaign:state.campaign}:null);document.querySelector('.metrics').setAttribute('aria-label',detail?'Resultados da campanha no filtro selecionado':'Resultados dos vínculos confirmados');for(const [id,label]of [['k-cost',detail?'Custo':'Custo vinculado'],['k-revenue',detail?'Receita AdX':'Receita vinculada']])$(id).previousElementSibling.firstChild.textContent=label+' ';$('campaign-detail').hidden=!detail;$('day-result').hidden=!detail;$('search').hidden=detail;document.querySelector('.coverage-strip').hidden=detail||utilityView();const connections=utilityView();if(connections)$('campaign-nav').open=false;$('networks-panel').hidden=state.view!=='networks';$('payments-panel').hidden=state.view!=='payments';for(const selector of ['.controls','.report-meta','.metrics','.chart-card','.methodology'])document.querySelector(selector).hidden=connections;$('settings-panel').hidden=state.view!=='settings';
 $('site-detail').hidden=!siteDetail;
 if(siteDetail){
  const site=$('site').value;
  $('site-detail-name').textContent=site;
  $('page-title').textContent='Desempenho diário de '+site;
  $('breadcrumb').textContent='Por sites · '+site;
  $('site-detail-back').href=siteReportPath();
  document.title=site+' · Desempenho diário · ROI AK Workspace';
 }
 updatesUI.show(detail?{account:state.account,campaign:state.campaign,site:$('site').value,day:state.run?.end||$('end').value,revision:state.run?.result?.revision}:null);
 const placementRows=detail?selectedCampaignRows():[];adgroupsUI.show(detail&&placementRows.some(r=>['DISPLAY','DEMAND_GEN'].includes(r.campaign_type))&&state.run?{account:state.account,campaign:state.campaign,start:state.run.start,end:state.run.end}:null);placementsUI.show(detail&&placementRows.some(r=>['DISPLAY','DEMAND_GEN'].includes(r.campaign_type))&&state.run?{account:state.account,campaign:state.campaign,start:state.run.start,end:state.run.end}:null);
 if(!detail)return;
 const rows=selectedCampaignRows(),name=rows[0]?.name||'Campanha '+state.campaign;
 $('campaign-budget').onclick=()=>void budgetsUI.open(state.account,state.campaign);$('campaign-budget').dataset.budgetAccount=state.account;$('campaign-budget').dataset.budgetCampaign=state.campaign;$('campaign-detail-name').textContent=name;$('campaign-detail-name').title=name;const siteLabel=$('site').value||rows[0]?.site||'',urls=finalURLTargets({final_urls:rows.flatMap(row=>row.final_urls||[])});
 const siteLinks=urls.map((u,i)=>'<a class="campaign-page-link" href="'+esc(u.href)+'" target="_blank" rel="noopener noreferrer" title="'+esc(u.href)+'" aria-label="Abrir página da campanha: '+esc(u.href)+'">'+esc(siteLabel&&siteLabel!=='Sem site identificado'?siteLabel:u.hostname)+(urls.length>1?' ('+(i+1)+')':'')+'</a>').join(' · ');
 $('campaign-detail-meta-content').innerHTML='ID '+googleAdsID({account:state.account,campaign:state.campaign})+' · '+'<span class="campaign-type" data-type-account="'+esc(state.account)+'" data-type-campaign="'+esc(state.campaign)+'" title="Tipo de campanha no Google Ads">'+esc(campaignTypeLabel(rows.find(row=>row.campaign_type)?.campaign_type))+'</span>'+(siteLinks?' · '+siteLinks:siteLabel?' · '+esc(siteLabel):'');
 $('campaign-detail-cpa').innerHTML=campaignDetailCpa(latestCampaignBidding(rows),rows.find(r=>r.campaign_type)?.campaign_type,{account:state.account,campaign:state.campaign,readOnly});
 const dateInfo=rows.map(campaignDateInfo).find(Boolean);$('campaign-detail-date').hidden=!dateInfo;$('campaign-detail-date').textContent=dateInfo?.text||'';$('campaign-detail-date').title=dateInfo?(dateInfo.created?'Criação confirmada pelo histórico do Google Ads.':'Data de início configurada; criação não identificada.')+' '+(rows[0]?.campaign_date_timezone||'Fuso da conta Google Ads'):'';
 $('campaign-back').href=campaignPath($('site').value);$('campaign-back').onclick=e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();navigate(campaignPath($('site').value));};
 $('breadcrumb').textContent='Relatório da campanha';$('page-title').textContent=name;document.title=name+' · ROI AK Workspace';
}
function filteredDays(){
 const run=state.run,match=$('match-filter').value,result=$('day-result').value;
 if(state.view==='site-daily')return run&&!scopeChanged()?siteDailyReport(run.result,$('site').value,run.start,run.end):[];
 const days=dailyReport(selectedCampaignRows(),run?.result?.rates,run?.start,run?.end);
 return days.filter(d=>(match==='all'||(match==='matched'?d.comparable:!d.comparable))&&(result==='all'||(result==='profit'?d.profit>0:d.profit<0)));
}
function dailyTotals(rows){
 const cost=rows.length&&!rows.some(r=>r.cost==null)?rows.reduce((s,r)=>s+r.cost,0):null,revenue=rows.length&&!rows.some(r=>r.revenue==null)?rows.reduce((s,r)=>s+r.revenue,0):null,profit=rows.length&&rows.every(r=>r.comparable)?revenue-cost:null;
 return {...adsMetrics(rows.flatMap(r=>r.ads_original||[]),state.run?.result?.rates),...gamMetrics(rows.flatMap(r=>r.gam_original||[]),state.run?.result?.rates),cost,revenue,profit,roi:profit!=null&&cost>0?profit/cost:null};
}
function renderCampaignMetrics(){
 const days=filteredDays(),totals=dailyTotals(days);for(const [id,key]of [['k-cost','cost'],['k-revenue','revenue'],['k-profit','profit'],['k-roi','roi']])$(id).textContent=key==='roi'?pct(totals[key]):money(totals[key]);
 for(const id of ['k-profit','k-roi'])$(id).className=totals.profit==null?'':totals.profit<0?'negative':'positive';
 const confirmed=days.filter(d=>d.comparable);drawChart(confirmed.length?[{cost_original:confirmed.map(d=>({date:d.date,currency:'BRL',amount:d.cost})),revenue_original:confirmed.map(d=>({date:d.date,currency:'BRL',amount:d.revenue}))}]:[]);
}
function dailyChangeIcon(date){
 if(dayChanges.account!==state.account||dayChanges.campaign!==state.campaign||!changesOnDate(dayChanges.items,date).length)return '';
 return `<button type="button" class="campaign-info-button daily-change-button" data-recent-account="${esc(state.account)}" data-recent-campaign="${esc(state.campaign)}" data-recent-date="${esc(date)}" data-recent-name="${esc($('campaign-detail-name').textContent)}" aria-label="Alterações em ${esc(date.split('-').reverse().join('/'))}" aria-haspopup="dialog" aria-expanded="false" aria-controls="recent-changes-card"><span aria-hidden="true">i</span></button>`;
}
const columnPreferences = new Map();
const columnStorageKey = view => 'roi-hidden-columns-' + view;
const columnMenu = $('report-columns');
const columnOptions = $('report-column-options');
const columnButton = "<button type=\"button\" data-report-columns class=\"campaign-search-toggle\" aria-label=\"Selecionar colunas\" title=\"Selecionar colunas\" popovertarget=\"report-columns\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m15 5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z\"/></svg></button>";
let columnView = '';
let columnSchema = '';

function hiddenReportColumns(view) {
 if (!columnPreferences.has(view)) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(columnStorageKey(view))); } catch {}
  columnPreferences.set(view, new Set(Array.isArray(saved) ? saved : []));
 }
 return columnPreferences.get(view);
}

function applyReportColumns() {
 const table = $('table-head').closest('table');
 const hidden = hiddenReportColumns(columnView);
 const keys = [...table.tHead.rows[0].cells].map(cell => cell.dataset.column);
 const visibleCount = keys.filter(key => !hidden.has(key)).length;
 for (const row of table.rows) {
  if (row.cells[0]?.classList.contains('empty')) {
   row.cells[0].colSpan = visibleCount;
   continue;
  }
  for (const [index, cell] of [...row.cells].entries()) {
   cell.hidden = index > 0 && hidden.has(keys[index]);
  }
 }
 const compact = visibleCount < keys.length;
 table.classList.toggle('report-columns-compact', compact);
 if (compact) table.style.setProperty('--report-table-min', `${(columnView === 'campaigns' ? 250 : 150) + (visibleCount - 1) * 90}px`);
}

function configureReportColumns(columns) {
 const schema = JSON.stringify(columns);
 if (columnView !== state.view || columnSchema !== schema) {
  columnMenu.hidePopover();
  columnView = state.view;
  columnSchema = schema;
  const hidden = hiddenReportColumns(columnView);
  hidden.delete(columns[0][0]);
  columnOptions.innerHTML = columns.map(([key, label], index) =>
   `<label><input type="checkbox" value="${esc(key)}" ${hidden.has(key) ? '' : 'checked'} ${index === 0 ? 'disabled' : ''}>${esc(label)}</label>`
  ).join('');
 }
 [...$('table-head').rows[0].cells].forEach((cell, index) => { cell.dataset.column = columns[index][0]; });
 applyReportColumns();
}

function saveReportColumns() {
 try { localStorage.setItem(columnStorageKey(columnView), JSON.stringify([...hiddenReportColumns(columnView)])); } catch {}
 applyReportColumns();
}

columnOptions.addEventListener('change', event => {
 const input = event.target;
 if (input.type !== 'checkbox' || input.disabled) return;
 const hidden = hiddenReportColumns(columnView);
 if (input.checked) hidden.delete(input.value);
 else hidden.add(input.value);
 saveReportColumns();
});
$('report-columns-reset').onclick = () => {
 hiddenReportColumns(columnView).clear();
 columnOptions.querySelectorAll('input').forEach(input => { input.checked = true; });
 saveReportColumns();
};
function positionColumnMenu() {
 if (!columnMenu.matches(':popover-open')) return;
 const button = document.querySelector('.report-sticky-header:not([hidden]) [data-report-columns]') ||
  $('table-head').querySelector('[data-report-columns]');
 const anchor = button?.getBoundingClientRect();
 const viewport = $('table-head').closest('.table-scroll').getBoundingClientRect();
 if (!anchor || anchor.right <= viewport.left || anchor.left >= viewport.right || anchor.bottom < 0 || anchor.top > innerHeight) {
  columnMenu.hidePopover();
  return;
 }
 const left = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth - columnMenu.offsetWidth - 8));
 const below = anchor.bottom + 6;
 const top = below + columnMenu.offsetHeight <= innerHeight - 8 ? below : Math.max(8, anchor.top - columnMenu.offsetHeight - 6);
 columnMenu.style.left = left + 'px';
 columnMenu.style.top = top + 'px';
}
columnMenu.addEventListener('toggle', positionColumnMenu);
window.addEventListener('scroll', event => {
 if (event.target !== columnMenu && columnMenu.matches(':popover-open')) requestAnimationFrame(positionColumnMenu);
}, {capture:true,passive:true});
window.addEventListener('resize', positionColumnMenu);

function renderDailyTable(){
 recentUI.close();
 const siteDetail=state.view==='site-daily',rows=filteredDays(),columns=[['date','Data'],['cost','Custo'],['revenue','Receita'],['profit','Lucro'],['roi','ROI %'],['ecpm','eCPM'],['pmr','PMR'],['cpc','CPC GAM'],['conversion_rate','Conversão'],['cost_per_conversion','Custo/Conv'],['ads_cpc','CPC Ads']];
 rows.sort((a,b)=>{const x=a[state.sort],y=b[state.sort];if(x==null)return y==null?0:1;if(y==null)return -1;return(typeof x==='string'?x.localeCompare(y):x-y)*state.direction;});
 state.exportRows=rows;const panel=$('report-panel');panel.classList.remove('campaign-report','single-site-campaigns');panel.classList.add('daily-report');
 $('table-title').textContent='Resultados diários';$('table-description').textContent='Resultados por dia no período selecionado, consultados no banco local. Lucro e ROI exigem conciliação confirmada.';
 $('table-head').innerHTML='<tr>'+columns.map(([key,label])=>'<th scope="col" title="'+esc(metricTitles[key]||label)+'" aria-sort="'+(state.sort===key?(state.direction===1?'ascending':'descending'):'none')+'"><button data-sort="'+key+'">'+label+(state.sort===key?(state.direction===1?' ↑':' ↓'):'')+'</button>'+(key==='date'?columnButton:'')+'</th>').join('')+'</tr>';
 $('table-body').innerHTML=rows.length?rows.map(d=>'<tr><td>'+esc(d.date.split('-').reverse().join('/'))+ (siteDetail?'':dailyChangeIcon(d.date))+'</td><td>'+money(d.cost)+'</td><td'+deductionTitle(d)+'>'+money(d.revenue)+'</td><td class="'+(d.profit==null?'':d.profit<0?'negative':'positive')+'">'+money(d.profit)+'</td><td>'+pct(d.roi)+'</td>'+campaignMetricCells(d)+'</tr>').join(''):'<tr><td colspan="11" class="empty">'+(siteDetail?'Nenhum dado conciliado para este site no período exibido.':selectedCampaignRows().length?'Nenhum dia corresponde aos filtros.':'Campanha sem dados neste período ou site. Use Atualizar agora para importar o período.')+'</td></tr>';
 const totals=dailyTotals(rows);$('table-foot').hidden=!rows.length;$('table-foot').innerHTML='<tr><td>Total filtrado</td><td>'+money(totals.cost)+'</td><td>'+money(totals.revenue)+'</td><td>'+money(totals.profit)+'</td><td>'+pct(totals.roi)+'</td>'+campaignMetricCells(totals)+'</tr>';
 configureReportColumns(columns);
 recentUI.bind();budgetsUI.bind();cpasUI.bind();
 $('showing').textContent=rows.length+' dias';$('export').disabled=!rows.length;
 $('table-head').querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{state.direction=state.sort===b.dataset.sort?-state.direction:1;state.sort=b.dataset.sort;renderDailyTable();});
}
function downloadDailyCSV(safe){
 const site=$('site').value,siteDetail=state.view==='site-daily';
 const prefix=siteDetail?[]:['Campanha','ID campanha','Conta Google Ads'];
 const metadata=siteDetail?[]:[$('campaign-detail-name').textContent,state.campaign,state.account];
 const headers=[...prefix,'Site','Data','Custo (BRL)','Receita AdX (BRL)','Lucro de mídia (BRL)','ROI (%)','eCPM AdX (BRL)','PMR (%)','CPC GAM (BRL)','Taxa de conversão (%)','Custo por conversão (BRL)','CPC Google Ads (BRL)'];
 const rows=[headers,...state.exportRows.map(d=>[...metadata,site,d.date,d.cost,d.revenue,d.profit,d.roi==null?'':d.roi*100,d.ecpm,d.pmr==null?'':d.pmr*100,d.cpc,d.conversion_rate==null?'':d.conversion_rate*100,d.cost_per_conversion,d.ads_cpc])];
 const csv='\ufeff'+rows.map(r=>r.map(safe).join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
 const subject=siteDetail?'site-'+site.replace(/[^a-z0-9.-]+/gi,'-'):'campanha-'+state.campaign;
 a.href=url;a.download='roi-'+subject+'-'+state.run.start+'-'+state.run.end+'.csv';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function googleAdsID(row,{showType=false}={}){
 const label=esc(showType?campaignTypeLabel(row.campaign_type):row.campaign);
 const typeAttributes=showType?' data-type-account="'+esc(row.account)+'" data-type-campaign="'+esc(row.campaign)+'"':'';
 if(!/^\d{10}$/.test(row.account||'')||!/^\d{1,20}$/.test(row.campaign||'')){
  return showType?'<span class="campaign-type"'+typeAttributes+'>'+label+'</span>':label;
 }
 const path='/google-ads-link?'+new URLSearchParams({account:row.account,campaign:row.campaign,format:'json'});
 return '<button type="button" class="campaign-ads-link'+(showType?' campaign-type':'')+'"'+typeAttributes+' data-ads-destination="'+esc(path)+'" title="Abrir esta campanha no Google Ads" aria-label="Abrir campanha '+esc(row.campaign)+' no Google Ads">'+label+'</button>';
}
function finalURLTargets(row){return [...new Set(Array.isArray(row.final_urls)?row.final_urls:[])].flatMap(value=>{try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?[u]:[];}catch{return [];}});}
function finalURLCell(row,showLabel=false){
 const urls=finalURLTargets(row);
 return urls.map((u,i)=>'<a class="campaign-url-link" href="'+esc(u.href)+'" target="_blank" rel="noopener noreferrer" title="'+esc(u.href)+'" aria-label="Abrir URL final'+(urls.length>1?' '+(i+1):'')+': '+esc(u.href)+'"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>'+(showLabel?(urls.length>1?'Abrir página '+(i+1)+' da campanha':'Abrir página da campanha'):'')+'</a>').join('');
}
function setCampaignSearch(open){
 state.searchOpen=open;$('campaign-search-panel').hidden=!open;
 if(!open){$('search').value='';renderTable();$('table-head').querySelector('[data-campaign-search]')?.focus();}
 else{const button=$('table-head').querySelector('[data-campaign-search]');button?.setAttribute('aria-expanded','true');$('search').focus();}
}
$('campaign-search-close').onclick=()=>setCampaignSearch(false);
$('campaign-search-clear').onclick=()=>{$('search').value='';renderTable();$('search').focus();};
$('search').addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();setCampaignSearch(false);}});
function renderTable(){quickROI.close();recentUI.close();if(dailyView()){renderDailyTable();return;}$('report-panel').classList.remove('daily-report');const isSites=state.view==='sites',hideSite=!isSites&&Boolean($('site').value),rows=rowsFiltered();state.exportRows=rows;const columns=isSites?[['site','Site'],['campaigns','Campanhas'],['cost','Custo vinculado'],['revenue','Receita vinculada'],['profit','Lucro'],['roi','ROI'],['ecpm','eCPM'],['cpc','CPC'],['pmr','PMR'],['pending','Pendências']]:[['name','Nome da campanha'],['site','Site'],['campaign_date','Criação / início'],['cost','Custo'],['revenue','Receita'],['profit','Lucro'],['roi','ROI %'],['ecpm','eCPM'],['pmr','PMR'],['cpc','CPC GAM'],['conversion_rate','Conversão'],['cost_per_conversion','Custo/Conv'],['ads_cpc','CPC Ads']];
 if(hideSite)columns.splice(1,1);$('report-panel').classList.toggle('single-site-campaigns',hideSite);$('report-panel').classList.toggle('campaign-report',!isSites);
 $('table-title').innerHTML=(isSites?'Resultados por site':'Resultados por campanha')+` <span>${rows.length}</span>`;$('table-description').textContent=isSites?'Valores confirmados agrupados por domínio. Abra um site para ver suas campanhas.':'Campanhas sem receita vinculada ficam com lucro e ROI em aberto.';$('table-head').innerHTML='<tr>'+columns.map(([k,t])=>`<th scope="col" title="${esc(metricTitles[k]||t)}" aria-sort="${state.sort===k?(state.direction===1?'ascending':'descending'):'none'}">${k==='name'?`<div class="campaign-name-heading"><button data-sort="name">${t}${state.sort==='name'?(state.direction===1?' ↑':' ↓'):''}</button><button type="button" data-campaign-search class="campaign-search-toggle${$('search').value.trim()?' is-active':''}" aria-label="Pesquisar campanhas" title="Pesquisar campanhas" aria-expanded="${state.searchOpen}" aria-controls="campaign-search-panel"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></button>${columnButton}${hideSite?`<button type="button" data-campaign-grid class="campaign-search-toggle" aria-label="ROI dos últimos 10 dias" title="ROI dos últimos 10 dias" aria-haspopup="dialog" aria-controls="roi-grid-dialog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg></button>`:''}</div>`:k==='final_urls'?t:`<button data-sort="${k}">${t}${state.sort===k?(state.direction===1?' ↑':' ↓'):''}</button>${k==='site'&&isSites?columnButton:''}`}</th>`).join('')+'</tr>';
 const roi=v=>v==null?'—':`<span class="roi-pill ${v<0?'loss':''}">${pct(v)}</span>`;
 $('table-body').innerHTML=rows.length?rows.map(r=>isSites?`<tr><td>${siteCell(r.site)}</td><td>${r.campaigns}</td><td>${money(r.cost)}</td><td${deductionTitle(r)}>${money(r.revenue)}</td><td class="${r.profit<0?'negative':'positive'}">${money(r.profit)}</td><td>${roi(r.roi)}</td>${gamCells(r)}<td><span class="status-tag ${r.pending?'':'ok'}">${r.pending?r.pending+' pendências':'Conciliado'}</span></td></tr>`:`<tr><td><div class="campaign-cell-layout"><div class="campaign-title-row"><a class="campaign-name campaign-report-link" data-campaign-report href="${esc(detailPath(r))}" title="Abrir relatório de ${esc(r.name)}">${esc(r.name)}</a><div class="campaign-row-actions">${infoButton(r)}<button type="button" class="campaign-info-button campaign-quick-roi-button" data-quick-roi-account="${esc(r.account)}" data-quick-roi-campaign="${esc(r.campaign)}" data-quick-roi-name="${esc(r.name)}" data-quick-roi-bidding="${esc(JSON.stringify(r.bidding||null))}" data-quick-roi-site="${esc(r.site||'Sem site identificado')}" aria-label="ROI dos últimos sete dias de ${esc(r.name)}" aria-haspopup="dialog" aria-expanded="false" aria-controls="campaign-quick-roi"><svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 12V8m5 4V4m5 8V6"/></svg></button>${cpaIndicator(r.bidding,{account:r.account,campaign:r.campaign,readOnly})}</div></div><small class="campaign-meta">${googleAdsID(r,{showType:true})}${finalURLCell(r)}${budgetButton(r)}${noteButton(r)}</small></div></td>${hideSite?'':`<td><span class="domain">${esc(r.site||'Não identificado')}</span></td>`}<td class="campaign-date-cell" title="${esc(campaignDateInfo(r)?.text||'Data indisponível')}">${esc(campaignDateInfo(r)?(r.created_at?'':'Início: ')+campaignDateInfo(r).label:'—')}</td><td>${money(r.cost)}</td><td${deductionTitle(r)}>${money(r.revenue)}</td><td class="${r.profit==null?'':r.profit<0?'negative':'positive'}">${money(r.profit)}</td><td>${roi(r.roi)}</td>${campaignMetricCells(r)}</tr>`).join(''):'<tr><td colspan="'+columns.length+'" class="empty">'+(state.run?'Nenhum resultado para os filtros selecionados.':'Sincronize as fontes para analisar seus resultados.')+'</td></tr>';
 const adsTotals=adsMetrics(rows.flatMap(r=>r.ads_original||[]),state.run?.result?.rates),gamTotals=gamMetrics((isSites?(state.run?.result?.rows||[]).filter(r=>r.comparable&&rows.some(g=>(r.site||'Sem site identificado')===g.site)):rows).flatMap(r=>r.gam_original||[]),state.run?.result?.rates),cost=rows.reduce((s,r)=>s+(r.cost||0),0),revenue=rows.reduce((s,r)=>s+(r.revenue||0),0),confirmed=rows.filter(r=>isSites?r.compared>0:r.comparable),matchedCost=confirmed.reduce((s,r)=>s+r.cost,0),profit=confirmed.reduce((s,r)=>s+(r.profit||0),0);
 $('table-foot').hidden=!rows.length;$('table-foot').innerHTML=`<tr><td>Total filtrado</td>${hideSite?'':'<td></td>'}${isSites?'':'<td></td>'}<td>${money(cost)}</td><td>${money(revenue)}</td><td>${confirmed.length?money(profit):'—'}</td><td>${matchedCost?pct(profit/matchedCost):'—'}</td>${isSites?gamCells(gamTotals):campaignMetricCells({...gamTotals,...adsTotals})}${isSites?'<td></td>':''}</tr>`;$('showing').textContent=rows.length+' resultados';$('export').disabled=!rows.length;
 configureReportColumns(columns);
 $('table-head').querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{state.direction=state.sort===b.dataset.sort?-state.direction:-1;state.sort=b.dataset.sort;renderTable();});$('table-head').querySelector('[data-campaign-search]')?.addEventListener('click',()=>setCampaignSearch(!state.searchOpen));$('table-head').querySelector('[data-campaign-grid]')?.addEventListener('click',()=>gridUI.open({site:$('site').value,end:state.run?.end||$('end').value}));bindCampaignLinks();budgetsUI.bind();cpasUI.bind();quickChangeUI.bind($('table-body'));recentUI.bind();quickROI.bind($('table-body'));$('table-body').querySelectorAll('button[data-site]').forEach(b=>b.onclick=()=>openSiteCampaigns(b.dataset.site));$('table-body').querySelectorAll('a[data-site],a[data-site-daily]').forEach(a=>a.onclick=openReportLink);
}
function renderLinks(){const pending=(state.run?.result?.pending||[]).filter(r=>matchesSite(r)),groups=new Map();for(const p of pending){const k=JSON.stringify([p.network,p.site,p.utm]);if(!groups.has(k))groups.set(k,{...p,revenue_brl:0,original:0});const g=groups.get(k);g.revenue_brl+=p.revenue_brl||0;g.original+=p.revenue;}
 const term=$('pending-search').value.trim().toLocaleLowerCase('pt-BR'),items=[...groups.values()].filter(p=>!term||[p.utm,p.site,p.network].join(' ').toLocaleLowerCase('pt-BR').includes(term)).sort((a,b)=>b.revenue_brl-a.revenue_brl);$('pending-badge').hidden=!items.length;$('pending-badge').textContent=items.length;
 $('pending-list').innerHTML=items.length?items.slice(0,100).map((p,i)=>`<div class="pending-item"><div><strong>${esc(p.utm)}</strong><small>${esc(p.site||'Sem domínio')} · Rede ${esc(p.network)} · ${esc(p.status==='ambiguous'?'Mais de uma campanha candidata':'Sem campanha correspondente')}<br>${esc(money(p.revenue_brl))} · Original ${esc(new Intl.NumberFormat('pt-BR',{style:'currency',currency:p.currency}).format(p.original))}${p.candidates.length?'<br>'+esc(p.candidates.map(c=>c.name+' ('+c.campaign+')').join(' · ')):''}</small></div><button type="button" data-link="${i}">Vincular</button></div>`).join(''):'<p>Nenhuma receita pendente no relatório atual.</p>';
 if(items.length>100)$('pending-list').insertAdjacentHTML('beforeend','<p>Exibindo as primeiras 100 UTMs por receita. Use a busca por UTM ou filtre por site.</p>');
 $('pending-list').querySelectorAll('[data-link]').forEach(b=>b.onclick=()=>{const p=items[Number(b.dataset.link)];$('link-network').value=p.network;$('link-site').value=p.site;$('link-utm').value=p.utm;if(p.candidates.length===1){$('link-account').value=p.candidates[0].account;$('link-campaign').value=p.candidates[0].campaign;}$('link-form').scrollIntoView({behavior:'smooth',block:'start'});});
 const links=state.catalog?.links||[];$('saved-links').innerHTML=links.length?links.map(l=>`<div class="pending-item"><div><strong>${esc(l.utm)}</strong><small>${esc(l.site)} · Rede ${esc(l.network)}<br>Conta ${esc(pretty(l.account))} · Campanha ${esc(l.campaign)}</small></div><button type="button" data-remove="${l.id}">Remover</button></div>`).join(''):'<p>Nenhum vínculo manual cadastrado. O painel usa as UTMs identificadas nas URLs e os IDs das campanhas.</p>';$('saved-links').querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{try{const data=await api('/links',{id:b.dataset.remove},'DELETE');state.catalog.links=data.links;state.messages=['Vínculo removido. Os dados atuais são recalculados no banco.'];if(!state.archive)await loadDatabase();else render();}catch(e){state.messages=[e.message];notices();}});
}
let deductionConfig=null,deductionDirty=false,deductionLoading=false;
function deductionForm(){
 if(!deductionConfig)return;
 const c=deductionConfig;$('deductions-enabled').checked=c.enabled;$('deductions-share').checked=c.revenue_share_enabled;$('deductions-tax').checked=c.tax_enabled;$('deductions-percent').value=c.tax_percent;$('deductions-base').value=c.tax_base;
 $('deductions-networks').innerHTML=(state.catalog?.networks||[]).map(n=>'<label><span>'+esc(n.name||n.id)+'<small>Rede '+esc(n.id)+' · Revenue Share (%)</small></span><input type="number" min="0" max="100" step="0.01" required data-deduction-network="'+esc(n.id)+'" aria-label="Revenue Share da rede '+esc(n.name||n.id)+'" value="'+esc(c.networks[n.id]||0)+'"></label>').join('');
 $('deductions-save').disabled=false;
}
async function loadDeductions(){
 if(readOnly||deductionLoading)return;deductionLoading=true;
 try{deductionConfig=await api('/deductions');deductionDirty=false;deductionForm();$('deductions-message').textContent=deductionConfig.enabled?'Descontos ativos nos relatórios.':'Descontos desativados. Os relatórios mostram os valores originais.';}catch(e){$('deductions-message').textContent=e.message;}finally{deductionLoading=false;}
}
$('deductions-form').oninput=()=>{deductionDirty=true;$('deductions-message').textContent='Alterações ainda não salvas.';};
$('deductions-reload').onclick=()=>void loadDeductions();
$('deductions-form').onsubmit=async event=>{
 event.preventDefault();if(!deductionConfig)return;const button=$('deductions-save');button.disabled=true;
 try{const networks={};document.querySelectorAll('[data-deduction-network]').forEach(el=>networks[el.dataset.deductionNetwork]=Number(el.value));const body={...deductionConfig,enabled:$('deductions-enabled').checked,revenue_share_enabled:$('deductions-share').checked,tax_enabled:$('deductions-tax').checked,tax_percent:Number($('deductions-percent').value),tax_base:$('deductions-base').value,networks};deductionConfig=await api('/deductions',body);deductionDirty=false;deductionForm();$('deductions-message').textContent='Configuração salva. '+(deductionConfig.enabled?'Os relatórios já usam os descontos.':'Os relatórios voltaram aos valores originais.');state.run=null;}catch(e){$('deductions-message').textContent=e.message;}finally{button.disabled=false;}
};
function renderDeductionNote(){
 const note=$('deductions-report-note'),c=state.run?.result?.deductions;note.hidden=utilityView()||!c?.enabled;
 if(c?.enabled)note.textContent='Configuração de descontos ativa · Receita após '+[c.revenue_share_enabled?'Revenue Share por rede':null,c.tax_enabled?'imposto de '+c.tax_percent+'% sobre '+(c.tax_base==='profit'?'lucro diário positivo':'receita após Revenue Share'):null].filter(Boolean).join(' e ')+'. eCPM e CPC GAM permanecem brutos.';
}
function renderNetworks(){
 if(state.view==='networks'&&!readOnly&&!deductionConfig&&!deductionLoading)void loadDeductions();
 if(deductionConfig&&!deductionDirty&&$('deductions-networks').querySelectorAll('input').length!==(state.catalog?.networks||[]).length)deductionForm();
 const networks=state.catalog?.networks||[],selected=state.catalog?.settings?.networks||selectValues('networks');$('gam-count').textContent=networks.length;
 $('network-cards').innerHTML=networks.length?networks.map(n=>'<article class="network-card"><div class="network-card-heading"><h3>'+esc(n.name||n.id)+'</h3><span class="network-access '+(n.available===false?'unavailable':'')+'">'+(n.available===false?'Acesso a revisar':'Acesso identificado')+'</span></div><dl><div><dt>Código da rede</dt><dd>'+esc(n.id)+'</dd></div><div><dt>Moeda</dt><dd>'+esc(n.currency||'Não informada')+'</dd></div><div><dt>Fuso horário</dt><dd>'+esc(n.timezone||'Não informado')+'</dd></div></dl><p class="network-selection '+(selected.includes(n.id)?'selected':'')+'">'+(selected.includes(n.id)?'Selecionada nas coletas de ROI':'Disponível · ainda não selecionada no ROI')+'</p></article>').join(''):'<p>Carregando redes conectadas…</p>';
 const updated=state.catalog?.networks_updated_at||state.catalog?.updated_at;$('networks-updated').textContent=updated?'Última identificação: '+new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(updated)):'';
}
$('accounts-refresh').onclick=async()=>{const button=$('accounts-refresh');button.disabled=true;$('settings-message').textContent='Buscando contas e MCCs no Google Ads…';try{const data=await api('/catalog/refresh',{}),selected={accounts:selectValues('accounts'),networks:selectValues('networks')};applyCatalog(data,selected);await loadAccountActivity(true);$('settings-message').textContent=data.accounts.length+' conta(s) e '+(data.managers||[]).length+' MCC(s) identificadas. Marque as novas contas para incluí-las nas próximas coletas.'+(data.warnings?.length?' Avisos: '+data.warnings.join(' '):'');}catch(error){$('settings-message').textContent=error.message;}finally{button.disabled=false;}};
$('networks-refresh').onclick=async()=>{const button=$('networks-refresh');button.disabled=true;$('networks-message').textContent='Consultando conexões no Ad Manager…';try{const data=await api('/networks/refresh',{}),selected={accounts:selectValues('accounts'),networks:selectValues('networks')};applyCatalog(data,selected);renderNetworks();$('networks-message').textContent=data.networks.length+' rede(s) identificada(s). A seleção das coletas foi preservada.';}catch(error){$('networks-message').textContent=error.message;}finally{button.disabled=false;}};
$('networks-configure').onclick=()=>{if(!state.catalog)return;applyCatalog(state.catalog,state.catalog.settings);selectDatabase();navigate('/apps/roi/configuracoes');$('scope').open=true;$('scope').scrollIntoView({behavior:'smooth',block:'start'});};
let pushScope='',pushRun=null;
function renderSitePush(){
 const site=$('site').value,run=state.run,box=$('site-push-summary');
 const show=viewer.role==='admin'&&site&&site!=='Sem site identificado'&&['campaigns','site-daily'].includes(state.view)&&run?.database&&!scopeChanged();
 box.hidden=!show;
 if(!show){pushScope='';pushRun=null;return;}
 const params=new URLSearchParams({site,start:run.start,end:run.end,accounts:run.config.accounts.join(','),networks:run.config.networks.join(',')});
 const key=params.toString();
 if(pushScope===key&&pushRun===run)return;
 pushScope=key;pushRun=run;
 const values=$('site-push-values'),note=$('site-push-status');
 values.replaceChildren();note.textContent='Carregando receita de Push…';
 api('/site-push?'+params).then(result=>{
  if(pushScope!==key||pushRun!==run)return;
  const metrics=[['Receita adicional de Push',money(result.revenue)],['Receita com Push',money(result.combined)],['Lucro com Push',money(result.profit)],['ROI geral com Push',pct(result.roi)]];
  for(const [label,value] of metrics){const card=document.createElement('div'),name=document.createElement('small'),amount=document.createElement('strong');name.textContent=label;amount.textContent=value;card.append(name,amount);values.append(card);}
  note.textContent=['Base: campanhas conciliadas do site. O ROI considera o custo do Google Ads. Custos de envio de Push não são informados.',result.partial?'Cobertura parcial de Push no período.':'',result.overlap?'Receitas já vinculadas às campanhas foram excluídas da parcela adicional.':'',result.provisional?'Câmbio provisório.':'',result.taxPending?'Imposto sobre lucro pendente para Push.':''].filter(Boolean).join(' ');
 }).catch(error=>{if(pushScope===key&&pushRun===run){note.textContent=error.message;pushRun=null;}});
}
function render(){readView();renderSitePush();renderDeductionNote();renderCampaignDetail();renderCampaignNav();paymentsUI.show(state.view==='payments');healthUI.show(state.view==='health',state.catalog);if(state.view==='health'){quickROI.close();recentUI.close();showReportNotices([]);return;}if(state.view==='payments'){quickROI.close();recentUI.close();notices();return;}if(state.view==='settings'){quickROI.close();recentUI.close();showReportNotices([]);void loadAccountActivity().catch(error=>{$('settings-message').textContent=error.message;});return;}if(state.view==='networks'){quickROI.close();recentUI.close();renderNetworks();notices();return;}renderMetrics();renderTable();renderLinks();notices();}
function showRun(run,applyScope=false){
 state.run=run;state.archive=!run.database;$('history').value=state.archive?run.id:'database';const r=run.result;if(!r)return;
 if(applyScope){const same=$('start').value===run.start&&$('end').value===run.end;$('start').value=run.start;$('end').value=run.end;if(!same)$('period').value='custom';for(const field of ['accounts','networks'])for(const option of $(field).options)option.selected=run.config[field].includes(option.value);}
 const url=new URL(location.href);if(state.archive)url.searchParams.set('run',run.id);else{url.searchParams.delete('run');url.searchParams.set('start',run.start);url.searchParams.set('end',run.end);}history.replaceState(null,'',url.pathname+url.search);
 const sites=[...new Set([...r.rows.map(row=>row.site),...r.pending.map(row=>row.site)].filter(Boolean))].sort();if(r.rows.some(row=>!row.site)||r.pending.some(row=>!row.site))sites.push('Sem site identificado');$('site').innerHTML='<option value="">Todos os sites</option>'+sites.map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>').join('');applySiteFromURL();
 $('report-range').textContent=(state.archive?'Relatório salvo: ':'Banco de dados: ')+run.start.split('-').reverse().join('/')+' a '+run.end.split('-').reverse().join('/')+(readOnly?' · Acesso de leitura':' · '+run.config.accounts.length+' contas / '+run.config.networks.length+' redes');
 const collectionTime=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
 const collectedAt=source=>source.collected_at?collectionTime.format(new Date(source.collected_at)):'sem coleta válida';
 const sourceTimes=[['ads','Google Ads'],['gam','Ad Manager']].flatMap(([kind,label])=>{
  const sources=r.sources.filter(source=>source.kind===kind);
  if(!sources.length)return [];
  const latest=sources.filter(source=>source.collected_at).sort((a,b)=>b.collected_at.localeCompare(a.collected_at))[0];
  const pending=sources.filter(source=>source.stale||!source.ok).length;
  return [label+' · '+(latest?collectedAt(latest):'sem coleta válida')+(pending?' ('+pending+' com pendência)':'')];
 });
 $('updated').textContent=sourceTimes.length?'Última coleta por fonte · '+sourceTimes.join(' | '):'Aguardando primeira coleta';
 if(r.cached_fx_days?.length)$('updated').textContent+=' · Câmbio provisório';
 $('footer-state').textContent=state.archive?'Relatório histórico preservado':r.partial?'Importação incompleta · consulte as fontes':r.data_coverage?.stale_days?'Dados preservados · há fontes atrasadas':'Consulta ao banco local · receita estimada';
 $('sources-summary').innerHTML='<strong>Fontes e cobertura do período</strong><ul>'+r.sources.map(s=>'<li>'+esc(s.kind==='gam'?'Ad Manager':'Google Ads')+' · '+esc(s.name)+' ('+esc(s.id)+'): '+(s.stale?'coleta atrasada; dados preservados':s.ok?'dados disponíveis':esc(s.missing_days||'')+' dia(s) pendente(s)')+' · Última coleta válida · '+esc(collectedAt(s))+'</li>').join('')+'</ul>';
 $('rates-summary').innerHTML='<strong>Dólar usado · <a href="https://www.bcb.gov.br/estabilidadefinanceira/historicocotacoes" target="_blank" rel="noopener">Banco Central / PTAX venda</a></strong><ul>'+Object.entries(r.rates).map(([day,q])=>'<li>'+esc(day)+': US$ 1 = R$ '+q.rate.toFixed(4)+' · cotação de '+esc(q.quote_date)+(q.cached?' (provisória, armazenada)':q.previous_day?' (última disponível)':'')+'</li>').join('')+'</ul>';render();
}
function applyCatalog(catalog,selected){
 const previousLinks={account:$('link-account').value,network:$('link-network').value};
 state.catalog=catalog;selected=selected||catalog.settings||{accounts:catalog.accounts.filter(a=>a.status==='ENABLED').map(a=>a.id),networks:catalog.networks.map(n=>n.id)};
 $('accounts').innerHTML=catalog.accounts.map(a=>'<option value="'+a.id+'"'+(selected.accounts.includes(a.id)?' selected':'')+'>'+esc(a.name)+' · '+pretty(a.id)+(a.currency?' · '+esc(a.currency):'')+(a.status==='ENABLED'?'':' · '+esc(a.status))+'</option>').join('');
 $('networks').innerHTML=catalog.networks.map(n=>'<option value="'+n.id+'"'+(selected.networks.includes(n.id)?' selected':'')+'>'+esc(n.name)+' · '+n.id+(n.currency?' · '+esc(n.currency):'')+'</option>').join('');
 refreshSourceChoices();
 $('link-account').innerHTML=catalog.accounts.map(a=>'<option value="'+a.id+'">'+esc(a.name)+' · '+pretty(a.id)+'</option>').join('');$('link-network').innerHTML=catalog.networks.map(n=>'<option value="'+n.id+'">'+esc(n.name)+' · '+n.id+'</option>').join('');
 for(const [field,value]of [['link-account',previousLinks.account],['link-network',previousLinks.network]])if([...$(field).options].some(o=>o.value===value))$(field).value=value;
 $('catalog-managers').textContent=catalog.managers?.length?'MCCs identificadas: '+catalog.managers.map(m=>m.name+' ('+pretty(m.id)+')').join(' · '):'';
 $('gam-count').textContent=catalog.networks.length;renderNetworks();$('scope-label').textContent=catalog.accounts.length+' contas disponíveis · '+catalog.networks.length+' redes';$('workspace-summary').textContent=catalog.accounts.length+' contas Google Ads · '+catalog.networks.length+' redes Ad Manager';$('sync').disabled=state.busy;
}
function refreshSourceChoices(){if(!state.catalog)return;sourceChoices.accounts.refresh(state.catalog.accounts.map(item=>({...item,activity:state.accountActivity?.find(a=>a.account===item.id)})));sourceChoices.networks.refresh(state.catalog.networks);}
let activityPending=null;
async function loadAccountActivity(force=false){
 if(state.activityLoaded&&!force)return;if(activityPending)return activityPending;
 activityPending=(async()=>{const data=await api('/account-activity');state.accountActivity=data.items;state.activityLoaded=true;refreshSourceChoices();})();
 try{await activityPending;}finally{activityPending=null;}
}
async function verifyAccountActivity(account){
 try{await api('/account-activity/refresh',{account});await loadAccountActivity(true);$('settings-message').textContent='Estado das campanhas consultado. A seleção das fontes foi mantida.';}
 catch(error){$('settings-message').textContent=error.message;throw error;}
}
function reportScope(){return {start:$('start').value,end:$('end').value,accounts:selectValues('accounts'),networks:selectValues('networks')};}
function showAutomatic(status){state.automatic=status.automatic;const auto=status.automatic;$('auto-status').textContent=auto?.enabled?(status.running?'Atualização em segundo plano · consultas ao banco disponíveis':'Atualização automática · a cada hora'):'Consulta ao banco local';if(auto?.enabled&&auto.error&&!status.running)$('auto-status').textContent+=' · pendências até o próximo ciclo';}
async function loadDatabase(){
 if(!$('start').value||!$('end').value||!state.catalog)return;
 const token=++state.requestToken,scope=reportScope();state.loading=true;
 try{
  const params=new URLSearchParams({start:scope.start,end:scope.end,accounts:scope.accounts.join(','),networks:scope.networks.join(',')}),run=await api('/report?'+params);if(token!==state.requestToken)return;
  state.messages=[];showRun(run);
 }catch(e){if(token===state.requestToken){state.messages=[e.message];notices();}}
 finally{if(token===state.requestToken){state.loading=false;notices();}}
}
function selectDatabase(){state.archive=false;$('history').value='database';const url=new URL(location.href);url.searchParams.delete('run');history.replaceState(null,'',url.pathname+url.search);}
function queueReport(saveSources=false){
 if(saveSources)$('settings-message').textContent='Salvando seleção…';
 clearTimeout(state.readTimer);state.readTimer=setTimeout(async()=>{selectDatabase();try{if(!readOnly&&saveSources){const saved=await api('/settings',{accounts:selectValues('accounts'),networks:selectValues('networks')});state.catalog.settings=saved.settings;renderNetworks();$('settings-message').textContent='Fontes salvas. A seleção será usada nas próximas coletas e em todos os relatórios.';}if(!utilityView())await loadDatabase();}catch(e){if(state.view==='settings')$('settings-message').textContent=e.message;else{state.messages=[e.message];notices();}}},250);
}
async function watch(id){
 if(state.watching)return;state.watching=id;busy(true);
 try{for(;;){const run=await api('/run?id='+id);$('progress-text').textContent=run.progress;if(run.status==='done')break;if(run.status==='error')throw Error(run.error);await new Promise(resolve=>setTimeout(resolve,3000));}}
 catch(e){state.messages=[e.message];notices();}
 finally{state.watching=null;busy(false);}
 try{const selected={accounts:selectValues('accounts'),networks:selectValues('networks')};applyCatalog(await api('/catalog'),selected);await refreshHistory();if(!state.archive&&!utilityView())await loadDatabase();else render();}catch(e){state.messages=[e.message];notices();}
}
async function refreshHistory(){const data=await api('/history');$('history').innerHTML='<option value="database">Dados atuais (banco de dados)</option>'+data.runs.filter(r=>r.status==='done').map(r=>'<option value="'+r.id+'">'+r.start.split('-').reverse().join('/')+' a '+r.end.split('-').reverse().join('/')+' · '+esc(new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(r.created)))+'</option>').join('');$('history').value=state.archive&&state.run?state.run.id:'database';}
$('history').onchange=async()=>{try{if($('history').value==='database'){selectDatabase();await loadDatabase();}else{++state.requestToken;showRun(await api('/run?id='+$('history').value),true);}}catch(e){state.messages=[e.message];notices();}};
async function pollDatabase(){
 void analysisPanel.refresh();void placementsUI.refresh();
 try{const status=await api('/status');showAutomatic(status);if(['payments','settings','health'].includes(state.view))return;if(state.view==='networks'){const selected={accounts:selectValues('accounts'),networks:selectValues('networks')};applyCatalog(await api('/catalog'),selected);renderNetworks();return;}if(status.running&&!state.watching)void watch(status.running.id);else if(!state.archive&&!state.watching&&(status.revision!==state.run?.result?.revision||!state.run?.result?.data_coverage?.complete))await loadDatabase();}catch{/* Keep the displayed report if the server is temporarily unavailable. */}
}
async function init(){
 applyPeriodFromURL();const params=new URL(location.href).searchParams;readView();
 try{const [catalog,status]=await Promise.all([api('/catalog'),api('/status')]);applyCatalog(catalog);showAutomatic(status);await refreshHistory();const archived=params.get('run');if(utilityView())render();else if(archived&&archived!=='database')showRun(await api('/run?id='+archived),true);else await loadDatabase();if(status.running&&!state.watching)void watch(status.running.id);setInterval(()=>void pollDatabase(),60000);}
 catch(e){$('workspace-summary').textContent='Fontes indisponíveis';state.messages=[e.message];notices();}
}
$('refresh-fx').onclick=async()=>{
 const button=$('refresh-fx'),days=fxDaysToRefresh();
 if(button.disabled||!days.length)return;
 button.disabled=true;
 button.textContent='Atualizando câmbio…';
 try{await api('/fx/refresh',{start:days[0],end:days.at(-1)});await loadDatabase();}
 catch(error){state.messages=[error.message];notices();}
 finally{button.disabled=false;button.textContent='Atualizar câmbio';}
};
$('manual-fx-form').onsubmit=async event=>{
 event.preventDefault();
 const form=event.currentTarget,submit=event.submitter;
 if(submit.disabled)return;
 submit.disabled=true;
 try{
  await api('/fx/manual',{day:$('manual-fx-day').value,quote_date:$('manual-fx-date').value,rate:$('manual-fx-rate').valueAsNumber});
  form.reset();
  await loadDatabase();
 }catch(error){state.messages=[error.message];notices();}
 finally{submit.disabled=false;}
};
$('sync').onclick=async()=>{if(readOnly){await loadDatabase();return;}if(state.busy)return;selectDatabase();try{state.messages=[];const pending=await api('/sync',reportScope());void watch(pending.id);}catch(e){state.messages=[e.message];notices();}};
$('period').onchange=()=>{dates();queueReport();};for(const id of ['start','end'])$(id).onchange=()=>{$('period').value='custom';queueReport();};for(const id of ['accounts','networks'])$(id).onchange=()=>queueReport(true);
$('site').onchange=()=>{const url=new URL(location.href),selected=$('site').value;if(selected)url.searchParams.set('site',selected);else url.searchParams.delete('site');navigate(url.pathname+url.search);};$('match-filter').onchange=()=>render();$('day-result').onchange=()=>render();$('search').oninput=()=>renderTable();

$('site-detail-back').onclick=openReportLink;
document.querySelectorAll('a[data-view]').forEach(a=>a.onclick=e=>{e.preventDefault();navigate(a.getAttribute('href'));});window.addEventListener('popstate',navigationReport);
document.addEventListener('click',e=>{if(matchMedia('(max-width:980px)').matches&&!$('campaign-nav').contains(e.target))$('campaign-nav').open=false;});
$('pending-search').oninput=renderLinks;
$('link-form').onsubmit=async e=>{e.preventDefault();if(state.busy)return;try{const data=await api('/links',{network:$('link-network').value,site:$('link-site').value.trim().toLowerCase(),utm:$('link-utm').value,account:$('link-account').value,campaign:$('link-campaign').value.trim()});state.catalog.links=data.links;state.messages=['Vínculo salvo. Os dados atuais são recalculados no banco.'];if(!state.archive)await loadDatabase();else render();}catch(e){state.messages=[e.message];notices();}};
$('export').onclick=()=>{const safe=v=>'"'+(/^[=+@\-\t\r\n]/.test(String(v??''))?"'":'')+String(v??'').replace(/"/g,'""')+'"',sites=state.view==='sites',headers=sites?['Site','Campanhas','Custo vinculado (BRL)','Receita AdX vinculada (BRL)','Lucro de mídia (BRL)','ROI (%)','eCPM AdX (BRL)','CPC AdX (BRL)','PMR (%)','Pendências']:['Campanha','ID campanha','Conta Google Ads','Site','UTMs','URLs finais','Criação (fuso da conta)','Início (fuso da conta)','Custo (BRL)','Receita AdX (BRL)','Lucro de mídia (BRL)','ROI (%)','eCPM AdX (BRL)','PMR (%)','CPC GAM (BRL)','Taxa de conversão (%)','Custo por conversão (BRL)','CPC Google Ads (BRL)'];if(dailyView()){downloadDailyCSV(safe);return;}const rows=[headers,...state.exportRows.map(r=>sites?[r.site,r.campaigns,r.cost,r.revenue,r.profit,r.roi==null?'':r.roi*100,r.ecpm,r.cpc,r.pmr==null?'':r.pmr*100,r.pending]:[r.name,r.campaign,r.account,r.site,r.utms.join(' | '),(r.final_urls||[]).join(' | '),r.created_at||'',r.campaign_start_at||'',r.cost,r.revenue,r.profit,r.roi==null?'':r.roi*100,r.ecpm,r.pmr==null?'':r.pmr*100,r.cpc,r.conversion_rate==null?'':r.conversion_rate*100,r.cost_per_conversion,r.ads_cpc])],csv='\ufeff'+rows.map(r=>r.map(safe).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='roi-'+(sites?'sites':'campanhas')+'-'+state.run.start+'-'+state.run.end+'-BRL.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
if(readOnly)$('sync-label').textContent=$('sync').title='Recarregar relatório';
$('roi-logout').onclick=async()=>{try{await apiLogout();}catch(e){state.messages=[e.message];notices();}};
async function apiLogout(){const response=await secureFetch('/api/logout',{method:'POST'});if(!response.ok)throw Error('Não foi possível sair.');localStorage.setItem('adstudio-logout',String(Date.now()));location.replace('/login');}
init();

const adsDialog=$('external-ads-dialog');
let adsRequest=0;
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-ads-destination]');
 if(!button)return;
 const version=++adsRequest,link=$('external-ads-link'),status=$('external-ads-status');
 link.hidden=true;
 link.removeAttribute('href');
 status.textContent='Carregando link da campanha…';
 adsDialog.showModal();
 try{
  const result=await api(button.dataset.adsDestination);
  if(version!==adsRequest||!adsDialog.open)return;
  const destination=new URL(result.url);
  if(destination.origin!=='https://ads.google.com')throw Error('Destino do Google Ads inválido.');
  link.href=destination.href;
  link.hidden=false;
  status.textContent='';
  link.focus();
 }catch(error){if(version===adsRequest)status.textContent=error.message;}
});
$('external-ads-link').addEventListener('click',()=>adsDialog.close());
