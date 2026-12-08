import {placementKey} from './placement-model.mjs';

// Import one account-wide batch instead of repeating placement queries per campaign.
export async function importPlacementAccount({google,db,save,fail,account,start,end}){
 const range={start,end},prefix=account.id+':',filter=`campaign.advertising_channel_type IN ('DISPLAY','DEMAND_GEN') AND segments.date BETWEEN '${start}' AND '${end}'`;
 const known=new Map(db.prepare("SELECT source,data FROM roi_placement_days WHERE kind='ads' AND source LIKE ? AND day BETWEEN ? AND ? AND data IS NOT NULL").all(prefix+'%',start,end).map(r=>[r.source.slice(prefix.length),JSON.parse(r.data)]));
 let customer,totals,placements;
 const fields='metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.average_cpc, metrics.conversions, metrics.interactions, metrics.conversions_from_interactions_rate, metrics.cost_per_conversion';
 try{
  customer=(await google.search(account.id,'SELECT customer.currency_code, customer.time_zone FROM customer',account.mcc))[0]?.customer;if(!customer?.currencyCode||!customer.timeZone)throw Error('Missing customer');
  totals=await google.search(account.id,`SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date, ${fields} FROM campaign WHERE ${filter}`,account.mcc);
  for(const r of totals){if(!/^\d{1,20}$/.test(String(r.campaign?.id||'')))throw Error('Invalid campaign');known.set(String(r.campaign.id),{name:r.campaign.name,type:r.campaign.advertisingChannelType});}
  placements=await google.search(account.id,`SELECT campaign.id, ad_group.id, ad_group.name, group_placement_view.placement, group_placement_view.placement_type, segments.date, ${fields} FROM group_placement_view WHERE ${filter}`,account.mcc);
  const fact=r=>{const m=r.metrics||{},campaign=String(r.campaign?.id||''),date=r.segments?.date,cost=Number(m.costMicros??NaN)/1e6,clicks=Number(m.clicks||0);if(!/^\d{1,20}$/.test(campaign)||date<start||date>end||!date||!Number.isFinite(cost)||cost<0||!Number.isFinite(clicks)||clicks<0)throw Error('Invalid placement metrics');return {account:account.id,campaign,date,currency:customer.currencyCode,timezone:customer.timeZone,cost,clicks,impressions:Number(m.impressions||0),ads_metrics:{clicks,average_cpc:Number(m.averageCpc||0)/1e6,interactions:Number(m.interactions||0),conversions:Number(m.conversions||0),conversion_rate:Number(m.conversionsFromInteractionsRate||0),cost_per_conversion:Number(m.costPerConversion||0)/1e6}};};
  const costs=totals.map(fact),details=placements.map(r=>{if(!/^\d{1,20}$/.test(String(r.adGroup?.id||'')))throw Error('Invalid group');return {...fact(r),adgroup:String(r.adGroup.id),adgroup_name:r.adGroup.name||null,placement:r.groupPlacementView?.placement||'Other',type:r.groupPlacementView?.placementType||'UNKNOWN',placement_key:placementKey(r.groupPlacementView?.placement,r.groupPlacementView?.placementType)};});
  if(details.some(f=>!known.has(f.campaign)))throw Error('Unknown campaign');
  for(const [campaign,meta]of known)save('ads',prefix+campaign,range,date=>({name:meta.name,type:meta.type,placements:details.filter(f=>f.campaign===campaign&&f.date===date),totals:costs.filter(f=>f.campaign===campaign&&f.date===date)}));
 }catch(error){for(const campaign of known.keys()){fail('ads',prefix+campaign,range,'Não foi possível importar os placements da conta Google Ads. Dados anteriores preservados.');fail('adgroup',prefix+campaign,range,'A coleta de grupos não foi concluída neste lote. Dados anteriores preservados.');}throw error;}
 try{
  const raw=await google.search(account.id,`SELECT campaign.id, ad_group.id, ad_group.name, segments.date, metrics.cost_micros FROM ad_group WHERE ${filter}`,account.mcc);
  const groups=raw.map(r=>({account:account.id,campaign:String(r.campaign?.id||''),adgroup:String(r.adGroup?.id||''),adgroup_name:r.adGroup?.name||null,date:r.segments?.date,cost:Number(r.metrics?.costMicros??NaN)/1e6,currency:customer.currencyCode,timezone:customer.timeZone}));
  if(groups.some(f=>!known.has(f.campaign)||!/^\d{1,20}$/.test(f.adgroup)||!f.date||f.date<start||f.date>end||!Number.isFinite(f.cost)||f.cost<0))throw Error('Invalid group costs');
  for(const campaign of known.keys())save('adgroup',prefix+campaign,range,date=>({facts:groups.filter(f=>f.campaign===campaign&&f.date===date),currency:customer.currencyCode,timezone:customer.timeZone}));
 }catch(error){for(const campaign of known.keys())fail('adgroup',prefix+campaign,range,'Não foi possível importar o custo total dos grupos. Dados anteriores preservados.');throw error;}
}
