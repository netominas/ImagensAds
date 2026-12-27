import {gamFailureDates} from './gam-recovery.mjs';
import {importPlacementAccount} from './placement-import.mjs';
import {placementGridPeriod,placementGrid} from './placement-grid.mjs';
import {randomBytes} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {dateRange} from './admanager.mjs';
import {daysBetween,shiftDay} from './warehouse.mjs';
import {today,toBRL} from './fx.mjs';
import {placementKey,contentFacts,placementReport,adgroupRevenueReport} from './placement-model.mjs';

import {createPlacementExclusions,displayTargets} from './placement-exclusions.mjs';

const saoPauloHour = new Intl.DateTimeFormat('sv-SE',{
 timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'
});

export function createPlacements(db,{google,admanager,catalog,settings,warehouse,baseline,loadRates,autoSync=false,hourlySync=false,hourlyCycle,historicalRange=()=>null,isBusy=()=>false,clock=()=>Date.now()}={}){
 const exclusions=createPlacementExclusions(db,google);
 const isAutoEnabled=()=>typeof autoSync==="function"?autoSync():autoSync;
 const hourlyEnabled=()=>typeof hourlySync==='function'?hourlySync():hourlySync;
 const cycleSlot=()=>hourlyCycle?hourlyCycle():new Date(Math.floor(clock()/3600000)*3600000).toISOString();
 let active=false,timer,initial,drain,pending=null,ticking=false,stopped=false;
 db.exec(`CREATE TABLE IF NOT EXISTS roi_placement_days(kind TEXT NOT NULL,source TEXT NOT NULL,day TEXT NOT NULL,data TEXT,updated TEXT,error TEXT,last_attempt TEXT NOT NULL,PRIMARY KEY(kind,source,day));
 CREATE TABLE IF NOT EXISTS roi_placement_jobs(id TEXT PRIMARY KEY,account TEXT NOT NULL,campaign TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,status TEXT NOT NULL,progress TEXT NOT NULL,error TEXT,created TEXT NOT NULL,finished TEXT);
 CREATE TABLE IF NOT EXISTS roi_placement_subscriptions(account TEXT NOT NULL,campaign TEXT NOT NULL,touched TEXT NOT NULL,last_attempt TEXT,PRIMARY KEY(account,campaign));`);
 db.exec('CREATE TABLE IF NOT EXISTS roi_placement_auto_cycles(kind TEXT NOT NULL,source TEXT NOT NULL,slot TEXT NOT NULL,PRIMARY KEY(kind,source));');
 const attempted=(kind,source,slot)=>db.prepare('SELECT slot FROM roi_placement_auto_cycles WHERE kind=? AND source=?').get(kind,source)?.slot===slot;
 const mark=(kind,source,slot)=>db.prepare('INSERT OR REPLACE INTO roi_placement_auto_cycles VALUES (?,?,?)').run(kind,source,slot);
 db.prepare("UPDATE roi_placement_jobs SET status='error',error='Coleta interrompida pelo reinício. Os dados anteriores foram preservados.',finished=? WHERE status='running'").run(new Date(clock()).toISOString());
 const stamp=()=>new Date(clock()).toISOString(),source=(account,campaign)=>account+':'+campaign;
 async function validate(body){const {account,campaign,start,end}=body;dateRange(start,end);if(end>today()||typeof account!=='string'||!/^\d{10}$/.test(account)||typeof campaign!=='string'||!/^\d{1,20}$/.test(campaign))throw new AdsError('Conta, campanha ou período inválido.',{status:400});const data=await catalog(),selected=data.accounts.find(a=>a.id===account);if(!selected)throw new AdsError('Conta indisponível para este painel.',{status:403});return {account: selected,data,networks:data.networks.filter(n=>settings().networks.includes(n.id))};}
 function stored(kind,id,start,end){return db.prepare('SELECT * FROM roi_placement_days WHERE kind=? AND source=? AND day BETWEEN ? AND ? ORDER BY day').all(kind,id,start,end);}
 function plan(kind,id,start,end,force=false,excluded=new Set()){const rows=new Map(stored(kind,id,start,end).map(r=>[r.day,r])),ranges=[];let range;
  for(const day of daysBetween(start,end)){if(excluded.has(day)){range=null;continue;}const r=rows.get(day),ttl=day<shiftDay(today(),-7)?86400000:1800000,missing=force||!r?.data||!r.updated||clock()-Date.parse(r.updated)>ttl;
   if(!missing){range=null;continue;}if(!force&&r?.error&&clock()-Date.parse(r.last_attempt)<300000){range=null;continue;}
   if(!range||daysBetween(range.start,day).length>7){range={start:day,end:day};ranges.push(range);}else range.end=day;
  }return ranges;
 }
 function save(kind,id,range,dataForDay){db.exec('BEGIN IMMEDIATE');try{const insert=db.prepare('INSERT OR REPLACE INTO roi_placement_days VALUES (?,?,?,?,?,NULL,?)'),now=stamp();for(const day of daysBetween(range.start,range.end))insert.run(kind,id,day,JSON.stringify(dataForDay(day)),now,now);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
 function fail(kind,id,range,error){const insert=db.prepare('INSERT INTO roi_placement_days VALUES (?,?,?,NULL,NULL,?,?) ON CONFLICT(kind,source,day) DO UPDATE SET error=excluded.error,last_attempt=excluded.last_attempt');for(const day of daysBetween(range.start,range.end))insert.run(kind,id,day,error,stamp());}
 async function adsRange(account,campaign,range){
  const filter=`campaign.id=${campaign} AND segments.date BETWEEN '${range.start}' AND '${range.end}'`,fields='metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.average_cpc, metrics.conversions, metrics.interactions, metrics.conversions_from_interactions_rate, metrics.cost_per_conversion';
  const customer=(await google.search(account.id,'SELECT customer.currency_code, customer.time_zone FROM customer',account.mcc))[0]?.customer;if(!customer)throw Error('No customer');
  const metadata=(await google.search(account.id,`SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.id=${campaign}`,account.mcc))[0]?.campaign;
  if(!metadata||!['DISPLAY','DEMAND_GEN'].includes(metadata.advertisingChannelType))throw new AdsError('Este relatório está disponível para campanhas de Display e Geração de Demanda.',{status:400});
  const totals=await google.search(account.id,`SELECT campaign.id, segments.date, ${fields} FROM campaign WHERE ${filter}`,account.mcc);
  const rows=await google.search(account.id,`SELECT campaign.id, ad_group.id, ad_group.name, group_placement_view.placement, group_placement_view.placement_type, group_placement_view.target_url, segments.date, ${fields} FROM group_placement_view WHERE ${filter}`,account.mcc);
  const fact=r=>{const m=r.metrics||{};return {account:account.id,campaign,date:r.segments.date,currency:customer.currencyCode,timezone:customer.timeZone,cost:Number(m.costMicros||0)/1e6,impressions:Number(m.impressions||0),clicks:Number(m.clicks||0),ads_metrics:{clicks:Number(m.clicks||0),average_cpc:Number(m.averageCpc||0)/1e6,interactions:Number(m.interactions||0),conversions:Number(m.conversions||0),conversion_rate:Number(m.conversionsFromInteractionsRate||0),cost_per_conversion:Number(m.costPerConversion||0)/1e6}};};
  const parsed=rows.map(r=>({...fact(r),adgroup:r.adGroup?.id?String(r.adGroup.id):null,adgroup_name:r.adGroup?.name||null,placement:r.groupPlacementView.placement||'Other',type:r.groupPlacementView.placementType||'UNKNOWN',placement_key:placementKey(r.groupPlacementView.placement,r.groupPlacementView.placementType)}));
  if([...parsed,...totals.map(fact)].some(f=>!Number.isFinite(f.cost)||f.cost<0||!Number.isFinite(f.clicks)||f.clicks<0))throw Error('Invalid metrics');
  save('ads',source(account.id,campaign),range,day=>({placements:parsed.filter(f=>f.date===day),totals:totals.filter(r=>r.segments.date===day).map(fact),name:metadata.name,type:metadata.advertisingChannelType}));
  try{await groupTotalsRange(account,campaign,range,customer);return true;}catch{fail('adgroup',source(account.id,campaign),range,'Não foi possível atualizar o custo total dos grupos no Google Ads. Dados anteriores preservados.');return false;}
 }
 async function groupTotalsRange(account,campaign,range,customer){
   const raw=await google.search(account.id,`SELECT campaign.id, ad_group.id, ad_group.name, segments.date, metrics.cost_micros FROM ad_group WHERE campaign.id=${campaign} AND segments.date BETWEEN '${range.start}' AND '${range.end}'`,account.mcc);
   const facts=raw.map(r=>({account:account.id,campaign:campaign,adgroup:String(r.adGroup?.id||''),adgroup_name:r.adGroup?.name||null,date:r.segments?.date,cost:Number(r.metrics?.costMicros??NaN)/1e6,currency:customer.currencyCode,timezone:customer.timeZone}));
   if(facts.some(f=>!/^\d{1,20}$/.test(f.adgroup)||!f.date||f.date<range.start||f.date>range.end||!Number.isFinite(f.cost)||f.cost<0))throw Error('Invalid group cost');
   save('adgroup',source(account.id,campaign),range,day=>({facts:facts.filter(f=>f.date===day),currency:customer.currencyCode,timezone:customer.timeZone}));
 }
 async function gamRange(network,range,key){
  const report=await admanager.report(network.id,{...range,key:key.id,mode:String(key.reportableType).includes('DIMENSION')?'CUSTOM_DIMENSION':'CUSTOM_CRITERIA'}),facts=contentFacts(report,network);
  save('gam',network.id,range,day=>({facts:facts.filter(f=>f.date===day),report_id:report.report_id,key:key.id}));
 }
 async function read(body,{reader=false,groupsOnly=false}={},validated=null){
  if(body.adgroup!=null&&!/^(unknown|[0-9]{1,20})$/.test(body.adgroup))throw new AdsError('Grupo inválido.',{status:400});
  const {account: a,networks}=validated??await validate(body),{account,campaign,start,end}=body,count=daysBetween(start,end).length,ads=[],revenues=[],totals=[],sources=[],times=[],adsDays=[];let complete=!!networks.length,stale=false;
  for(const [kind,id,label] of [['ads',source(account,campaign),'Google Ads'],...networks.map(n=>['gam',n.id,'Ad Manager · '+n.name])]){
   const records=stored(kind,id,start,end),has=records.filter(r=>r.data).length,failed=records.some(r=>r.error);complete=complete&&has===count;stale=stale||failed;sources.push({name:reader?(kind==='ads'?'Google Ads':'Ad Manager'):label,complete:has===count,error:kind==='gam'&&failed?gamFailureDates(records):records.find(r=>r.error)?.error||null});
   for(const r of records){if(!r.data)continue;times.push(r.updated);const data=JSON.parse(r.data);if(kind==='ads'){adsDays.push({...data,day:r.day});ads.push(...data.placements);totals.push(...data.totals);}else revenues.push(...data.facts.filter(f=>f.campaign===campaign));}
  }
  const owned=adsDays.some(day=>['DISPLAY','DEMAND_GEN'].includes(day.type));if(!owned&&!(groupsOnly&&stored('adgroup',source(account,campaign),start,end).some(r=>r.data))&&!(groupsOnly&&db.prepare("SELECT 1 FROM roi_daily_facts WHERE kind='ads' AND source=? AND json_extract(data,'$.campaign')=? LIMIT 1").get(account,campaign)))revenues.length=0;
  const rates=warehouse.readRates(start,end);
  const collision=Boolean(db.prepare("SELECT 1 FROM roi_daily_facts WHERE kind='ads' AND json_extract(data,'$.campaign')=? AND source!=? LIMIT 1").get(campaign,account));
  if(reader&&collision)revenues.length=0;
  const report=placementReport({...body,ads,revenues,totals,rates,complete,stale,collision,baseline:baseline?.(body)}),job=db.prepare('SELECT status,progress,error,start,end,created,finished FROM roi_placement_jobs WHERE account=? AND campaign=? ORDER BY created DESC LIMIT 1').get(account,campaign)||null;
  if([...ads,...totals,...revenues].some(fact=>fact.currency==='USD'&&rates[fact.date]?.cached))report.warnings.push('Conversão provisória pela última PTAX disponível no banco.');
  const publicSources=reader?[{name:'Google Ads',complete:sources[0]?.complete||false,error:sources[0]?.error||null},{name:'Ad Manager',complete:sources.slice(1).length>0&&sources.slice(1).every(s=>s.complete),error:sources.slice(1).some(s=>s.error)?'Uma fonte de receita não pôde ser atualizada.':null}]:sources;
  const gamWarnings=publicSources.slice(1).filter(s=>s.error).map(s=>s.name+' · '+s.error);
  report.warnings.push(...gamWarnings);
  if(groupsOnly){
   const detailRecords=stored('adgroup-placement',source(account,campaign),start,end),detailsByDay=new Map(),oldDetails=stored('ads',source(account,campaign),start,end);
   // Both collectors contain group placements. Use the latest observation per day,
   // including its failure state, instead of privileging the old dedicated cache.
   for(const r of [...detailRecords,...oldDetails]){if(!r.data)continue;const data=JSON.parse(r.data),facts=r.kind==='ads'?data.placements:data.facts;if(!Array.isArray(facts)||!facts.every(f=>f.adgroup))continue;const previous=detailsByDay.get(r.day),observed=x=>Math.max(Date.parse(x.updated)||0,Date.parse(x.error?x.last_attempt:x.updated)||0);if(!previous||observed(r)>=observed(previous.record))detailsByDay.set(r.day,{facts,record:r});}
   const chosenDetails=[...detailsByDay.values()],detailError=chosenDetails.find(r=>r.record.error)?.record.error||null;
   const groupAds=chosenDetails.flatMap(r=>r.facts),records=stored('adgroup',source(account,campaign),start,end),groupTotals=records.flatMap(r=>r.data?JSON.parse(r.data).facts:[]),costComplete=records.filter(r=>r.data).length===count,costStale=records.some(r=>r.error),gamSources=publicSources.slice(1),gamComplete=gamSources.length>0&&gamSources.every(s=>s.complete&&!s.error),placementComplete=detailsByDay.size===count&&!detailError;
   const groupCosts={name:'Google Ads · custo total por grupo',complete:costComplete,error:records.find(r=>r.error)?.error||null};
   const grouped=adgroupRevenueReport({...body,ads:groupAds,revenues,groupTotals,rates,collision,costComplete,costStale,gamComplete,placementComplete,groupTimezones:[...new Set(records.flatMap(r=>r.data?[JSON.parse(r.data).timezone]:[]))],baseline:baseline?.(body)});
   if(!reader && adsDays.some(day=>day.type==='DISPLAY')){
    const confirmed=exclusions.confirmedGroups(account,campaign),byGroup=new Map();
    for(const fact of groupAds){
     if(!byGroup.has(fact.adgroup))byGroup.set(fact.adgroup,[]);
     byGroup.get(fact.adgroup).push(fact);
    }
    for(const group of grouped.rows){
     if(!group.id)continue;
     const rows=new Map(group.placements.map(row=>[row.key,row]));
     const targets=displayTargets([{type:'DISPLAY',placements:byGroup.get(group.id)||[]}]);
     for(const [host,key] of targets){
      const row=rows.get(key);
      if(row)(row.exclusion_targets??=[]).push({host,confirmed:confirmed.has(group.id+':'+host)});
     }
    }
   }
   return {...grouped,complete:costComplete&&!costStale&&gamComplete,sources:[groupCosts,{name:'Google Ads · placements por grupo',complete:placementComplete,error:detailError},...gamSources],deductions:report.deductions,job:job?.status==='running'?{status:job.status,progress:job.progress}:null,warnings:[...new Set([...gamWarnings,...report.warnings.filter(w=>w.includes('PTAX'))]),...(!costComplete||costStale?['Custo dos grupos pendente ou com falha na coleta. Grupos e placements usam a mesma rotina configurada em Automações.']:[]),...(!placementComplete?['Detalhamento de custo por placement/grupo pendente. Isso não altera o custo total do grupo.']:[]),...(!gamComplete?['Receita parcial: há dias sem coleta completa ou uma atualização do GAM falhou.']:[]),...(collision?['ID de campanha ambíguo entre contas. Receita não exibida.']:[]),'Lucro e ROI consideram a receita identificada pelo ID do grupo. UTMs sem grupo ficam separadas. eCPM e PMR são brutos; receita segue os descontos configurados.'],updated_at:[...times,...records.map(r=>r.updated).filter(Boolean)].sort().at(-1)||null};
  }
  if(!reader){
   const rows=new Map(report.rows.map(row=>[row.key,row])),excluded=exclusions.confirmed(account,campaign);
   for(const [host,key] of displayTargets(adsDays)){
    const row=rows.get(key);
    if(row)(row.exclusion_targets??=[]).push({host,confirmed:excluded.has(host)});
   }
  }
  const currentDay=today();
  if(start<=currentDay&&currentDay<=end){
   const snapshot=adsDays.find(record=>record.day===currentDay);
   const dailySum=facts=>{
    const costs=facts.map(f=>toBRL(f.cost,f.currency,currentDay,rates));
    return costs.every(Number.isFinite)?costs.reduce((sum,cost)=>sum+cost,0):null;
   };
   const campaignCost=start===end?report.coverage.campaign_cost:
    baseline?.({...body,start:currentDay,end:currentDay})?.cost??(snapshot?.totals.length?dailySum(snapshot.totals):null);
   const detailCost=snapshot?dailySum(snapshot.placements):null;
   report.current_day={date:currentDay,undetailed_cost:Number.isFinite(campaignCost)&&Number.isFinite(detailCost)?Math.max(0,campaignCost-detailCost):null};
  }
  return {...report,sources:publicSources,updated_at:times.sort().at(-1)||null,job:job?.status==='running'?{...job,progress:'Atualizando placements e receita por utm_content…'}:job,currency:'BRL',scope:'Campanha inteira · todos os sites',supported:ads.length||totals.length?true:null};
 }
 async function collectGroupCosts(body,account,force,progress,{details=true,excluded=new Set()}={}){
  const ranges=plan('adgroup',source(body.account,body.campaign),body.start,body.end,force,excluded);if(!ranges.length)return true;let customer;
  try{customer=(await google.search(account.id,'SELECT customer.currency_code, customer.time_zone FROM customer',account.mcc))[0]?.customer;if(!customer?.currencyCode||!customer.timeZone)throw Error('No customer');}catch{for(const range of ranges)for(const kind of (details?['adgroup','adgroup-placement']:['adgroup']))fail(kind,source(body.account,body.campaign),range,'Não foi possível consultar a moeda e o fuso da conta no Google Ads.');return false;}
  let ok=true;for(const range of ranges){progress('Consultando custo total por grupo no Google Ads…');try{
   await groupTotalsRange(account,body.campaign,range,customer);
  }catch{fail('adgroup',source(body.account,body.campaign),range,'Não foi possível atualizar o custo total dos grupos no Google Ads. Dados anteriores preservados.');ok=false;}
   if(!details)continue;
   try{progress('Consultando placements por grupo no Google Ads…');const raw=await google.search(account.id,`SELECT campaign.id, ad_group.id, ad_group.name, group_placement_view.placement, group_placement_view.placement_type, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.average_cpc, metrics.conversions, metrics.interactions, metrics.conversions_from_interactions_rate, metrics.cost_per_conversion FROM group_placement_view WHERE campaign.id=${body.campaign} AND segments.date BETWEEN '${range.start}' AND '${range.end}'`,account.mcc);
    const facts=raw.map(r=>({account:body.account,campaign:body.campaign,adgroup:String(r.adGroup?.id||''),adgroup_name:r.adGroup?.name||null,date:r.segments?.date,currency:customer.currencyCode,timezone:customer.timeZone,cost:Number(r.metrics?.costMicros??NaN)/1e6,impressions:Number(r.metrics?.impressions||0),clicks:Number(r.metrics?.clicks||0),placement:r.groupPlacementView?.placement||'Other',type:r.groupPlacementView?.placementType||'UNKNOWN',ads_metrics:{clicks:Number(r.metrics?.clicks||0),average_cpc:Number(r.metrics?.averageCpc||0)/1e6,conversions:Number(r.metrics?.conversions||0),interactions:Number(r.metrics?.interactions||0),conversion_rate:Number(r.metrics?.conversionsFromInteractionsRate||0),cost_per_conversion:Number(r.metrics?.costPerConversion||0)/1e6}}));
    if(facts.some(f=>!/^\d{1,20}$/.test(f.adgroup)||!f.date||f.date<range.start||f.date>range.end||!Number.isFinite(f.cost)||f.cost<0))throw Error('Invalid group placement');
    save('adgroup-placement',source(body.account,body.campaign),range,day=>({facts:facts.filter(f=>f.date===day)}));
   }catch{fail('adgroup-placement',source(body.account,body.campaign),range,'Não foi possível atualizar os placements por grupo. Dados anteriores preservados.');ok=false;}
  }
  return ok;
 }
 async function collect(id,body,account,networks,force,groupsOnly=false,autoHourlySlot=null){
  const progress=text=>db.prepare('UPDATE roi_placement_jobs SET progress=? WHERE id=?').run(text,id);let error=false;
  try{
   if(groupsOnly)error=!(await collectGroupCosts(body,account,force,progress));
   const adsPlan=groupsOnly?[]:plan('ads',source(body.account,body.campaign),body.start,body.end,force);
   for(const range of adsPlan){progress('Consultando placements do Google Ads…');try{if(!await adsRange(account,body.campaign,range))error=true;}catch(e){fail('adgroup',source(body.account,body.campaign),range,'Não foi possível atualizar o custo dos grupos nesta coleta. Dados anteriores preservados.');fail('ads',source(body.account,body.campaign),range,e instanceof AdsError&&e.status===400?e.message:'Não foi possível atualizar os placements do Google Ads.');error=true;}}
   if(!groupsOnly)error=!(await collectGroupCosts(body,account,force,progress,{details:false,excluded:new Set(adsPlan.flatMap(r=>daysBetween(r.start,r.end)))}))||error;
   for(const network of networks){if(autoHourlySlot&&attempted('gam',network.id,autoHourlySlot))continue;if(autoHourlySlot)mark('gam',network.id,autoHourlySlot);const ranges=plan('gam',network.id,body.start,body.end,force);if(!ranges.length)continue;progress('Consultando utm_content do Ad Manager…');let key,keyError;try{key=(await admanager.keys(network.id)).find(k=>k.name==='utm_content'&&k.reportableType!=='OFF');}catch(e){if(e instanceof AdsError)keyError=e.message;}
    for(const range of ranges){if(!key){fail('gam',network.id,range,keyError||'utm_content não está disponível para relatório nesta rede. Confira a configuração e o acesso.');error=true;continue;}try{await gamRange(network,range,key);}catch(e){fail('gam',network.id,range,e instanceof AdsError?e.message:'Não foi possível atualizar a receita por utm_content. Os dados anteriores foram preservados.');error=true;}}
   }
   try{const result=await loadRates(body.start,body.end);warehouse.saveRates(result);}catch{/* Existing daily rates stay valid; absent FX keeps monetary metrics unavailable. */}
   db.prepare("UPDATE roi_placement_jobs SET status=?,progress='Concluído',error=?,finished=? WHERE id=?").run(error?'error':'done',error?'Uma ou mais fontes não foram atualizadas. Consulte os avisos do bloco.':null,stamp(),id);
  }catch{db.prepare("UPDATE roi_placement_jobs SET status='error',error='Não foi possível concluir a atualização. Os dados anteriores foram preservados.',finished=? WHERE id=?").run(stamp(),id);}finally{active=false;}
 }
 async function launch(body,{force=false,groupsOnly=false,autoHourlySlot=null}={}){
  const {account,networks}=await validate(body);if(!networks.length)throw new AdsError('Selecione as redes Ad Manager nas fontes do ROI.',{status:409});if(stopped)throw new AdsError('Serviço em encerramento.',{status:503});
  const known=db.prepare("SELECT json_extract(data,'$.campaign_type') type FROM roi_daily_facts WHERE kind='ads' AND source=? AND json_extract(data,'$.campaign')=? AND json_extract(data,'$.campaign_type') IS NOT NULL LIMIT 1").get(body.account,body.campaign);if(known&&!['DISPLAY','DEMAND_GEN'].includes(known.type))throw new AdsError('Este relatório está disponível para campanhas de Display e Geração de Demanda.',{status:400});
  const own=db.prepare("SELECT id FROM roi_placement_jobs WHERE account=? AND campaign=? AND status='running'").get(body.account,body.campaign);if(own)return {id:own.id};if(active)throw new AdsError('Há outra coleta de placements em andamento. Aguarde e tente novamente.',{status:409});
  if(!groupsOnly&&!autoHourlySlot)db.prepare('INSERT INTO roi_placement_subscriptions VALUES (?,?,?,NULL) ON CONFLICT(account,campaign) DO UPDATE SET touched=excluded.touched').run(body.account,body.campaign,stamp());
  const needed=groupsOnly||plan('adgroup',source(body.account,body.campaign),body.start,body.end,force).length||plan('ads',source(body.account,body.campaign),body.start,body.end,force).length||networks.some(n=>plan('gam',n.id,body.start,body.end,force).length);if(!needed)return {id:null};
  active=true;const id=randomBytes(16).toString('hex');db.prepare("INSERT INTO roi_placement_jobs VALUES (?,?,?,?,?,'running','Preparando coleta…',NULL,?,NULL)").run(id,body.account,body.campaign,body.start,body.end,stamp());
  pending=collect(id,body,account,networks,force,groupsOnly,autoHourlySlot);void pending;return {id};
 }
 async function tick(){
  if(stopped||active||ticking||isBusy()||(!isAutoEnabled()&&!hourlyEnabled()))return;
  ticking=true;let progressed=false;
  try{
   const [day,hour]=saoPauloHour.format(clock()).split(' '),selected=settings();if(!selected.networks?.length)return;
   const cutoff=new Date(day+'T05:00:00-03:00').toISOString();
   const daily=isAutoEnabled()&&hour==='05'?db.prepare('SELECT account,campaign FROM roi_placement_subscriptions WHERE last_attempt IS NULL OR last_attempt<? ORDER BY last_attempt,touched').all(cutoff).find(c=>!selected.accounts||selected.accounts.includes(c.account)):null;
   if(daily){db.prepare('UPDATE roi_placement_subscriptions SET last_attempt=? WHERE account=? AND campaign=?').run(stamp(),daily.account,daily.campaign);progressed=true;await launch({...daily,start:shiftDay(day,-6),end:day});if(pending)await pending;return;}
   const slot=hourlyEnabled()?cycleSlot():null;if(!slot||!selected.accounts?.length)return;
   // Follow the principal report's daily history review, including campaigns that
   // spent earlier in the window but have no spend today. Persist attempts so a
   // restart or the next hourly cycle cannot repeat the historical batch.
   const history=historicalRange(),review=history&&history.end===day?history:null;
   const historySlot=review?'history:'+review.end:null;
   const candidates=db.prepare("SELECT source account,json_extract(data,'$.campaign') campaign,MAX(day) latest FROM roi_daily_facts WHERE kind='ads' AND day BETWEEN ? AND ? AND json_extract(data,'$.campaign_type') IN ('DISPLAY','DEMAND_GEN') AND json_extract(data,'$.cost')>0 GROUP BY source,json_extract(data,'$.campaign')").all(review?.start||day,day).filter(c=>selected.accounts.includes(c.account)&&/^\d{1,20}$/.test(c.campaign||'')&&(historySlot&&!attempted('history',source(c.account,c.campaign),historySlot)||c.latest===day&&!attempted('campaign',source(c.account,c.campaign),slot)));
   candidates.sort((a,b)=>{const previous=c=>db.prepare("SELECT slot FROM roi_placement_auto_cycles WHERE kind='campaign' AND source=?").get(source(c.account,c.campaign))?.slot||'';return previous(a).localeCompare(previous(b))||a.account.localeCompare(b.account)||a.campaign.localeCompare(b.campaign);});
   const candidate=candidates[0];if(!candidate)return;const campaign={account:candidate.account,campaign:candidate.campaign};
   const id=source(campaign.account,campaign.campaign),deep=historySlot&&!attempted('history',id,historySlot);
   // Historical-only campaigns need no additional current-day-only collection.
   mark('campaign',id,slot);if(deep)mark('history',id,historySlot);progressed=true;
   await launch({...campaign,...(deep?review:{start:day,end:day})},{force:Boolean(deep),autoHourlySlot:deep?historySlot:slot});if(pending)await pending;
  }finally{ticking=false;if(progressed&&hourlyEnabled()&&!stopped){clearTimeout(drain);drain=setTimeout(()=>void tick().catch(()=>{}),1000);drain.unref?.();}}
 }

 async function channelDetail(body){
  const {key,account,campaign,start,end}=body;
  if(typeof key!=='string'||!key||key.length>4096)throw new AdsError('Placement inválido.',{status:400});
  const scope={account,campaign,start,end},validated=await validate(scope);
  const readRange=(from,to)=>read({...scope,start:from,end:to},{reader:true},validated);
  const period=await readRange(start,end),find=report=>report.rows.find(row=>row.key===key)??null,days=[];
  for(const date of daysBetween(start,end)){
   const day=start===end?period:await readRange(date,date);
   days.push({date,row:find(day),complete:day.complete,stale:day.stale});
  }
  return {...scope,key,total:find(period),days,warnings:period.warnings,today:today()};
 }
 async function grid(body,options={}){const range=placementGridPeriod(body),days=[];for(const date of daysBetween(range.start,range.end))days.push({date,report:await read({...range,start:date,end:date},options)});return placementGrid({...range,days});}
 async function excludeGroup(body){
  if(typeof body.adgroup!=='string'||!/^\d{1,20}$/.test(body.adgroup))throw new AdsError('Grupo inválido.',{status:400});
  const {account}=await validate(body);
  const report=await read(body,{groupsOnly:true});
  const group=report.rows.find(g=>g.id===body.adgroup);
  if(!group?.placements.some(p=>p.exclusion_targets?.some(t=>t.host===body.host)))throw new AdsError('Endereço indisponível neste grupo e período.',{status:400});
  return exclusions.apply(account,body.campaign,body.host,body.adgroup);
 }
 async function exclude(body){
  const {account}=await validate(body);
  const records=stored('ads',source(account.id,body.campaign),body.start,body.end).filter(r=>r.data).map(r=>JSON.parse(r.data));
  if(!displayTargets(records).has(body.host))throw new AdsError('Selecione um endereço exato informado pelo Google Ads para esta campanha e período.',{status:400});
  return exclusions.apply(account,body.campaign,body.host);
 }
 return {exclude,excludeGroup,importAccount:(account,start,end)=>importPlacementAccount({google,db,save,fail,account,start,end}),async importNetwork(network,start,end){try{const key=(await admanager.keys(network.id)).find(k=>k.name==='utm_content'&&k.reportableType!=='OFF');if(!key)throw new AdsError('utm_content não está habilitada para relatórios nesta rede.',{status:422});await gamRange(network,{start,end},key);}catch(error){fail('gam',network.id,{start,end},error instanceof AdsError?error.message:'Não foi possível importar a receita por utm_content. Dados anteriores preservados.');throw error;}},read,channelDetail,launch,grid,gridScope:placementGridPeriod,tick,activeJobs:()=>Number(active||ticking),start(){if((autoSync===false&&hourlySync===false)||timer||stopped)return;initial=setTimeout(()=>void tick().catch(()=>{}),20000);initial.unref?.();timer=setInterval(()=>void tick().catch(()=>{}),60000);timer.unref?.();},stop(){stopped=true;clearTimeout(initial);clearTimeout(drain);clearInterval(timer);}};
}
