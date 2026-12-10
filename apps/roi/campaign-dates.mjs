import {AdsError} from '../google-ads/client.mjs';
const validId=id=>typeof id==='string'&&/^\d{1,20}$/.test(id);
export function campaignTimestamp(value){
 if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)?$/.test(value))return null;
 const normalized=value.length===10?value+' 00:00:00':value.slice(0,19),iso=normalized.replace(' ','T')+'Z',date=new Date(iso);
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,19)===normalized.replace(' ','T')?normalized:null;
}
const localStamp=(now,timezone)=>{
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
 return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
};
export function createCampaignDates(db,google,{now=()=>new Date()}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_campaign_dates(account TEXT NOT NULL,campaign TEXT NOT NULL,created_at TEXT,start_at TEXT,timezone TEXT,observed_at TEXT NOT NULL,PRIMARY KEY(account,campaign));
 CREATE TABLE IF NOT EXISTS roi_campaign_date_checks(account TEXT PRIMARY KEY,day TEXT NOT NULL,attempted_at TEXT NOT NULL,error TEXT);`);
 const pending=new Map();
 const remember=db.prepare(`INSERT INTO roi_campaign_dates VALUES (?,?,?,?,?,?) ON CONFLICT(account,campaign) DO UPDATE SET created_at=CASE WHEN excluded.created_at IS NULL THEN created_at WHEN created_at IS NULL OR excluded.created_at<created_at THEN excluded.created_at ELSE created_at END,start_at=COALESCE(excluded.start_at,start_at),timezone=COALESCE(excluded.timezone,timezone),observed_at=excluded.observed_at`);
 function observe(account,facts){
  for(const fact of facts){if(!validId(fact.campaign)||fact.account!==account)continue;const start=campaignTimestamp(fact.campaign_start_at);if(start)remember.run(account,fact.campaign,null,start,fact.timezone||null,now().toISOString());}
 }
 async function capture(account,facts=[]){
  observe(account.id,facts);if(pending.has(account.id))return pending.get(account.id);
  const task=(async()=>{
   const timezone=facts.find(f=>f.timezone)?.timezone||account.timezone||'America/Sao_Paulo',stamp=now().toISOString();let end;
   try{end=localStamp(now(),timezone);}catch{end=localStamp(now(),'America/Sao_Paulo');}
   const day=end.slice(0,10);end=new Date(Date.parse(end.replace(' ','T')+'Z')+1000).toISOString().slice(0,19).replace('T',' ');if(db.prepare('SELECT day FROM roi_campaign_date_checks WHERE account=?').get(account.id)?.day===day)return;
   db.prepare('INSERT OR REPLACE INTO roi_campaign_date_checks VALUES (?,?,?,NULL)').run(account.id,day,stamp);
   try{
    const start=new Date(day+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-29);
    async function scan(from,to,depth=0){
     const rows=await google.search(account.id,`SELECT change_event.change_date_time, change_event.change_resource_name, change_event.change_resource_type, change_event.resource_change_operation FROM change_event WHERE change_event.change_date_time >= '${from}' AND change_event.change_date_time < '${to}' AND change_event.change_resource_type = 'CAMPAIGN' AND change_event.resource_change_operation = 'CREATE' ORDER BY change_event.change_date_time ASC LIMIT 10000`,account.mcc);
     if(rows.length>=10000){
      const a=Date.parse(from.replace(' ','T')+'Z'),b=Date.parse(to.replace(' ','T')+'Z'),mid=Math.floor((a+b)/2000)*1000;
      if(depth>=22||mid<=a||mid>=b)throw new AdsError('Histórico de criação excedeu o limite da consulta.',{status:422});
      const fmt=n=>new Date(n).toISOString().slice(0,19).replace('T',' ');await scan(from,fmt(mid),depth+1);await scan(fmt(mid),to,depth+1);return;
     }
     for(const row of rows){const e=row.changeEvent,created=campaignTimestamp(e?.changeDateTime),match=e?.changeResourceName?.match(new RegExp('^customers/'+account.id+'/campaigns/(\\d{1,20})$'));
      if(!match||!created||created<from||created>=to||e.changeResourceType!=='CAMPAIGN'||e.resourceChangeOperation!=='CREATE')continue;
      remember.run(account.id,match[1],created,null,timezone,stamp);
     }
    }
    await scan(start.toISOString().slice(0,10)+' 00:00:00',end);
   }catch{db.prepare('UPDATE roi_campaign_date_checks SET error=? WHERE account=?').run('Não foi possível consultar todos os eventos de criação; as datas confirmadas foram preservadas.',account.id);}
  })();pending.set(account.id,task);try{await task;}finally{pending.delete(account.id);}
 }
 function enrich(result){
  if(!result?.rows)return result;const accounts=[...new Set(result.rows.map(r=>r.account))],dates=new Map();
  for(const account of accounts)for(const r of db.prepare('SELECT * FROM roi_campaign_dates WHERE account=?').all(account))dates.set(account+':'+r.campaign,r);
  return {...result,rows:result.rows.map(row=>{const date=dates.get(row.account+':'+row.campaign),created_at=date?.created_at||null,start_at=date?.start_at||campaignTimestamp(row.campaign_start_at);return {...row,created_at,campaign_start_at:start_at,campaign_date:created_at||start_at||null,campaign_date_source:created_at?'creation':start_at?'start':null,campaign_date_timezone:date?.timezone||row.timezone||null};})};
 }
 return {capture,observe,enrich};
}
