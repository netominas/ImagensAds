import {AdsError} from '../google-ads/client.mjs';
import {dailyReport} from './public/campaign-report.js';
import {adsMetrics} from './public/ads-metrics.js';
import {gamMetrics} from './public/gam-metrics.js';
import {shiftDay} from './warehouse.mjs';

export const healthRuleNames={scale:'ROI consistente / avaliar escala',loss:'Prejuízo persistente',negative_roi:'ROI negativo no período',volatility:'Oscilação diária de ROI',roi_drop:'Queda recente de ROI',ecpm:'Queda de eCPM',pmr:'PMR fora da faixa',conversion:'Queda de conversão',ads_cpc:'Alta de CPC Ads',cpa:'Alta de custo por conversão',growth:'Custo cresce sem retorno'};
export const bellRules=['loss','roi_drop','cpa','pmr'];
export const healthDefaults=()=>({notify:[],enabled:Object.keys(healthRuleNames),minDays:7,minSpend:50,minClicks:50,minImpressions:300,minConversions:10,roiTarget:20,positiveDays:5,lossDays:7,roiDropPoints:15,roiVariationPoints:50,ecpmDrop:20,conversionDrop:20,cpcRise:20,cpaRise:20,pmrMin:65,pmrMax:80,growthPercent:20});
const bounds={minDays:[3,7],minSpend:[0,10000000],minClicks:[0,1000000],minImpressions:[0,100000000],minConversions:[0,1000000],roiTarget:[0,10000],positiveDays:[1,7],lossDays:[2,30],roiDropPoints:[1,10000],roiVariationPoints:[1,10000],ecpmDrop:[1,100],conversionDrop:[1,100],cpcRise:[1,1000],cpaRise:[1,1000],pmrMin:[0,100],pmrMax:[0,100],growthPercent:[1,1000]};
export function validateHealthRules(input){
 const fail=()=>{throw new AdsError('Confira os limites e as regras de análise.',{status:400});};
 if(!input||!Array.isArray(input.enabled)||input.enabled.some(k=>!Object.hasOwn(healthRuleNames,k))||new Set(input.enabled).size!==input.enabled.length)fail();
 const notify=input.notify??[];if(!Array.isArray(notify)||notify.some(k=>!bellRules.includes(k)))fail();
 const out={notify:[...new Set(notify)],enabled:[...input.enabled]};for(const [key,[min,max]]of Object.entries(bounds)){const v=input[key];if(!Number.isFinite(v)||v<min||v>max||(['minDays','positiveDays','lossDays'].includes(key)&&!Number.isInteger(v)))fail();out[key]=v;}
 if(out.pmrMin>out.pmrMax)fail();return out;
}
export function effectiveHealthRules(config,account,site){
 let rules=config.rules;for(const item of config.overrides.filter(o=>o.account===account&&!o.site))rules=item.rules;
 for(const item of config.overrides.filter(o=>o.account===account&&o.site===site))rules=item.rules;return rules;
}
const finite=Number.isFinite;
export function summarizeHealthDays(days,rates){
 const valid=days.filter(d=>d.comparable&&finite(d.cost)&&finite(d.revenue)),cost=valid.reduce((s,d)=>s+d.cost,0),revenue=valid.reduce((s,d)=>s+d.revenue,0);
 const ads=days.flatMap(d=>d.ads_original||[]),gam=days.flatMap(d=>d.gam_original||[]);
 return {valid_days:valid.length,cost:valid.length?cost:null,revenue:valid.length?revenue:null,profit:valid.length?revenue-cost:null,roi:valid.length&&cost>0?(revenue-cost)/cost:null,positive_days:valid.filter(d=>d.profit>0&&d.cost>0).length,clicks:ads.reduce((s,f)=>s+(f.ads_metrics?.clicks||0),0),conversions:ads.reduce((s,f)=>s+(f.ads_metrics?.conversions||0),0),impressions:gam.reduce((s,f)=>s+(f.impressions||0),0),...adsMetrics(ads,rates),...gamMetrics(gam,rates)};
}
export function evaluateHealth({days,rates={},end,rules,stale=false,canScale=true}){
 const start=shiftDay(end,-6),previousStart=shiftDay(end,-13),currentDays=days.filter(d=>d.date>=start&&d.date<=end),priorDays=days.filter(d=>d.date>=previousStart&&d.date<start),current=summarizeHealthDays(currentDays,rates),previous=summarizeHealthDays(priorDays,rates),findings=[];
 const add=(rule,severity,evidence)=>{if(rules.enabled.includes(rule))findings.push({rule,title:healthRuleNames[rule],severity,evidence});};
 const ready=current.valid_days>=rules.minDays&&finite(current.roi)&&current.cost>=rules.minSpend&&!stale;
 let streak=0;for(const d of [...days].filter(d=>d.date<=end).sort((a,b)=>b.date.localeCompare(a.date))){if(!d.comparable||!finite(d.profit)||d.cost<=0||d.profit>=0)break;streak++;}
 if(ready){
  if(current.roi<0)add('negative_roi','warning',{roi:current.roi,profit:current.profit});
  const dailyROIs=currentDays.filter(d=>d.comparable&&d.cost>=rules.minSpend/7&&finite(d.roi)).map(d=>d.roi);if(dailyROIs.length>=rules.minDays){const range=(Math.max(...dailyROIs)-Math.min(...dailyROIs))*100;if(range>=rules.roiVariationPoints)add('volatility','warning',{min_roi:Math.min(...dailyROIs),max_roi:Math.max(...dailyROIs),variation_points:range,threshold_points:rules.roiVariationPoints});}
  if(streak>=rules.lossDays)add('loss','critical',{negative_days:streak,threshold:rules.lossDays,profit:current.profit,roi:current.roi});
  const lastThree=summarizeHealthDays(currentDays.slice(-3),rates),firstFour=summarizeHealthDays(currentDays.slice(0,-3),rates);
  if(lastThree.valid_days===3&&firstFour.valid_days>=3&&finite(firstFour.roi)&&finite(lastThree.roi)&&(firstFour.roi-lastThree.roi)*100>=rules.roiDropPoints)add('roi_drop','warning',{before:firstFour.roi,after:lastThree.roi,drop_points:(firstFour.roi-lastThree.roi)*100});
  const compare=(rule,key,threshold,rising,sample)=>{const metricDays=ds=>ds.filter(d=>d.comparable&&finite(d[key])).length;if(previous.valid_days<rules.minDays||metricDays(currentDays)<rules.minDays||metricDays(priorDays)<rules.minDays||!sample||!finite(current[key])||!finite(previous[key])||previous[key]<=0)return;const change=(current[key]/previous[key]-1)*100;if(rising?change>=threshold:change<=-threshold)add(rule,'warning',{metric:key,before:previous[key],after:current[key],change_percent:change,threshold_percent:threshold});};
  compare('ecpm','ecpm',rules.ecpmDrop,false,current.impressions>=rules.minImpressions&&previous.impressions>=rules.minImpressions);
  compare('conversion','conversion_rate',rules.conversionDrop,false,current.clicks>=rules.minClicks&&previous.clicks>=rules.minClicks);
  compare('ads_cpc','ads_cpc',rules.cpcRise,true,current.clicks>=rules.minClicks&&previous.clicks>=rules.minClicks);
  compare('cpa','cost_per_conversion',rules.cpaRise,true,current.conversions>=rules.minConversions&&previous.conversions>=rules.minConversions);
  if(current.impressions>=rules.minImpressions&&finite(current.pmr)&&(current.pmr*100<rules.pmrMin||current.pmr*100>rules.pmrMax))add('pmr','warning',{pmr:current.pmr,min:rules.pmrMin/100,max:rules.pmrMax/100});
  if(previous.valid_days>=rules.minDays&&previous.cost>=rules.minSpend&&previous.cost>0&&current.cost/previous.cost>=1+rules.growthPercent/100&&current.profit<previous.profit)add('growth','warning',{cost_before:previous.cost,cost_after:current.cost,profit_before:previous.profit,profit_after:current.profit});
  if(canScale&&current.roi*100>=rules.roiTarget&&current.positive_days>=rules.positiveDays&&current.valid_days===7&&!findings.some(f=>f.severity!=='opportunity'))add('scale','opportunity',{roi:current.roi,positive_days:current.positive_days,roi_target:rules.roiTarget/100});
 }
 const status=!ready?'insufficient':findings.some(f=>f.severity==='critical')?'loss':findings.some(f=>f.severity==='warning')?'attention':findings.some(f=>f.severity==='opportunity')?'scale':'healthy';
 const evaluable=[];
 if(ready){
  if(current.valid_days===7 && (streak>=rules.lossDays || currentDays.some(d=>d.comparable&&d.cost>0&&d.profit>=0)))evaluable.push('loss');
  if(currentDays.slice(-3).filter(d=>d.comparable&&d.cost>0).length===3 && currentDays.slice(0,-3).filter(d=>d.comparable&&d.cost>0).length>=3)evaluable.push('roi_drop');
  if(current.impressions>=rules.minImpressions&&finite(current.pmr))evaluable.push('pmr');
  if([currentDays,priorDays].every(ds=>ds.filter(d=>d.comparable&&finite(d.cost_per_conversion)).length>=rules.minDays)&&[current,previous].every(r=>r.conversions>=rules.minConversions&&finite(r.cost_per_conversion))&&previous.cost_per_conversion>0)evaluable.push('cpa');
 }
 const reasons=[];if(current.valid_days<rules.minDays)reasons.push('Somente '+current.valid_days+'/7 dias com custo e receita conciliados.');if(!finite(current.roi))reasons.push('ROI indisponível ou custo zero.');if((current.cost||0)<rules.minSpend)reasons.push('Gasto abaixo da amostra mínima configurada.');if(stale)reasons.push('Uma fonte relevante teve falha na coleta; os dados anteriores foram preservados.');
 if(previous.valid_days<rules.minDays)reasons.push('Comparação com a semana anterior tem cobertura insuficiente.');
 return {status,evaluable,current,previous,negative_streak:streak,findings,reasons,confidence:!ready?'low':previous.valid_days===7?'high':'medium'};
}
export function healthLeaf(row,result,start,end,rules,stale){
 const days=dailyReport([row],result.rates,start,end);
 const evaluation=evaluateHealth({days,rates:result.rates,end,rules,stale,canScale:!row.campaign_status||row.campaign_status==='ENABLED'});
 if(!row.campaign_status)evaluation.reasons.push('Estado atual de veiculação não confirmado; verificar antes de alterar orçamento.');
 else if(row.campaign_status!=='ENABLED')evaluation.reasons.push('Campanha observada como '+row.campaign_status+'; não indicada para escala nesta análise.');
 const slim=days.map(d=>Object.fromEntries(['date','comparable','cost','revenue','profit','roi','ecpm','pmr','cpc','ads_cpc','conversion_rate','cost_per_conversion'].map(k=>[k,finite(d[k])||typeof d[k]==='boolean'||typeof d[k]==='string'?d[k]:null])));
 return {...evaluation,days:slim};
}
