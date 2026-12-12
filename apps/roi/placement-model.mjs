import {shareRate,deductionSummary} from './deductions.mjs';
import {adsMetrics} from './public/ads-metrics.js';
import {gamMetrics} from './public/gam-metrics.js';
import {toBRL} from './fx.mjs';
import {revenueFacts,site} from './model.mjs';

export function placementTaxContext(days,date,host){
 const matches=(days||[]).filter(d=>d.date===date&&(host===site(host)?site(d.site)===host:d.site===host));
 if(matches.length===1)return matches[0];
 if(!matches.length||matches.some(d=>d.tax_rate==null||!Number.isFinite(d.gross_revenue)||!Number.isFinite(d.revenue_share)||!Number.isFinite(d.company_tax)))return null;
 const base=matches.reduce((s,d)=>s+d.gross_revenue-d.revenue_share,0),tax=matches.reduce((s,d)=>s+d.company_tax,0);
 return {tax_rate:base>0?tax/base:0};
}

// Website placements are reported by registrable domain; raw source facts stay intact.
export function placementKey(value,type=''){
 if(typeof value!=='string')return null;const raw=value.trim();if(!raw||/[{}\s]/.test(raw)||/^(other|unknown|--|\(not set\))$/i.test(raw))return null;
 if(type&&type!=='WEBSITE')return 'opaque:'+raw;
 try{const u=new URL(raw.includes('://')?raw:'https://'+raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!u.hostname.includes('.')||u.port)return null;const domain=site(u.hostname);return domain?'web:'+domain:null;}catch{return raw.startsWith('mobileapp::')?'opaque:'+raw:null;}
}
export function parsePlacementContent(value){
 const match=typeof value==='string'&&/^(\d{1,20})_(?:(\d{1,20})_)?(.*)$/.exec(value);
 return match?{campaign:match[1],adgroup:match[2]||null,placement:match[3],placement_key:placementKey(match[3])}:null;
}
export function contentFacts(report,network){
 return revenueFacts(report,network,'utm_content').flatMap(r=>{const parsed=parsePlacementContent(r.utm);return parsed?[{...r,...parsed}]:[];});
}
// GAM key-values may stop at 40 characters. Resolve only against observed website
// costs for the same day/campaign/group; never change the stored UTM or source facts.
function reconcilePlacement(f,ads){
 if(typeof f.utm!=='string'||f.utm.length!==40)return f;
 const fragment=f.placement.toLowerCase(),candidates=new Map();
 if(!/^[a-z0-9.-]+$/.test(fragment))return f;
 for(const a of ads){
  if(a.date!==f.date||a.campaign!==f.campaign||(f.adgroup&&a.adgroup!==f.adgroup)||a.type!=='WEBSITE')continue;
  const key=placementKey(a.placement,a.type);if(!key?.startsWith('web:'))continue;
  let host;try{host=new URL(a.placement.includes('://')?a.placement:'https://'+a.placement).hostname.toLowerCase();}catch{continue;}
  const domain=key.slice(4);
  // Also account for GAM reporting a subdomain while Ads reports the root.
  // Keep a substantial domain fragment; short suffixes such as "com.b" prove nothing.
  const labels=fragment.split('.'),suffixes=labels.slice(1).map((_,i)=>labels.slice(i+1).join('.')).filter(s=>s.split('.')[0].length>=8);
  if(host.startsWith(fragment)||domain.startsWith(fragment)||suffixes.some(s=>domain.startsWith(s)))candidates.set(key,domain);
 }
 if(candidates.size===1){const [key,placement]=candidates.entries().next().value;return {...f,placement,placement_key:key,placement_resolution:'truncated_unique',reported_placement:f.placement};}
 return {...f,placement_resolution:'truncated_unresolved'};
}
export function placementReport({account,campaign,start,end,ads=[],revenues=[],totals=[],rates={},complete=false,stale=false,collision=false,baseline=null}){
 // Reinterpret raw cached UTMs too, without a new GAM collection or changing source facts.
 revenues=revenues.map(f=>{const parsed=parsePlacementContent(f.utm);return parsed?{...f,...parsed}:f;});
 ads=ads.filter(f=>f.account===account&&f.campaign===campaign&&f.date>=start&&f.date<=end);revenues=revenues.filter(f=>f.campaign===campaign&&f.date>=start&&f.date<=end);totals=totals.filter(f=>f.account===account&&f.campaign===campaign&&f.date>=start&&f.date<=end);
 const adsByDay=new Map();for(const f of ads){if(!adsByDay.has(f.date))adsByDay.set(f.date,[]);adsByDay.get(f.date).push(f);}
 revenues=revenues.map(f=>reconcilePlacement(f,adsByDay.get(f.date)||[]));
 const rows=new Map();const entry=(key,label,type='')=>{if(!rows.has(key))rows.set(key,{key,placement:label||'Não informado',type,ads:[],gam:[]});return rows.get(key);};
 // Recompute even for existing cached facts with legacy subdomain/path keys.
 for(const f of ads){const key=placementKey(f.placement,f.type);entry(key||'ads:'+f.placement,key?.startsWith('web:')?key.slice(4):f.placement,f.type).ads.push(f);}
 for(const f of revenues){const key=f.placement_resolution==='truncated_unresolved'?'gam:truncated:'+f.placement:placementKey(f.placement);entry(key||'gam:'+f.placement,key?.startsWith('web:')?key.slice(4):f.placement).gam.push(f);}
 const sum=(facts,field)=>{if(!facts.length)return null;let n=0;for(const f of facts){const value=toBRL(f[field],f.currency,f.date,rates);if(!Number.isFinite(value))return null;n+=value;}return n;};
 let revenueTotal=sum(revenues.filter(r=>r.campaign===campaign),'revenue'),overlap=baseline?.revenue!=null&&revenueTotal!=null&&revenueTotal>baseline.revenue+Math.max(.01,baseline.revenue*.01);
 const items=[...rows.values()].map(r=>{const cost=sum(r.ads,'cost'),gross_revenue=sum(r.gam,'revenue');let revenue=gross_revenue,deductions_pending=false,revenue_share=0,company_tax=0;const config=baseline?.deductions;if(config?.enabled&&gross_revenue!=null){revenue=0;for(const f of r.gam){const gross=toBRL(f.revenue,f.currency,f.date,rates),share=gross*shareRate(config,f.network),after=gross-share,context=placementTaxContext(baseline.deduction_days,f.date,f.site);const taxed=config.tax_enabled&&config.tax_percent>0;let taxRate=0;if(taxed&&config.tax_base==='revenue')taxRate=config.tax_percent/100;else if(taxed){if(context?.tax_rate==null)deductions_pending=true;else taxRate=context.tax_rate;}const tax=after*taxRate;revenue+=after-tax;revenue_share+=share;company_tax+=tax;}if(deductions_pending)revenue=null;}const timezone=r.ads.length&&r.gam.some(f=>r.ads.some(a=>a.timezone!==f.timezone));
  const matched=!!r.ads.length&&!!r.gam.length&&r.key.startsWith('web:')&&complete&&!stale&&!collision&&!overlap&&!timezone&&!deductions_pending&&cost!=null&&revenue!=null;
  const status=deductions_pending?'deductions_pending':collision?'ambiguous_campaign':timezone?'timezone':overlap?'revenue_overlap':!complete||stale?'incomplete':matched?'matched':r.ads.length&&r.gam.length&&!r.key.startsWith('web:')?'unmapped_type':r.ads.length?'cost_only':'revenue_only';
  return {reported_placements:[...new Set(r.gam.map(f=>f.reported_placement||f.placement))],placement_resolution:r.gam.some(f=>f.placement_resolution==='truncated_unresolved')?'truncated_unresolved':r.gam.some(f=>f.placement_resolution==='truncated_unique')?'truncated_unique':null,placement:r.placement,type:r.type||'WEBSITE',key:r.key,cost,revenue,gross_revenue,revenue_share,company_tax,profit:matched?revenue-cost:null,roi:matched&&cost>0?(revenue-cost)/cost:null,comparable:matched,status,clicks:r.ads.length?r.ads.reduce((s,f)=>s+f.clicks,0):null,impressions:r.ads.length?r.ads.reduce((s,f)=>s+f.impressions,0):null,...adsMetrics(r.ads,rates),...gamMetrics(r.gam,rates),sites:[...new Set(r.gam.map(f=>f.site))]};
 }).sort((a,b)=>(b.cost??-1)-(a.cost??-1)||a.placement.localeCompare(b.placement));
 const eligible=items.filter(r=>r.comparable),comparedCost=eligible.reduce((s,r)=>s+r.cost,0),comparedRevenue=eligible.reduce((s,r)=>s+r.revenue,0),detailCost=sum(ads,'cost'),snapshotCost=sum(totals,'cost'),campaignCost=Number.isFinite(baseline?.cost)?baseline.cost:snapshotCost;
 return {...(baseline?.deductions?{deductions:deductionSummary(baseline.deductions)}:{}),account,campaign,start,end,rows:items,complete,stale,totals:{cost:eligible.length?comparedCost:null,revenue:eligible.length?comparedRevenue:null,profit:eligible.length?comparedRevenue-comparedCost:null,roi:eligible.length&&comparedCost>0?(comparedRevenue-comparedCost)/comparedCost:null},coverage:{matched:eligible.length,placements:items.length,campaign_cost:campaignCost,placement_campaign_cost:snapshotCost,roi_cost:comparedCost,outside_roi_cost:campaignCost!=null?Math.max(0,campaignCost-comparedCost):null,unmatched_detail_cost:detailCost!=null?Math.max(0,detailCost-comparedCost):null,detail_cost:detailCost,cost_difference:campaignCost!=null&&detailCost!=null?campaignCost-detailCost:null,tracked_revenue:revenueTotal,campaign_revenue:baseline?.revenue??null},warnings:[...(ads.length&&revenues.some(f=>f.placement_resolution==='truncated_unique')?['UTMs de placement limitadas a 40 caracteres foram conciliadas com um único domínio do Google Ads no mesmo dia e grupo.']:[]),...(ads.length&&revenues.some(f=>f.placement_resolution==='truncated_unresolved')?['Há UTMs de placement com 40 caracteres sem correspondência única no Google Ads para o dia e grupo. A receita foi preservada separadamente.']:[]),...(items.some(r=>r.status==='deductions_pending')?['O imposto por placement aguarda a base diária da campanha. Lucro e ROI ficam em aberto.']:[]),...(!complete?['A coleta de placements está incompleta. Lucro e ROI aguardam as fontes.']:[]),...(stale?['A última atualização de uma fonte falhou. Os dados anteriores foram preservados.']:[]),...(collision?['O ID da campanha aparece em mais de uma conta. A receita por utm_content exige desambiguação.']:[]),...(overlap?['A receita de utm_content supera o relatório de utm_campaign. Confira os valores enviados nas tags; o ROI foi mantido em aberto.']:[])]};
}

