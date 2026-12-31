import {campaignAlerts} from './health-alerts.mjs';
import {createGamRecovery} from './gam-recovery.mjs';
import {createManualImports} from './manual-imports.mjs';
import {createCampaignHealth} from './health.mjs';
import {createAccountActivity} from './account-activity.mjs';
import {createPushReport} from './push.mjs';
import {createWhatsAppReport} from './whatsapp.mjs';
import {applyDeductions,createDeductionSettings} from './deductions.mjs';
import {gridPeriod,roiGrid} from './roi-grid.mjs';
import {campaignRows,dailyReport} from './public/campaign-report.js';
import {createPlacements} from './placements.mjs';
import {createCampaignAnalysis} from './campaign-analysis.mjs';
import {canCampaign,canAccount,canWhatsApp} from '../../lib/users.mjs';
import {readerReport} from './reader.mjs';
import {createPayments} from './payments.mjs';
import {createCampaignUpdates} from './campaign-updates.mjs';
import {createCampaignDates} from './campaign-dates.mjs';
import {createCPAs} from './cpas.mjs';
import {createBudgets} from './budgets.mjs';
import {createCampaignChanges,createCampaignPricing,changeTypes} from './campaign-changes.mjs';
import {createGoogleAdsLinks} from './google-ads-links.mjs';
import {createROIWarehouse,shiftDay} from './warehouse.mjs';
import {createROIScheduler} from './scheduler.mjs';
import {createHash,randomBytes} from 'node:crypto';
import {authJSON,sameOrigin} from '../../lib/auth.mjs';
import {AdsError,createGoogleAdsClient} from '../google-ads/client.mjs';
import {discover} from '../google-ads/domain.mjs';
import {createAdManager,dateRange} from './admanager.mjs';
import {dollarRates,today} from './fx.mjs';
import {costFacts} from './ads.mjs';
import {importScriptReport} from './script-report.mjs';
import {revenueFacts,site} from './model.mjs';
const id=()=>randomBytes(16).toString('hex');
const fxWarning='Não foi possível atualizar o câmbio. As cotações válidas armazenadas foram preservadas.';
const hashScriptToken=token=>createHash('sha256').update(token).digest('hex');
function adsCollectionError(error){
 if(error instanceof AdsError){
  if(error.details?.some(detail=>detail.code?.includes('"quotaError"')))return 'A API do Google Ads atingiu um limite de uso.';
  if(error.status===403)return 'A API do Google Ads recusou o acesso à conta.';
  if(error.status===422)return 'A API do Google Ads rejeitou a consulta.';
 }
 return 'Não foi possível consultar a conta Google Ads.';
}
export function createROIAPI(storage,{env=process.env,google=createGoogleAdsClient({env}),admanager,rates=dollarRates,loadCosts=costFacts,autoSync=env.ROI_AUTO_SYNC==='true',generateAnalysis}={}){
 const db=storage.db;let active=false,catalogPending,networksPending,manualImports;
 db.exec('CREATE TABLE IF NOT EXISTS roi_script_tokens(account TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE)');
 db.exec(`CREATE TABLE IF NOT EXISTS roi_runs (id TEXT PRIMARY KEY,status TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,config TEXT NOT NULL,result TEXT,progress TEXT NOT NULL,error TEXT,created TEXT NOT NULL,finished TEXT);
 CREATE TABLE IF NOT EXISTS roi_links (id TEXT PRIMARY KEY,network TEXT NOT NULL,site TEXT NOT NULL,utm TEXT NOT NULL,account TEXT NOT NULL,campaign TEXT NOT NULL,UNIQUE(network,site,utm));
 CREATE TABLE IF NOT EXISTS roi_settings (id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);`);
 db.prepare("UPDATE roi_runs SET status='error',error='Sincronização interrompida pelo reinício. Os dados e relatórios anteriores foram preservados.' WHERE status='running'").run();
 const campaignDates=createCampaignDates(db,google);
 const deductions=createDeductionSettings(db);
 const warehouse=createROIWarehouse(db),googleAdsLink=createGoogleAdsLinks(db,google),campaignChanges=createCampaignChanges(db),campaignPricing=createCampaignPricing(db,campaignChanges);
 admanager??=createAdManager({env,reportStore:slot=>({
  resource:warehouse.meta('gam_rest_report:'+slot),
  saveResource:resource=>warehouse.putMeta('gam_rest_report:'+slot,resource)
 })});
 const campaignRevenueRecovery=network=>({
  resource:warehouse.meta('gam_campaign_report:'+network),
  saveResource:resource=>warehouse.putMeta('gam_campaign_report:'+network,resource)
 });
 const campaignUpdates=createCampaignUpdates(db,{warehouse,deductions:()=>deductions.read()});
 const automationDefaults={ads:autoSync,gam:autoSync,history:true,placements:false,placements_hourly:false,analysis:true,script:true,health_alerts:true};
 const accountActivity=createAccountActivity(db,{warehouse,catalog,google});
 const automations=()=>({...automationDefaults,...warehouse.meta('automation_settings')});
 const budgets=createBudgets(db,google,{accountFor:async account=>{if(typeof account!=='string'||!/^\d{10}$/.test(account))throw new AdsError('Conta inválida.',{status:400});const a=(await catalog()).accounts.find(a=>a.id===account);if(!a)throw new AdsError('Conta indisponível para este painel.',{status:403});return a;}});
 const cpas=createCPAs(db,google,{accountFor:async account=>{if(typeof account!=='string'||!/^\d{10}$/.test(account))throw new AdsError('Conta inválida.',{status:400});const a=(await catalog()).accounts.find(a=>a.id===account);if(!a)throw new AdsError('Conta indisponível para este painel.',{status:403});return a;}});
 const links=()=>db.prepare('SELECT * FROM roi_links ORDER BY site,utm').all();
 const config=()=>{const r=db.prepare('SELECT data FROM roi_settings WHERE id=1').get();return r?JSON.parse(r.data):null;};
 function seedCatalog(){
  const saved=db.prepare("SELECT result FROM roi_runs WHERE status='done' AND result IS NOT NULL AND json_type(result,'$.rows')='array' ORDER BY created DESC LIMIT 1").get();if(!saved)return null;
  const report=JSON.parse(saved.result),accounts=new Map(),networks=new Map();
  for(const source of report.sources||[]){if(source.kind==='ads'){const row=report.rows.find(r=>r.account===source.id);accounts.set(source.id,{id:source.id,name:source.name,status:'ENABLED',currency:row?.cost_original?.[0]?.currency||'',mcc:''});}else networks.set(source.id,{id:source.id,name:source.name,currency:source.currency||'',timezone:''});}
  for(const account of config()?.accounts||[])if(!accounts.has(account))accounts.set(account,{id:account,name:account,status:'ENABLED',currency:'',mcc:''});
  return {accounts:[...accounts.values()],networks:[...networks.values()],warnings:[],seeded:true,updated_at:report.updated_at};
 }
 const seeded=!warehouse.meta('catalog')?seedCatalog():null;if(seeded)warehouse.putMeta('catalog',seeded);
 async function refreshCatalog(){
  if(catalogPending)return catalogPending;
  catalogPending=(async()=>{const [ads,foundNetworks]=await Promise.all([discover(google),admanager.networks()]);const networks=foundNetworks.map(n=>({...n,available:true}));const prior=warehouse.meta('catalog'),selected=config();if(prior&&selected){for(const account of prior.accounts)if(selected.accounts.includes(account.id)&&!ads.accounts.some(a=>a.id===account.id))ads.accounts.push({...account,status:'UNAVAILABLE'});for(const network of prior.networks)if(selected.networks.includes(network.id)&&!networks.some(n=>n.id===network.id))networks.push({...network,available:false});}
  const data={accounts:ads.accounts,managers:ads.managers,networks,warnings:ads.warnings,networks_updated_at:new Date().toISOString(),updated_at:new Date().toISOString(),seeded:false};warehouse.putMeta('catalog',data);return data;})();try{return await catalogPending;}finally{catalogPending=null;}
 }
 async function refreshAccounts(){
  if(catalogPending)return catalogPending;
  catalogPending=(async()=>{const prior=warehouse.meta('catalog')||{accounts:[],networks:[]},ads=await discover(google),selected=config();
   for(const account of prior.accounts)if((selected?.accounts.includes(account.id)||ads.warnings.length)&&!ads.accounts.some(a=>a.id===account.id))ads.accounts.push({...account,status:'UNAVAILABLE'});
   const data={...prior,accounts:ads.accounts,managers:ads.managers,warnings:ads.warnings,updated_at:new Date().toISOString()};warehouse.putMeta('catalog',data);return {...data,settings:config(),links:links()};})();try{return await catalogPending;}finally{catalogPending=null;}
 }
 async function catalog(){return warehouse.meta('catalog')||await refreshCatalog();}
 const payments=createPayments(db,{google,admanager,catalog});
 async function refreshNetworks(){
  if(networksPending)return networksPending;
  networksPending=(async()=>{const prior=await catalog(),found=await admanager.networks(),networks=found.map(n=>({...n,available:true}));for(const n of prior.networks)if(config()?.networks.includes(n.id)&&!networks.some(item=>item.id===n.id))networks.push({...n,available:false});const data={...prior,networks,networks_updated_at:new Date().toISOString()};warehouse.putMeta('catalog',data);return {...data,settings:config(),links:links()};})();try{return await networksPending;}finally{networksPending=null;}
 }
 function defaults(data){return config()||{accounts:data.accounts.filter(a=>a.status==='ENABLED').map(a=>a.id),networks:data.networks.map(n=>n.id)};}
 const selectedNetworks=()=>{
  const data=warehouse.meta('catalog')||{accounts:[],networks:[]};
  const selected=new Set(defaults(data).networks);
  return data.networks.filter(network=>selected.has(network.id));
 };
 const push=createPushReport(db,{warehouse,admanager,deductions,networks:selectedNetworks});
 const whatsapp=createWhatsAppReport(db,{warehouse,admanager,deductions,networks:selectedNetworks});
 function scopeFrom(body,data,{dates=true}={}){
  if(dates){dateRange(body.start,body.end);if(body.end>today())throw new AdsError('A data final não pode estar no futuro.',{status:400});}
  for(const [field,available]of [['accounts',data.accounts],['networks',data.networks]])if(!Array.isArray(body[field])||!body[field].length||body[field].length>120||new Set(body[field]).size!==body[field].length||body[field].some(v=>!available.some(a=>a.id===v)))throw new AdsError('Selecione contas e redes disponíveis.',{status:400});
  return {...(dates?{start:body.start,end:body.end}:{}),accounts:body.accounts,networks:body.networks};
 }
 function getRun(rid){if(!/^[a-f0-9]{32}$/.test(rid||''))throw new AdsError('Sincronização inválida.',{status:400});const r=db.prepare('SELECT * FROM roi_runs WHERE id=?').get(rid);if(!r)throw new AdsError('Relatório não encontrado.',{status:404});return {...r,config:JSON.parse(r.config),result:r.result?campaignDates.enrich(applyDeductions(JSON.parse(r.result),deductions.read())):null};}
 function databaseReport(scope){const result=campaignDates.enrich(applyDeductions(warehouse.read(scope,links(),warehouse.meta('catalog')||{}),deductions.read()));result.warnings.push(...(warehouse.meta('collection_warnings')||[]).filter(warning=>warning!==fxWarning));return {id:'database',database:true,status:'done',start:scope.start,end:scope.end,config:{...scope,links:links()},result};}
 function runningJob(){return db.prepare("SELECT id,progress FROM roi_runs WHERE status='running' ORDER BY created DESC LIMIT 1").get()||null;}
 function launch(scope,{mode='manual',plan=null}={}){
  if(active)throw new AdsError('Há uma atualização em andamento.',{status:409});active=true;
  const rid=id(),rules=links();db.prepare('INSERT INTO roi_runs VALUES (?,?,?,?,?,?,?,?,?,?)').run(rid,'running',scope.start,scope.end,JSON.stringify({...scope,links:rules,mode}),null,'Preparando atualização em segundo plano…',null,new Date().toISOString(),null);
  const promise=collect(rid,scope,rules,plan).catch(()=>{db.prepare("UPDATE roi_runs SET status='error',error='A coleta falhou. Os dados e relatórios anteriores foram preservados.',finished=? WHERE id=?").run(new Date().toISOString(),rid);return {complete:false};}).finally(()=>{active=false;});
  return {id:rid,promise};
 }
 async function collect(run,scope,rules,plan){
  const captureDay=today(),startedAt=new Date().toISOString();
  const progress=message=>db.prepare('UPDATE roi_runs SET progress=? WHERE id=?').run(message,run);
  let data=warehouse.meta('catalog')||{accounts:[],networks:[],warnings:[]},catalogError='';if(getRun(run).config.mode==='manual'&&!plan)try{progress('Atualizando catálogo de contas e redes…');data=await refreshCatalog();}catch{catalogError='O catálogo não pôde ser atualizado; foram mantidas as fontes já conhecidas.';}
  const tasks=plan||[...scope.accounts.map(source=>({kind:'ads',source,start:scope.start,end:scope.end})),...scope.networks.map(source=>({kind:'gam',source,start:scope.start,end:scope.end}))];
  const ads=tasks.filter(t=>t.kind==='ads'),gam=tasks.filter(t=>t.kind==='gam');let cursor=0,done=0;
  const collectAds=async()=>{for(;;){const task=ads[cursor++];if(!task)break;const account=data.accounts.find(a=>a.id===task.source);try{if(!account)throw Error('Fonte indisponível');const facts=await loadCosts(google,account,task.start,task.end);warehouse.saveSource('ads',task.source,task.start,task.end,facts);try{await campaignDates.capture(account,facts);}catch{/* Dates are independent from financial coverage. */}}catch(error){warehouse.failSource('ads',task.source,task.start,task.end,adsCollectionError(error));}done++;progress(`Google Ads: ${done} de ${ads.length} coletas concluídas`);}};
  const outcomes=await Promise.allSettled(Array.from({length:Math.min(3,ads.length)},collectAds));
  if(outcomes.some(outcome=>outcome.status==='rejected'))throw Error('Falha ao registrar a coleta do Google Ads.');
  const keysCache=new Map();
  for(const task of gam){const network=data.networks.find(n=>n.id===task.source);try{
   if(!network)throw new AdsError('Rede indisponível.');progress('Ad Manager: '+network.name);
   if(!keysCache.has(network.id))keysCache.set(network.id,await admanager.keys(network.id));const key=keysCache.get(network.id).find(k=>k.name==='utm_campaign');if(!key||key.reportableType==='OFF')throw new AdsError('utm_campaign não está habilitada nesta rede.');
   // A newly enabled custom dimension omits prior impressions. Legacy key-values remain available for CUSTOM_DIMENSION keys and preserve campaign history.
   const report=await admanager.report(network.id,{start:task.start,end:task.end,key:key.id,mode:'CUSTOM_CRITERIA',progress:m=>progress(network.name+': '+m),restRecovery:campaignRevenueRecovery(network.id)});warehouse.saveSource('gam',task.source,task.start,task.end,revenueFacts(report,network).map(f=>({...f,report_mode:report.mode})));
  }catch(e){warehouse.failSource('gam',task.source,task.start,task.end,e instanceof AdsError?e.message:'Não foi possível consultar a rede Ad Manager.');}}
  let fxError='';try{progress('Atualizando cotação diária…');warehouse.saveRates(await rates(scope.start,scope.end));}catch{fxError=fxWarning;}
  const result=warehouse.read(scope,rules,data);if(catalogError)result.warnings.push(catalogError);if(fxError)result.warnings.push(fxError);
  let updatesWarning='';try{campaignUpdates.capture({cycle:run,day:captureDay,scope,rules,catalog:data,started_at:startedAt,mode:getRun(run).config.mode||'manual'});}catch{updatesWarning='O histórico de evolução desta coleta não pôde ser salvo. Os relatórios financeiros foram preservados.';result.warnings.push(updatesWarning);}
  const manual=getRun(run).config.mode==='manual',stored=manual?result:{database:true,data_coverage:result.data_coverage,warnings:result.warnings,updated_at:result.updated_at,sources:result.sources};warehouse.putMeta('collection_warnings',[catalogError,fxError,updatesWarning].filter(Boolean));
  db.prepare("UPDATE roi_runs SET status='done',result=?,progress='Concluído',finished=? WHERE id=?").run(JSON.stringify(stored),new Date().toISOString(),run);warehouse.putMeta('last_collection',{at:new Date().toISOString(),run,complete:result.data_coverage.complete,stale:result.data_coverage.stale_days>0});return {complete:result.data_coverage.complete&&!result.data_coverage.stale_days&&!fxError&&!catalogError};
 }
 const placements=createPlacements(db,{google,admanager,catalog,settings:()=>defaults(warehouse.meta('catalog')||{accounts:[],networks:[]}),warehouse,loadRates:rates,autoSync:()=>automations().placements,hourlySync:()=>automations().placements_hourly,historicalRange:()=>{const sync=warehouse.meta('auto_sync')||{};return automations().history&&!sync.running&&sync.last_deep_day===today()?{start:shiftDay(today(),-6),end:today()}:null;},hourlyCycle:()=>{const settings=automations();if(!settings.ads&&!settings.gam)return new Date(Math.floor(Date.now()/3600000)*3600000).toISOString();const sync=warehouse.meta('auto_sync')||{},slot=sync.last_regular_at||sync.last_attempt;if(sync.running||!slot||Date.now()-Date.parse(slot)>=3600000)return null;return slot;},isBusy:()=>active||Boolean(manualImports?.activeJobs()),baseline:({account,campaign,start,end})=>{const result=databaseReport({start,end,...defaults(warehouse.meta('catalog')||{accounts:[],networks:[]})}).result,rows=result.rows.filter(r=>r.account===account&&r.campaign===campaign);return {cost:rows.length&&rows.every(r=>r.cost!=null)?rows.reduce((s,r)=>s+r.cost,0):null,revenue:result.data_coverage.complete&&!result.data_coverage.stale_days&&rows.length&&rows.every(r=>r.revenue!=null&&!r.ambiguous)?rows.reduce((s,r)=>s+(r.gross_revenue??r.revenue),0):null,deductions:deductions.read(),deduction_days:rows.flatMap(r=>r.deduction_days||[])};}});
 async function executeImport(task){
  const data=warehouse.meta('catalog')||{accounts:[],networks:[]},account=data.accounts.find(a=>a.id===task.source),network=data.networks.find(n=>n.id===task.source),{start,end}=task;
  if(task.kind==='fx'){try{warehouse.saveRates(await rates(start,end));}catch{throw new AdsError(fxWarning,{status:502});}return;}
  if(task.kind.startsWith('ads-')&&!account||task.kind.startsWith('gam-')&&!network)throw new AdsError('Fonte não está mais disponível no catálogo.',{status:400});
  if(task.kind==='ads-roi'){try{const facts=await loadCosts(google,account,start,end);warehouse.saveSource('ads',account.id,start,end,facts);try{await campaignDates.capture(account,facts);}catch{/* Dates are independent from financial coverage. */}}catch(error){const message=adsCollectionError(error);warehouse.failSource('ads',account.id,start,end,message);throw new AdsError(message,{status:502});}return;}
  if(task.kind==='ads-placements'){try{await placements.importAccount(account,start,end);}catch(error){throw new AdsError(adsCollectionError(error),{status:502});}return;}
  if(task.kind==='gam-roi'){try{const key=(await admanager.keys(network.id)).find(k=>k.name==='utm_campaign'&&k.reportableType!=='OFF');if(!key)throw new AdsError('utm_campaign não está habilitada nesta rede.',{status:422});const report=await admanager.report(network.id,{start,end,key:key.id,mode:'CUSTOM_CRITERIA',restRecovery:campaignRevenueRecovery(network.id)});warehouse.saveSource('gam',network.id,start,end,revenueFacts(report,network).map(f=>({...f,report_mode:report.mode})));}catch(error){const message=error instanceof AdsError?error.message:'Não foi possível consultar a rede Ad Manager.';warehouse.failSource('gam',network.id,start,end,message);throw new AdsError(message,{status:502});}return;}
  if(task.kind==='gam-placements')return placements.importNetwork(network,start,end);
  if(task.kind==='gam-push')return push.importNetwork(network,start,end);
  if(task.kind==='gam-whatsapp')return whatsapp.importNetwork(network,start,end);
  throw new AdsError('Tipo de importação inválido.',{status:400});
 }
 manualImports=createManualImports(db,{catalog:()=>warehouse.meta('catalog')||{accounts:[],networks:[]},isBusy:()=>active||placements.activeJobs()>0||push.activeJobs()>0||whatsapp.activeJobs()>0,execute:executeImport});
 const recovery=createGamRecovery(db);
 let recoveryTimer;
 async function recoverPending(){
  if(active||manualImports.activeJobs()||placements.activeJobs())return;
  const settings=automations(),selected=defaults(warehouse.meta('catalog')||{accounts:[],networks:[]});
  const task=recovery.claim({networks:selected.networks,roi:settings.gam,placements:settings.placements_hourly,day:today()});
  if(!task)return;
  active=true;
  try{await executeImport({...task,start:task.day,end:task.day});}
  catch{/* The importer records the reason on the source day. */}
  finally{active=false;}
 }

 const health=createCampaignHealth(storage,{context:()=>({catalog:warehouse.meta('catalog')||{accounts:[],networks:[]},scope:defaults(warehouse.meta('catalog')||{accounts:[],networks:[]}),revision:warehouse.revision()}),report:scope=>databaseReport(scope).result,changes:campaignChanges.list});
 const alerts=campaignAlerts(db);
 let budgetTimer=null,alertTimer=null,alertRevision='';
 function evaluateAlerts(){
  if(!automations().health_alerts||active||manualImports.activeJobs())return;
  const config=health.settings(),scoped=defaults(warehouse.meta('catalog')||{accounts:[],networks:[]});
  const signature=JSON.stringify([today(),config.revision,warehouse.revision(),scoped,deductions.read()]);
  if(signature===alertRevision)return;
  const opted=[config.rules,...config.overrides.map(o=>o.rules)].some(r=>r.notify?.some(k=>r.enabled.includes(k)));
  if(opted&&(!scoped.accounts.length||!scoped.networks.length))return;
  alerts.evaluate(config,opted?health.prepare({},true):{rows:[]});
  alertRevision=signature;
 }
 function tickAlerts(){
  try{evaluateAlerts();}catch(error){console.error('Falha ao avaliar alertas de saúde:',error.message);}
 }
 const analysis=createCampaignAnalysis(storage,{catalog,scope:()=>defaults(warehouse.meta('catalog')||{accounts:[],networks:[]}),report:scope=>databaseReport(scope).result,changes:campaignChanges.list,autoEnabled:()=>automations().analysis,isBusy:()=>active,...(generateAnalysis?{generate:generateAnalysis}:{})});
 const scheduler=createROIScheduler({enabled:()=>{const {ads,gam}=automations();return ads||gam;},reviewHistory:()=>automations().history,read:()=>warehouse.meta('auto_sync'),write:value=>warehouse.putMeta('auto_sync',value),isBusy:()=>active||Boolean(manualImports?.activeJobs())||placements.activeJobs()>0,day:today,run:async range=>{
  const data=warehouse.meta('catalog')||{accounts:[],networks:[]},selected=defaults(data),settings=automations();
  const scope={start:range.start,end:range.end,accounts:settings.ads?selected.accounts:[],networks:settings.gam?selected.networks:[]};
  if(!scope.accounts.length&&!scope.networks.length)throw Error('Configure as fontes');
  const job=launch(scope,{mode:range.deep?'automatic-deep':'automatic'});
  return await job.promise;
 }});
 async function gridScope(body){const range=gridPeriod(body.site,body.end||today()),data=await catalog();return {...range,scope:scopeFrom({...range,...defaults(data)},data)};}
 async function gridData(body,user){const {scope,...range}=await gridScope(body),days=[];for(let date=range.start;date<=range.end;date=shiftDay(date,1))days.push({date,result:databaseReport({...scope,start:date,end:date}).result});return {deductions:days[0]?.result.deductions,...roiGrid({...range,days,...(user?.role==='reader'?{allowed:r=>canCampaign(user,r.account,r.campaign)}:{})}),importing:user?.role==='reader'?false:Boolean(runningJob()),can_import:user?.role!=='reader'};}
 function campaignQuickROI(params){
  const account=params.get('account'),campaign=params.get('campaign'),site=params.get('site')||'';
  if(!/^\d{10}$/.test(account||'')||!/^\d{1,20}$/.test(campaign||''))throw new AdsError('Conta ou campanha inválida.',{status:400});
  const end=today(),start=shiftDay(end,-6);
  const selected=defaults(warehouse.meta('catalog')||{accounts:[],networks:[]});
  const days=[];
  let found=false;
  for(let date=start;date<=end;date=shiftDay(date,1)){
   const result=databaseReport({...selected,start:date,end:date}).result;
   const rows=campaignRows(result,{account,campaign,site});
   const [day]=dailyReport(rows,result.rates,date,date);
   if(day)found=true;
   days.push({date,cost:day?.cost??null,revenue:day?.revenue??null,profit:day?.profit??null,roi:day?.roi??null,ecpm:day?.ecpm??null,pmr:day?.pmr??null,conversion_rate:day?.conversion_rate??null,cost_per_conversion:day?.cost_per_conversion??null});
  }
  return {start,end,days:found?days:[]};
 }
 async function readOnly(request,user){
  const url=new URL(request.url),path=url.pathname.slice('/apps/roi/api'.length);
  const denied=()=>authJSON({error:'Você não tem permissão para esta operação.'},403);
  if(request.method!=='GET')return denied();
  if(path==='/campaign-updates'){
   const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!canCampaign(user,account,campaign))return denied();return authJSON(campaignUpdates.read({account,campaign,site:url.searchParams.get('site')||'',...Object.fromEntries(['day','start','end'].filter(k=>url.searchParams.has(k)).map(k=>[k,url.searchParams.get(k)]))}));
  }
  if(path==='/campaign-quick-roi'){
   if(!canCampaign(user,url.searchParams.get('account'),url.searchParams.get('campaign')))return denied();
   return authJSON(campaignQuickROI(url.searchParams));
  }
  if(path==='/catalog'){
   const data=await catalog(),accounts=data.accounts.filter(a=>canAccount(user,a.id)).map(({id,name,status,currency})=>({id,name,status,currency}));
   return authJSON({accounts,networks:[],warnings:[],settings:{accounts:accounts.map(a=>a.id),networks:[]},links:[],database:true,readonly:true});
  }
  if(path==='/report'){
   const start=url.searchParams.get('start'),end=url.searchParams.get('end');dateRange(start,end);if(end>today())throw new AdsError('A data final não pode estar no futuro.',{status:400});
   if(url.searchParams.get('accounts')?.split(',').some(a=>!canAccount(user,a))||url.searchParams.get('networks'))return denied();
   if(url.searchParams.has('campaign')&&!canCampaign(user,url.searchParams.get('account'),url.searchParams.get('campaign')))return denied();
   const data=await catalog(),selected=defaults(data),run=databaseReport({start,end,...selected});return authJSON(readerReport(run,user));
  }
  if(path==='/status')return authJSON({running:null,latest:null,active_jobs:0,automatic:{enabled:false},revision:warehouse.revision()});
  if(path==='/history')return authJSON({runs:[]});
  if(path==='/campaign-cpas'){
   const accounts=(url.searchParams.get('accounts')||'').split(',').filter(a=>canAccount(user,a));return authJSON({items:cpas.listing(accounts).filter(r=>canCampaign(user,r.account,r.campaign))});
  }
  if(path==='/campaign-budgets'){
   const accounts=(url.searchParams.get('accounts')||'').split(',').filter(Boolean);if(!accounts.length)return authJSON({items:[],warnings:[]});if(accounts.some(a=>!canAccount(user,a)))return denied();
   const result=await budgets.listing(accounts,{refresh:false});return authJSON({items:result.items.filter(r=>canCampaign(user,r.account,r.campaign)).map(({account,campaign,campaign_type,currency,period,micros,updated,stale})=>({account,campaign,campaign_type,currency,period,micros,updated,stale})),warnings:[]});
  }
    if(path==='/roi-grid')return authJSON(await gridData({site:url.searchParams.get('site'),end:url.searchParams.get('end')},user));
  if(path==='/placement-detail'){const body=Object.fromEntries(['account','campaign','start','end','key'].map(k=>[k,url.searchParams.get(k)]));if(!canCampaign(user,body.account,body.campaign))return denied();return authJSON(await placements.channelDetail(body));}
  if(path==='/placement-grid'){const body=Object.fromEntries(['account','campaign','end'].map(k=>[k,url.searchParams.get(k)]));if(!canCampaign(user,body.account,body.campaign))return denied();return authJSON(await placements.grid(body,{reader:true}));}
  if(path==='/placements'||path==='/adgroup-revenue'){const body=Object.fromEntries(['account','campaign','start','end','adgroup'].map(k=>[k,url.searchParams.get(k)]));if(!canCampaign(user,body.account,body.campaign))return denied();return authJSON(await placements.read(body,{reader:true,groupsOnly:path==='/adgroup-revenue'}));}
  if(path==='/campaign-analysis'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!canCampaign(user,account,campaign))return denied();return authJSON(await analysis.list(account,campaign,{reader:true}));}
  if(path==='/campaign-pricing'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!canCampaign(user,account,campaign))return denied();return authJSON(campaignPricing.read(account,campaign));}
  if(path==='/campaign-changes'){
   const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!canCampaign(user,account,campaign))return denied();campaignChanges.scope(account,campaign);
   const recent=url.searchParams.get('recent');if(recent!==null&&recent!=='7')throw new AdsError('Período inválido.',{status:400});const end=today();return authJSON({items:recent?campaignChanges.recent(account,campaign,shiftDay(end,-6),end):campaignChanges.list(account,campaign),types:changeTypes});
  }
  if(path==='/google-ads-link'){
   const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!canCampaign(user,account,campaign))return denied();const selected=(await catalog()).accounts.find(a=>a.id===account);if(!selected)return denied();return googleAdsDestination(url,await googleAdsLink(selected,campaign));
  }
  return denied();
 }
 async function saveScriptBatch(body,allowedAccount){
  const data=warehouse.meta('catalog')||{accounts:[]};
  const accounts=allowedAccount?data.accounts.filter(account=>account.id===allowedAccount):data.accounts;
  const batch=await importScriptReport(body,accounts);
  warehouse.saveSource('ads-script',batch.account,batch.start,batch.end,batch.facts,{collectedAt:batch.captured});
  return authJSON({account:batch.account,start:batch.start,end:batch.end,records:batch.facts.length});
 }
 const api=async (request,user)=>{
  const url=new URL(request.url),path=url.pathname.slice('/apps/roi/api'.length),method=request.method;
  if(!['GET','HEAD'].includes(method)&&!sameOrigin(request))return authJSON({error:'Origem não permitida.'},403);
  try{
   if(path==='/health-alerts'||path==='/health-alerts/read'){
    if(!['admin','reader'].includes(user?.role)||!(user.id||user.email))return authJSON({error:'Acesso indisponível.'},403);
    if(path==='/health-alerts'&&method==='GET')return authJSON(alerts.list(user,Number(url.searchParams.get('offset')||0),url.searchParams.get('count')==='1'));
    if(path==='/health-alerts/read'&&method==='POST'&&request.headers.get('content-type')?.startsWith('application/json'))return authJSON(alerts.mark(user,(await request.json()).id));
    return authJSON({error:'Método inválido.'},405);
   }
   if(path==='/whatsapp'&&method==='GET'){
    if(!canWhatsApp(user))return authJSON({error:'Acesso ao relatório de WhatsApp não autorizado.'},403);
    return authJSON(whatsapp.report(Object.fromEntries(url.searchParams),user.role==='admin'?{}:{sites:user.whatsapp_sites,readonly:true}));
   }
   if(['/cpa','/cpa-operation','/cpa-preview','/cpa-apply'].includes(path)&&user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
   if(user?.role==='reader')return await readOnly(request,user);
   if(method==='GET'){
    if(path==='/imports'||path==='/imports/run'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);if(path==='/imports/run')return authJSON(manualImports.get(url.searchParams.get('id')));const data=warehouse.meta('catalog')||{accounts:[],networks:[]};return authJSON({accounts:data.accounts.map(({id,name,status})=>({id,name,status})),networks:data.networks.map(({id,name})=>({id,name})),history:manualImports.history()});}
    if(path==='/health'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);return authJSON({configuration:await health.configuration(),history:health.history(),running:health.history().find(r=>r.status==='running')||null});}
    if(path==='/health/run'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);return authJSON(health.get(url.searchParams.get('id')));}
    if(path==='/account-activity'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);return authJSON(accountActivity.read((await catalog()).accounts));}
    if(path==='/site-push'){
     if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
     const data=warehouse.meta('catalog')||{accounts:[],networks:[]},params=url.searchParams;
     const scope=scopeFrom({start:params.get('start'),end:params.get('end'),accounts:(params.get('accounts')||'').split(','),networks:(params.get('networks')||'').split(',')},data);
     const site=params.get('site');
     if(!site||site.length>253)throw new AdsError('Selecione um site.',{status:400});
     return authJSON(push.siteSummary(scope,site,databaseReport(scope).result,data.networks.filter(n=>scope.networks.includes(n.id))));
    }
    if(path==='/push'){
     if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
     return authJSON(push.report(Object.fromEntries(url.searchParams)));
    }
    if(path==='/automacoes'){
     if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
     return authJSON(automations());
    }
    if(path==='/script-report'){
     const start=url.searchParams.get('start'),end=url.searchParams.get('end');
     dateRange(start,end);
     if(end>today())throw new AdsError('A data final não pode estar no futuro.',{status:400});
     const data=warehouse.meta('catalog')||{accounts:[],networks:[]};
     const imported=db.prepare("SELECT DISTINCT source FROM roi_source_days WHERE kind='ads-script' AND day BETWEEN ? AND ?").all(start,end);
     const accounts=imported.map(row=>row.source),networks=defaults(data).networks;
     if(!accounts.length)return authJSON({rows:[],warnings:[],accounts:0});
     const result=applyDeductions(warehouse.read({start,end,accounts,networks},links(),data,{adsKind:'ads-script'}),deductions.read());
     return authJSON({rows:result.rows,warnings:result.warnings,accounts:accounts.length});
    }
    if(path==='/campaign-quick-roi')return authJSON(campaignQuickROI(url.searchParams));
    if(path==='/deductions')return authJSON(deductions.read());
    if(path==='/roi-grid')return authJSON(await gridData({site:url.searchParams.get('site'),end:url.searchParams.get('end')},user));
    if(path==='/placement-detail')return authJSON(await placements.channelDetail(Object.fromEntries(['account','campaign','start','end','key'].map(k=>[k,url.searchParams.get(k)]))));
    if(path==='/placement-grid')return authJSON(await placements.grid(Object.fromEntries(['account','campaign','end'].map(k=>[k,url.searchParams.get(k)]))));
    if(path==='/placements'||path==='/adgroup-revenue')return authJSON(await placements.read(Object.fromEntries(['account','campaign','start','end','adgroup'].map(k=>[k,url.searchParams.get(k)])),{groupsOnly:path==='/adgroup-revenue'}));
    if(path==='/campaign-analysis')return authJSON(await analysis.list(url.searchParams.get('account'),url.searchParams.get('campaign')));
    if(path==='/payments')return authJSON(await payments.list());
    if(path==='/google-ads-link'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!/^\d{10}$/.test(account||'')||!/^\d{1,20}$/.test(campaign||''))throw new AdsError('Conta ou campanha inválida.',{status:400});const data=await catalog(),selected=data.accounts.find(a=>a.id===account);if(!selected)throw new AdsError('Esta conta não está disponível para o painel.',{status:403});return googleAdsDestination(url,await googleAdsLink(selected,campaign));}
    if(path==='/campaign-changes'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');campaignChanges.scope(account,campaign);if(!(await catalog()).accounts.some(a=>a.id===account))throw new AdsError('Conta indisponível para este painel.',{status:403});const recent=url.searchParams.get('recent');if(recent!==null&&recent!=='7')throw new AdsError('Período de alterações inválido.',{status:400});const end=today();return authJSON({items:recent?campaignChanges.recent(account,campaign,shiftDay(end,-6),end):campaignChanges.list(account,campaign),types:changeTypes,...(recent?{start:shiftDay(end,-6),end}: {})});}
    if(path==='/campaign-pricing'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');campaignChanges.scope(account,campaign);if(!(await catalog()).accounts.some(a=>a.id===account))throw new AdsError('Conta indisponível para este painel.',{status:403});return authJSON(campaignPricing.read(account,campaign));}
    if(path==='/campaign-updates'){const account=url.searchParams.get('account'),campaign=url.searchParams.get('campaign');if(!(warehouse.meta('catalog')?.accounts||[]).some(a=>a.id===account))throw new AdsError('Conta indisponível para este painel.',{status:403});return authJSON(campaignUpdates.read({account,campaign,site:url.searchParams.get('site')||'',...Object.fromEntries(['day','start','end'].filter(k=>url.searchParams.has(k)).map(k=>[k,url.searchParams.get(k)]))}));}
    if(path==='/campaign-budgets')return authJSON(await budgets.listing((url.searchParams.get('accounts')||'').split(','),{refresh:false}));
    if(path==='/campaign-cpas')return authJSON({items:cpas.listing((url.searchParams.get('accounts')||'').split(','))});
    if(path==='/cpa')return authJSON(await cpas.read(url.searchParams.get('account'),url.searchParams.get('campaign')));
    if(path==='/cpa-operation')return authJSON(await cpas.status(url.searchParams.get('id')));
    if(path==='/budget'){const budget=await budgets.read(url.searchParams.get('account'),url.searchParams.get('campaign'));return authJSON({...budget,schedule:budgets.lastSchedule(budget.account,budget.resource)});}
    if(path==='/budget-operation')return authJSON(await budgets.status(url.searchParams.get('id')));
    if(path==='/catalog')return authJSON({...await catalog(),settings:config(),links:links(),database:true});
    if(path==='/status'){const latest=db.prepare("SELECT id FROM roi_runs WHERE status='done' ORDER BY created DESC LIMIT 1").get();return authJSON({running:runningJob(),latest:latest?.id||null,active_jobs:(active?1:0)+budgets.activeJobs()+cpas.activeJobs()+analysis.activeJobs()+health.activeJobs()+placements.activeJobs()+push.activeJobs()+whatsapp.activeJobs()+manualImports.activeJobs(),automatic:scheduler.status(),revision:warehouse.revision(),last_collection:warehouse.meta('last_collection')});}
    if(path==='/report'){const data=await catalog(),selected=defaults(data),scope=scopeFrom({start:url.searchParams.get('start'),end:url.searchParams.get('end'),accounts:url.searchParams.has('accounts')?url.searchParams.get('accounts').split(','):selected.accounts,networks:url.searchParams.has('networks')?url.searchParams.get('networks').split(','):selected.networks},data);return authJSON(databaseReport(scope));}
    if(path==='/run')return authJSON(getRun(url.searchParams.get('id')));
    if(path==='/history')return authJSON({runs:db.prepare("SELECT id,status,start,end,progress,error,created FROM roi_runs WHERE json_extract(config,'$.mode') IS NULL OR json_extract(config,'$.mode')='manual' ORDER BY created DESC LIMIT 20").all()});
    return authJSON({error:'Não encontrado.'},404);
   }
   if(!['POST','DELETE'].includes(method))return authJSON({error:'Método não permitido.'},405);
   if(!request.headers.get('content-type')?.startsWith('application/json'))return authJSON({error:'Envie JSON.'},415);
   let body;try{body=await request.json();}catch{throw new AdsError('JSON inválido.',{status:400});}if(!body||typeof body!=='object'||Array.isArray(body))throw new AdsError('Dados inválidos.',{status:400});
   if(path.startsWith('/imports')){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);if(method!=='POST')return authJSON({error:'Método não permitido.'},405);if(path==='/imports/preview')return authJSON(manualImports.preview(body));if(path==='/imports/start')return authJSON(manualImports.start(body,user.email),202);if(path==='/imports/retry')return authJSON(manualImports.start(null,user.email,body.id),202);if(path==='/imports/cancel')return authJSON(manualImports.cancel(body.id));return authJSON({error:'Não encontrado.'},404);}
   if(manualImports.activeJobs()&&['/sync','/roi-grid/refresh','/placement-grid/refresh','/adgroup-revenue/refresh','/placements/refresh','/push/refresh','/whatsapp/refresh','/catalog/refresh','/networks/refresh'].includes(path))throw new AdsError('Há uma importação manual em andamento. Aguarde sua conclusão.',{status:409});
   if(path.startsWith('/health/')){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);if(method!=='POST')return authJSON({error:'Método não permitido.'},405);if(path==='/health/settings')return authJSON(await health.save(body));if(path==='/health/hourly')return authJSON(campaignUpdates.hourly(body,defaults(warehouse.meta('catalog')||{accounts:[],networks:[]}).accounts));if(path==='/health/preview')return authJSON(health.prepare(body));if(path==='/health/analyze')return authJSON(await health.launch(body),202);return authJSON({error:'Não encontrado.'},404);}
   if(path==='/account-activity/refresh'&&method==='POST'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);return authJSON(await accountActivity.refresh(body.account));}
   if(path==='/fx/refresh'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    const {start,end}=body;
    dateRange(start,end);
    if(end>today())throw new AdsError('A data final não pode estar no futuro.',{status:400});
    let quotes;
    try{quotes=await rates(start,end);}catch{throw new AdsError(fxWarning);}
    warehouse.saveRates(quotes);
    return authJSON({days:Object.keys(quotes).length});
   }
   if(path==='/fx/manual'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    const {day,quote_date,rate}=body;
    dateRange(quote_date,day);
    if(day>today()||quote_date<shiftDay(day,-7)||!Number.isFinite(rate)||rate<=0)
     throw new AdsError('Informe a data e o valor da PTAX de venda publicada pelo Banco Central.',{status:400});
    const quote={rate,quote_date,timestamp:quote_date,source:'BCB/PTAX venda (informada manualmente)',previous_day:quote_date!==day};
    if(!warehouse.saveMissingRate(day,quote))throw new AdsError('Já existe uma cotação para este dia. Recarregue o relatório.',{status:409});
    return authJSON({day});
   }
   if(path==='/whatsapp/refresh'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    return authJSON(whatsapp.refresh(body),202);
   }
   if(path==='/push/refresh'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    return authJSON(push.refresh(body),202);
   }
   if(path==='/automacoes'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    if(!Object.hasOwn(body,'health_alerts'))body.health_alerts=automations().health_alerts;
    const keys=Object.keys(automationDefaults);
    if(Object.keys(body).length!==keys.length||keys.some(key=>typeof body[key]!=='boolean'))return authJSON({error:'Configuração inválida.'},400);
    warehouse.putMeta('automation_settings',body);
    return authJSON(automations());
   }
   if(path==='/script-report'&&method==='POST')return await saveScriptBatch(body);
   if(path==='/script-report/token'&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    const account=(warehouse.meta('catalog')?.accounts||[]).find(item=>item.id===body.account);
    if(!account)throw new AdsError('Selecione uma conta cadastrada no ROI.',{status:400});
    const token=randomBytes(32).toString('hex');
    db.prepare('INSERT OR REPLACE INTO roi_script_tokens VALUES (?,?)').run(account.id,hashScriptToken(token));
    return authJSON({token});
   }
   if(path==='/deductions'&&method==='POST'){const saved=deductions.save(body,(await catalog()).networks,user?.email||'administrator');warehouse.touch();return authJSON(saved);}
   if((path==='/roi-grid/ensure'||path==='/ensure')&&method==='POST')return authJSON({id:null},202);
   if(path==='/roi-grid/refresh'&&method==='POST'){const {scope}=await gridScope(body);if(active)return authJSON({id:runningJob()?.id||null},202);const plan=warehouse.missingRanges(scope);if(!plan.length)return authJSON({id:null});return authJSON({id:launch(scope,{mode:'on-demand',plan}).id},202);}
   if((path==='/placement-grid/ensure'||path==='/placements/ensure')&&method==='POST')return authJSON({id:null},202);
   if(path==='/placement-grid/refresh'&&method==='POST')return authJSON(await placements.launch(placements.gridScope(body),{force:true}),202);
   if(path==='/adgroup-revenue/refresh'&&method==='POST')return authJSON(await placements.launch(body,{force:true,groupsOnly:true}),202);
   if(['/placements/exclude','/adgroup-revenue/exclude'].includes(path)&&method==='POST'){
    if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);
    return authJSON(path==='/adgroup-revenue/exclude'?await placements.excludeGroup(body):await placements.exclude(body));
   }
   if(path==='/placements/refresh'&&method==='POST')return authJSON(await placements.launch(body,{force:true}),202);
   if(path==='/campaign-analysis'&&method==='POST')return authJSON(await analysis.launch(body.account,body.campaign),202);
   if(path==='/campaign-analysis/settings'&&method==='POST')return authJSON(await analysis.enable(body.account,body.campaign,body.enabled));
   if(path==='/cpa-preview'&&method==='POST')return authJSON(await cpas.preview(body));
   if(path==='/cpa-apply'&&method==='POST')return authJSON(await cpas.apply(body));
   if(path==='/budget-preview'&&method==='POST')return authJSON(await budgets.preview(body));
   if(path==='/budget-schedule'&&method==='POST')return authJSON(await budgets.schedule(body));
   if(path==='/budget-schedule-cancel'&&method==='POST')return authJSON(await budgets.cancelSchedule(body));
   if(path==='/budget-apply'&&method==='POST')return authJSON(await budgets.apply(body));
   if(path==='/campaign-pricing'){if(method!=='POST')return authJSON({error:'Método não permitido.'},405);campaignChanges.scope(body.account,body.campaign);if(!(await catalog()).accounts.some(a=>a.id===body.account))throw new AdsError('Conta indisponível para este painel.',{status:403});return authJSON(campaignPricing.save(body));}
   if(path==='/campaign-changes'){campaignChanges.scope(body.account,body.campaign);if(!(await catalog()).accounts.some(a=>a.id===body.account))throw new AdsError('Conta indisponível para este painel.',{status:403});return authJSON(method==='DELETE'?campaignChanges.remove(body):campaignChanges.save(body));}
   if(path==='/catalog/refresh'&&method==='POST'){if(user?.role!=='admin')return authJSON({error:'Acesso exclusivo do administrador.'},403);return authJSON(await refreshAccounts());}
   if(path==='/networks/refresh'&&method==='POST')return authJSON(await refreshNetworks());
   if(path==='/payments/refresh'&&method==='POST')return authJSON(await payments.refresh());
   if(path==='/settings'&&method==='POST'){const selected=scopeFrom(body,await catalog(),{dates:false});db.prepare('INSERT OR REPLACE INTO roi_settings VALUES (1,?)').run(JSON.stringify(selected));return authJSON({settings:selected});}
   if(path==='/links'&&method==='DELETE'){if(typeof body.id!=='string'||!/^[a-f0-9]{32}$/.test(body.id))throw new AdsError('Vínculo inválido.',{status:400});db.prepare('DELETE FROM roi_links WHERE id=?').run(body.id);warehouse.touch();return authJSON({links:links()});}
   if(path==='/links'&&method==='POST'){
    const data=await catalog();if(!data.networks.some(n=>n.id===body.network)||!data.accounts.some(a=>a.id===body.account)||!/^\d{1,20}$/.test(body.campaign||'')||typeof body.utm!=='string'||body.utm.length<1||body.utm.length>1000||typeof body.site!=='string'||site(body.site)!==body.site)throw new AdsError('Confira rede, domínio, UTM, conta e ID da campanha.',{status:400});
    const old=db.prepare('SELECT id FROM roi_links WHERE network=? AND site=? AND utm=?').get(body.network,body.site,body.utm);db.prepare('INSERT OR REPLACE INTO roi_links VALUES (?,?,?,?,?,?)').run(old?.id||id(),body.network,body.site,body.utm,body.account,body.campaign);warehouse.touch();return authJSON({links:links()});
   }
   if(path==='/sync'&&method==='POST'){
    const scope=scopeFrom(body,await catalog());if(active)throw new AdsError('Há uma atualização em andamento.',{status:409});
    db.prepare('INSERT OR REPLACE INTO roi_settings VALUES (1,?)').run(JSON.stringify({accounts:scope.accounts,networks:scope.networks}));const job=launch(scope);return authJSON({id:job.id},202);
   }
   return authJSON({error:'Não encontrado.'},404);
  }catch(e){return authJSON({error:e instanceof AdsError?e.message:'Não foi possível concluir a consulta.'},e instanceof AdsError?e.status:502);}
 };
 api.userCatalog=catalog;
 api.scriptAccount=authorization=>{
  const token=/^Bearer ([a-f0-9]{64})$/.exec(authorization||'')?.[1];
  return token?db.prepare('SELECT account FROM roi_script_tokens WHERE digest=?').get(hashScriptToken(token))?.account:null;
 };
 api.receiveScriptBatch=async(request,account)=>{
  const enabled=automations().script;
  if(request.method==='GET')return authJSON({enabled});
  if(!enabled)return authJSON({error:'Envio automático pausado no painel.'},409);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return authJSON({error:'Envie JSON.'},415);
  try{return await saveScriptBatch(await request.json(),account);}
  catch(error){return authJSON({error:error instanceof AdsError?error.message:'Não foi possível importar o lote.'},error instanceof AdsError?error.status:error instanceof SyntaxError?400:500);}
 };
 api.userCampaigns=async account=>{
  if(typeof account!=='string'||!/^\d{10}$/.test(account))throw new AdsError('Conta inválida.',{status:400});const a=(await catalog()).accounts.find(a=>a.id===account);if(!a)throw new AdsError('Conta indisponível.',{status:403});
  const rows=await google.search(a.id,"SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.status FROM campaign WHERE campaign.status != 'REMOVED'",a.mcc);
  return rows.map(r=>({id:String(r.campaign.id),name:r.campaign.name,type:r.campaign.advertisingChannelType,status:r.campaign.status}));
 };
 api.activeJobs=()=>(active?1:0)+budgets.activeJobs()+cpas.activeJobs()+analysis.activeJobs()+health.activeJobs()+placements.activeJobs()+push.activeJobs()+whatsapp.activeJobs()+manualImports.activeJobs();api.startAuto=()=>{if(!budgetTimer){budgetTimer=setInterval(()=>void budgets.runDue().catch(()=>console.error('Falha ao consultar agendamentos de orçamento.')),5000);budgetTimer.unref?.();}if(!alertTimer){alertTimer=setInterval(tickAlerts,60000);alertTimer.unref?.();}scheduler.start();analysis.start();placements.start();if(!recoveryTimer){recoveryTimer=setInterval(()=>void recoverPending().catch(()=>{}),60000);recoveryTimer.unref?.();}};api.stopAuto=()=>{clearInterval(budgetTimer);budgetTimer=null;clearInterval(alertTimer);alertTimer=null;clearInterval(recoveryTimer);recoveryTimer=null;manualImports.stop();scheduler.stop();analysis.stop();health.stop();placements.stop();};api.automaticTick=()=>scheduler.tick();return api;
}

function googleAdsDestination(requestURL, destination){
 if(requestURL.searchParams.get('format')==='json')return authJSON({url:destination});
 return new Response(null,{status:303,headers:{Location:destination,'Cache-Control':'private, no-store',Vary:'Cookie'}});
}
