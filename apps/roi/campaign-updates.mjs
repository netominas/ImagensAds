import {createHash} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {dateRange} from './admanager.mjs';
import {applyDeductions,deductionSummary} from './deductions.mjs';
import {adsMetrics} from './public/ads-metrics.js';
import {gamMetrics} from './public/gam-metrics.js';
import {shiftDay} from './warehouse.mjs';
import {today} from './fx.mjs';
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
const signature=value=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const number=value=>Number.isFinite(value)?Number(value.toFixed(6)):null;
const sum=(rows,key)=>rows.every(r=>Number.isFinite(r[key]))?number(rows.reduce((n,r)=>n+r[key],0)):null;
export function updateDifference(current,previous){
 const empty={cost:null,revenue:null,profit:null,roi:null};
 if(!previous)return {...empty,status:'first',since:null};
 const since=previous.captured_at;
 if(previous.basis!==current.basis)return {...empty,status:'basis_changed',since};
 if(!current.comparable||!previous.comparable)return {...empty,status:'incomplete',since};
 const cost=number(current.cost-previous.cost),revenue=number(current.revenue-previous.revenue),profit=number(revenue-cost),revision=cost<0||revenue<0;
 return {cost,revenue,profit,roi:!revision&&cost>0?profit/cost:null,status:revision?'revision':'ok',since};
}
export function createCampaignUpdates(db,{warehouse,deductions,now=()=>new Date().toISOString()}){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_campaign_updates(id INTEGER PRIMARY KEY,cycle TEXT NOT NULL,account TEXT NOT NULL,campaign TEXT NOT NULL,site TEXT NOT NULL,day TEXT NOT NULL,captured_at TEXT NOT NULL,basis TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(cycle,account,campaign,site,day));
 CREATE INDEX IF NOT EXISTS roi_campaign_updates_scope ON roi_campaign_updates(account,campaign,site,day,captured_at,id);`);
 const save=db.prepare('INSERT OR IGNORE INTO roi_campaign_updates(cycle,account,campaign,site,day,captured_at,basis,data) VALUES (?,?,?,?,?,?,?,?)');
 function capture({cycle,day,scope,rules=[],catalog,started_at,finished_at=now(),mode='manual'}){
  // Never turn a past day's reimport into a fictitious observation from that day.
  if(day!==today()||scope.start>day||scope.end<day||!scope.accounts.length||!scope.networks.length)return {saved:0};
  const source=(kind,id)=>warehouse.sourceDays(kind,id,day,day)[0],fresh=r=>r&&!r.error&&r.collected_at>=started_at&&r.collected_at<=finished_at;
  const ads=new Map(scope.accounts.map(id=>[id,source('ads',id)])),gam=scope.networks.map(id=>source('gam',id));
  if(gam.some(r=>!fresh(r)))return {saved:0};
  const config=deductions(),daily={...scope,start:day,end:day},raw=warehouse.read(daily,rules,catalog),report=applyDeductions(raw,config),groups=new Map();
  const explicit=row=>(row.gam_original||[]).every(f=>f.utm===row.campaign||rules.some(rule=>rule.network===f.network&&rule.site===f.site&&rule.utm===f.utm&&rule.account===row.account&&rule.campaign===row.campaign));
  for(const row of report.rows){
   if(!fresh(ads.get(row.account))||(!explicit(row)&&[...ads.values()].some(r=>!fresh(r))))continue;
   const key=JSON.stringify([row.account,row.campaign]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
  }
  let saved=0;
  db.exec('BEGIN IMMEDIATE');try{
   for(const rows of groups.values()){
    const first=rows[0],all=report.rows.filter(r=>r.account===first.account&&r.campaign===first.campaign);
    const entries=rows.map(row=>({site:row.site||'Sem site identificado',rows:[row]}));
    if(rows.length===all.length)entries.push({site:'*',rows});
    for(const entry of entries){
     const parts=entry.rows,comparable=parts.every(r=>r.comparable)&&sum(parts,'cost')!==null&&sum(parts,'revenue')!==null,cost=sum(parts,'cost'),revenue=sum(parts,'revenue'),profit=comparable?number(revenue-cost):null;
     const basis=signature({version:1,accounts:[...scope.accounts].sort(),networks:[...scope.networks].sort(),rules:[...rules].sort((a,b)=>JSON.stringify(stable(a)).localeCompare(JSON.stringify(stable(b)))),deductions:config,rate:parts.some(r=>[...(r.cost_original||[]),...(r.gam_original||[])].some(f=>f.currency==='USD'))?report.rates[day]?.rate:null,attribution:parts.map(r=>({site:r.site,utms:[...r.utms].sort(),networks:[...r.networks].sort(),report_modes:[...new Set((r.gam_original||[]).map(f=>f.report_mode||'unknown'))].sort()})).sort((a,b)=>a.site.localeCompare(b.site))});
     const metrics={cost_per_conversion:number(adsMetrics(parts.flatMap(r=>r.ads_original||[]),report.rates).cost_per_conversion),ecpm:number(gamMetrics(parts.flatMap(r=>r.gam_original||[]),report.rates).ecpm)};
     const data={...metrics,name:first.name,cost,revenue,profit,roi:comparable&&cost>0?profit/cost:null,comparable,gross_revenue:sum(parts,'gross_revenue'),revenue_share:sum(parts,'revenue_share'),company_tax:sum(parts,'company_tax'),deductions:config,provisional_fx:Boolean(report.cached_fx_days?.includes(day)),ads_at:ads.get(first.account).collected_at,gam_at:gam.map(r=>r.collected_at).sort().at(-1),started_at,mode};
     saved+=Number(save.run(cycle,first.account,first.campaign,entry.site,day,finished_at,basis,JSON.stringify(data)).changes);
    }
   }
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return {saved};
 }
 function read({account,campaign,site='',day,start,end}){
  if(typeof account!=='string'||!/^\d{10}$/.test(account)||typeof campaign!=='string'||!/^\d{1,20}$/.test(campaign)||typeof site!=='string'||site.length>253||site==='*')throw new AdsError('Conta, campanha ou site inválido.',{status:400});
  if((start==null)!==(end==null)||day!=null&&start!=null)throw new AdsError('Informe um dia ou um período completo.',{status:400});
  start=start??day??today();end=end??day??today();dateRange(start,end);if(end>today())throw new AdsError('Selecione datas até hoje.',{status:400});
  const scopeSite=site||'*',rows=db.prepare('SELECT id,day,cycle,captured_at,basis,data FROM roi_campaign_updates WHERE account=? AND campaign=? AND site=? AND day BETWEEN ? AND ? ORDER BY day,captured_at,id').all(account,campaign,scopeSite,start,end);
  let previous=null,previousDay=null;const items=rows.map(r=>{if(r.day!==previousDay)previous=null;const current={...JSON.parse(r.data),day:r.day,cycle:r.cycle,captured_at:r.captured_at,basis:r.basis},delta=updateDifference(current,previous);previous=current;previousDay=r.day;const {basis,deductions:settings,...visible}=current;return {...visible,cost_per_conversion:visible.cost_per_conversion??null,ecpm:visible.ecpm??null,deductions:deductionSummary(settings),delta};});
  const days=db.prepare('SELECT DISTINCT day FROM roi_campaign_updates WHERE account=? AND campaign=? AND site=? ORDER BY day DESC').all(account,campaign,scopeSite).map(r=>r.day);
  return {account,campaign,site,day:start===end?start:null,start,end,timezone:'America/Sao_Paulo',currency:'BRL',items,days};
 }
 function hourly({account='',site='',end,days,from,to},accounts){
  dateRange(end,end);
  if(end>today()||![1,7,14,30].includes(days)||!Number.isInteger(from)||!Number.isInteger(to)||from<0||from>=to||to>24||typeof site!=='string'||site.length>253||site==='*'||(account&&!accounts.includes(account)))throw new AdsError('Confira a conta, o período e os horários.',{status:400});
  const start=shiftDay(end,1-days),groups=new Map();
  const query=db.prepare(`SELECT account,campaign,day,captured_at,basis,data FROM roi_campaign_updates
   WHERE account IN (SELECT value FROM json_each(?)) AND site=? AND day BETWEEN ? AND ?
   ORDER BY account,campaign,day,captured_at,id`);
  const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'});
  let last=null,skipped=0;
  for(const row of query.iterate(JSON.stringify(account?[account]:accounts),site||'*',start,end)){
   const time=Date.parse(row.captured_at);
   const current={...JSON.parse(row.data),account:row.account,campaign:row.campaign,day:row.day,captured_at:row.captured_at,basis:row.basis,time};
   const prev=last;last=current;
   if(!prev||prev.campaign!==row.campaign||prev.account!==row.account||prev.day!==row.day)continue;
   const intervalHour=Number(hour.format(new Date((current.time+prev.time)/2)));
   if(intervalHour<from||intervalHour>=to)continue;
   const minutes=(current.time-prev.time)/60000;
   const delta=updateDifference(current,prev);
   if(delta.status!=='ok'||minutes<=0||minutes>90){skipped++;continue;}
   const key=row.account+':'+row.campaign;
   const group=groups.get(key)||{account:row.account,campaign:row.campaign,name:current.name,days:new Set(),minutes:0,intervals:0,cost:0,revenue:0};
   group.days.add(row.day);group.minutes+=minutes;group.intervals++;group.cost+=delta.cost;group.revenue+=delta.revenue;
   groups.set(key,group);
  }
  const rows=[...groups.values()].map(g=>({...g,days:g.days.size,profit:g.revenue-g.cost,roi:g.cost>0?(g.revenue-g.cost)/g.cost:null}));
  rows.sort((a,b)=>(b.roi??-Infinity)-(a.roi??-Infinity)||b.profit-a.profit);
  return {start,end,from,to,skipped,rows};
 }
 return {capture,read,hourly};
}