export function adgroupRevenueReport(input){
 const inScope=f=>f.account===input.account&&f.campaign===input.campaign&&f.date>=input.start&&f.date<=input.end;
 const ads=(input.ads||[]).filter(inScope),totals=(input.groupTotals||[]).filter(inScope),groups=new Map(),names=new Map();
 const ensure=id=>{if(!groups.has(id))groups.set(id,[]);};
 for(const fact of input.revenues||[]){const parsed=parsePlacementContent(fact.utm),f=parsed?{...fact,...parsed}:fact;if(f.campaign!==input.campaign||f.date<input.start||f.date>input.end)continue;const id=f.adgroup||'';ensure(id);groups.get(id).push(f);}
 for(const f of [...ads,...totals]){if(f.adgroup_name&&f.adgroup)names.set(f.adgroup,f.adgroup_name);if(f.adgroup)ensure(f.adgroup);}
 const all=[...groups.values()].flat(),overall=placementReport({...input,ads:[],totals:[],revenues:all}),overlap=overall.rows.some(r=>r.status==='revenue_overlap');
 const sumCost=facts=>{let total=0;for(const f of facts){const value=toBRL(f.cost,f.currency,f.date,input.rates);if(!Number.isFinite(value))return null;total+=value;}return total;};
 const rows=[];if(!input.collision)for(const [id,facts]of groups){const groupAds=ads.filter(f=>id&&f.adgroup===id),groupCosts=totals.filter(f=>id&&f.adgroup===id),detail=placementReport({...input,ads:groupAds,totals:groupCosts,revenues:facts,complete:Boolean(input.placementComplete&&input.gamComplete&&!overlap),stale:false});
  // Sum only revenue facts through the same deduction model; unmatched cost rows never turn missing revenue into zero.
  const revenueDetail=placementReport({...input,ads:[],totals:[],revenues:facts});
  const revenue=facts.length&&revenueDetail.rows.every(r=>r.revenue!=null)?revenueDetail.rows.reduce((s,r)=>s+r.revenue,0):null,gross=facts.length&&revenueDetail.rows.every(r=>r.gross_revenue!=null)?revenueDetail.rows.reduce((s,r)=>s+r.gross_revenue,0):null;
  const cost=id&&(groupCosts.length||input.costComplete)?sumCost(groupCosts):null;
  const timezones=[...new Set([...groupCosts.map(f=>f.timezone),...(input.groupTimezones||[])].filter(Boolean))],timezone=facts.some(f=>timezones.some(t=>t!==f.timezone));
  const comparable=Boolean(id&&input.costComplete&&!input.costStale&&input.gamComplete&&!overlap&&!timezone&&cost!=null&&revenue!=null);
  const status=!id?'unknown':!input.costComplete||input.costStale?'cost_pending':!input.gamComplete?'revenue_pending':timezone?'timezone':overlap?'revenue_overlap':cost==null?'fx_pending':revenue==null?'unmatched':'matched';
  rows.push({id:id||null,name:id?(names.get(id)||'Grupo '+id):'Grupo não informado',cost,revenue,gross_revenue:gross,profit:comparable?revenue-cost:null,roi:comparable&&cost>0?(revenue-cost)/cost:null,comparable,status,...gamMetrics(facts,input.rates),placements:detail.rows.map(({placement,key,cost,revenue,gross_revenue,profit,roi,ecpm,pmr,cpc,cost_per_conversion,status,placement_resolution,reported_placements})=>({placement,key,cost,revenue,gross_revenue,profit,roi,ecpm,pmr,cpc,cost_per_conversion,status,placement_resolution,reported_placements}))});
 }
 rows.sort((a,b)=>(b.cost??-1)-(a.cost??-1)||(b.revenue??-1)-(a.revenue??-1)||a.name.localeCompare(b.name));
 return {account:input.account,campaign:input.campaign,start:input.start,end:input.end,rows:input.adgroup?rows.filter(r=>(r.id||'unknown')===input.adgroup):rows};
}
