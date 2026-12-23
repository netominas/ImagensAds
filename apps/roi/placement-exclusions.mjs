import {randomBytes} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {today} from './fx.mjs';
import {placementKey} from './placement-model.mjs';

function hostOf(fact){
 if(fact.type!=='WEBSITE'||typeof fact.placement!=='string')return null;
 // Accept only a reported host. Never broaden a page, opaque identifier or GAM prefix.
 const match=/^(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)\/?$/i.exec(fact.placement);
 return match && match[1].length<=250 ? match[1].toLowerCase() : null;
}
export function displayTargets(records){
 const targets=new Map();
 for(const record of records){
  if(record.type!=='DISPLAY')continue;
  for(const fact of record.placements||[]){
   const host=hostOf(fact);
   if(host)targets.set(host,placementKey(fact.placement,fact.type));
  }
 }
 return targets;
}

export function createPlacementExclusions(db,google){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_placement_exclusions(
 account TEXT NOT NULL,campaign TEXT NOT NULL,host TEXT NOT NULL,id TEXT NOT NULL,
 status TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(account,campaign,host))`);
 db.exec(`CREATE TABLE IF NOT EXISTS roi_group_placement_exclusions(
 account TEXT NOT NULL,campaign TEXT NOT NULL,adgroup TEXT NOT NULL,host TEXT NOT NULL,id TEXT NOT NULL,
 status TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(account,campaign,adgroup,host))`);
 const inFlight=new Set();
 const fail=(message,status)=>{throw new AdsError(message,{status});};
 const confirmed=(account,campaign)=>new Set(db.prepare("SELECT host FROM roi_placement_exclusions WHERE account=? AND campaign=? AND status='confirmed'").all(account,campaign).map(r=>r.host));
 function confirmedGroups(account,campaign){
  const rows=db.prepare("SELECT adgroup,host FROM roi_group_placement_exclusions WHERE account=? AND campaign=? AND status='confirmed'").all(account,campaign);
  return new Set(rows.map(r=>r.adgroup+':'+r.host));
 }
 async function apply(account,campaign,host,adgroup=null){
  const table=adgroup?'roi_group_placement_exclusions':'roi_placement_exclusions';
  const columns=adgroup?'account,campaign,adgroup,host':'account,campaign,host';
  const where=columns.split(',').map(column=>column+'=?').join(' AND ');
  const args=adgroup?[account.id,campaign,adgroup,host]:[account.id,campaign,host],key=args.join(':');
  const placeholders=args.map(()=>'?').join(',');
  if(inFlight.has(key))fail('Uma exclusão deste canal está em andamento.',409);
  inFlight.add(key);
  try{
   const search=query=>google.search(account.id,query,account.mcc);
   const [row]=await search(adgroup?
    `SELECT ad_group.id, ad_group.name, campaign.advertising_channel_type FROM ad_group WHERE campaign.id = ${campaign} AND ad_group.id = ${adgroup} AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`:
    `SELECT campaign.advertising_channel_type FROM campaign WHERE campaign.id = ${campaign} AND campaign.status != 'REMOVED'`);
   if(row?.campaign?.advertisingChannelType!=='DISPLAY')fail('Esta ação exige uma campanha de Display disponível.',422);
   if(adgroup&&String(row.adGroup?.id)!==adgroup)fail('Grupo indisponível nesta campanha.',422);
   const negatives=await search(adgroup?
    `SELECT ad_group_criterion.placement.url FROM ad_group_criterion WHERE campaign.id = ${campaign} AND ad_group.id = ${adgroup} AND ad_group_criterion.type = 'PLACEMENT' AND ad_group_criterion.negative = TRUE AND ad_group_criterion.status != 'REMOVED'`:
    `SELECT campaign_criterion.placement.url FROM campaign_criterion WHERE campaign.id = ${campaign} AND campaign_criterion.type = 'PLACEMENT' AND campaign_criterion.negative = TRUE AND campaign_criterion.status != 'REMOVED'`);
   const exists=negatives.some(r=>hostOf({type:'WEBSITE',placement:(adgroup?r.adGroupCriterion:r.campaignCriterion)?.placement?.url})===host);
   let op=db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...args);
   if(!exists){
    const operations=adgroup?[{adGroupCriterionOperation:{create:{adGroup:'customers/'+account.id+'/adGroups/'+adgroup,negative:true,placement:{url:host}}}}]:[{campaignCriterionOperation:{create:{campaign:'customers/'+account.id+'/campaigns/'+campaign,negative:true,placement:{url:host}}}}];
    await google.mutate(account.id,operations,{mcc:account.mcc,validateOnly:true});
    if(op?.status!=='pending'){
     op={id:randomBytes(16).toString('hex'),created:new Date().toISOString()};
     db.prepare(`INSERT OR REPLACE INTO ${table} (${columns},id,status,created) VALUES (${placeholders},?,'pending',?)`).run(...args,op.id,op.created);
    }
    let response;
    try{response=await google.mutate(account.id,operations,{mcc:account.mcc,validateOnly:false});}
    catch(error){
     if(error.definite){db.prepare(`DELETE FROM ${table} WHERE id=?`).run(op.id);throw error;}
     fail('O envio ficou sem confirmação. Consulte novamente para conferir a exclusão no Google Ads.',409);
    }
    const resource=response?.mutateOperationResponses?.[0]?.[adgroup?'adGroupCriterionResult':'campaignCriterionResult']?.resourceName||'';
    if(!resource.startsWith('customers/'+account.id+(adgroup?'/adGroupCriteria/'+adgroup:'/campaignCriteria/'+campaign)+'~'))fail('O Google Ads ainda não confirmou a exclusão.',409);
   }else if(op?.status!=='pending'){
    if(!op)db.prepare(`INSERT INTO ${table} (${columns},id,status,created) VALUES (${placeholders},?,'confirmed',?)`).run(...args,randomBytes(16).toString('hex'),new Date().toISOString());
    return {alreadyExcluded:true};
   }
   db.exec('BEGIN IMMEDIATE');
   try{
    const stamp=new Date().toISOString();
    db.prepare("INSERT INTO roi_campaign_changes(id,account,campaign,date,type,description,created,updated,source) VALUES (?,?,?,?,'targeting',?,?,?,'google_ads')").run(op.id,account.id,campaign,today(),(adgroup?'Exclusão de canal no grupo '+row.adGroup.name+' (ID '+adgroup+'): ':'Exclusão de canal na campanha de Display: ')+host,stamp,stamp);
    db.prepare(`UPDATE ${table} SET status='confirmed' WHERE id=?`).run(op.id);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
   return {alreadyExcluded:false};
  }finally{inFlight.delete(key);}
 }
 return {confirmed,confirmedGroups,apply};
}
