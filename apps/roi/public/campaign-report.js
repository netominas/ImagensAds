export function campaignTypeLabel(type){return ({SEARCH:'Pesquisa',PERFORMANCE_MAX:'PMax',DISPLAY:'Display',DEMAND_GEN:'Geração de demanda',DISCOVERY:'Discovery',VIDEO:'Vídeo',SHOPPING:'Shopping',MULTI_CHANNEL:'App',LOCAL:'Local',SMART:'Inteligente',HOTEL:'Hotel',LOCAL_SERVICES:'Serviços locais',TRAVEL:'Viagens'})[type]||'Não informado';}
import {adsMetrics} from './ads-metrics.js';
import {gamMetrics} from './gam-metrics.js';
export function campaignRows(result,{account,campaign,site=''}){
 return (result?.rows||[]).filter(r=>r.account===account&&r.campaign===campaign&&(!site||(site==='Sem site identificado'?!r.site||r.site===site:r.site===site)));
}
export function siteDailyReport(result,site,start,end){
 if(!site)return [];
 const rows=(result?.rows||[]).filter(row=>row.comparable&&(row.site||'Sem site identificado')===site);
 return dailyReport(rows,result?.rates,start,end);
}
export function dailyReport(rows,rates={},start,end){
 if(!rows.length)return [];
 const days=new Map(),get=date=>{if(!days.has(date))days.set(date,{date,cost:0,revenue:0,comparable:rows.every(r=>r.comparable||r.coverage_only_pending&&!r.deductions_pending),missingCost:false,missingRevenue:false});return days.get(date);};
 // Only fill dates when the report has campaign data.
 if(/^\d{4}-\d{2}-\d{2}$/.test(start||'')&&/^\d{4}-\d{2}-\d{2}$/.test(end||'')){
  const date=new Date(start+'T00:00:00Z');for(let n=0;n<93&&date.toISOString().slice(0,10)<=end;n++,date.setUTCDate(date.getUTCDate()+1))get(date.toISOString().slice(0,10));
 }
 for(const row of rows)for(const [kind,entries]of [['cost',row.cost_original||[]],['revenue',row.revenue_original||[]]])for(const entry of entries){
  if((start&&entry.date<start)||(end&&entry.date>end))continue;
  const day=get(entry.date),rate=entry.currency==='BRL'?1:entry.currency==='USD'?rates[entry.date]?.rate:null;
  if(rate==null||!Number.isFinite(rate)||!Number.isFinite(entry.amount)){day[kind==='cost'?'missingCost':'missingRevenue']=true;day.comparable=false;}
  else day[kind]+=entry.amount*rate;
 }
 return [...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(day=>{
  if(rows.some(r=>r.missing_cost_days?.includes(day.date)))day.missingCost=true;
  if(rows.some(r=>r.missing_revenue_days?.includes(day.date)))day.missingRevenue=true;
  if(rows.some(r=>r.missing_coverage_days?.includes(day.date)))day.comparable=false;
  const cost=day.missingCost?null:day.cost,revenue=day.missingRevenue||rows.some(r=>r.revenue==null)?null:day.revenue,comparable=day.comparable&&cost!=null&&revenue!=null,profit=comparable?revenue-cost:null;
  const gam_original=rows.flatMap(r=>r.gam_original||[]).filter(f=>f.date===day.date);
  const ads_original=rows.every(r=>Array.isArray(r.ads_original))?rows.flatMap(r=>r.ads_original).filter(f=>f.date===day.date):null;
  const deductions=rows.flatMap(r=>r.deduction_days||[]).filter(d=>d.date===day.date),sum=key=>deductions.reduce((s,d)=>s+(d[key]||0),0);
  return {gross_revenue:deductions.length?sum('gross_revenue'):revenue,revenue_share:sum('revenue_share'),company_tax:sum('company_tax'),...gamMetrics(gam_original,rates),...adsMetrics(ads_original,rates),ads_original,gam_original,date:day.date,cost,revenue,profit,roi:comparable&&cost>0?profit/cost:null,comparable};
 });
}

export function campaignDateInfo(row={}){
 const value=row.created_at||row.campaign_start_at;if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}(?: |$)/.test(value))return null;
 const date=value.slice(0,10),label=date.split('-').reverse().join('/'),created=Boolean(row.created_at);
 return {value,date,created,label,text:(created?'Criada em ':'Início: ')+label};
}
export function compareCampaignDates(a,b,direction=1){
 const x=campaignDateInfo(a)?.value,y=campaignDateInfo(b)?.value;
 if(!x)return y?1:0;if(!y)return -1;
 return x.localeCompare(y)*direction||String(a.name||'').localeCompare(String(b.name||''),'pt-BR');
}
