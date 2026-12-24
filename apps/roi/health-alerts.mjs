import {canCampaign} from '../../lib/users.mjs';
import {AdsError} from '../google-ads/client.mjs';
import {effectiveHealthRules} from './health-rules.mjs';

export function campaignAlerts(db){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_health_alerts(
 id INTEGER PRIMARY KEY, account TEXT NOT NULL,campaign TEXT NOT NULL,site TEXT NOT NULL,
 rule TEXT NOT NULL,name TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,finding TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0);
 CREATE UNIQUE INDEX IF NOT EXISTS roi_alert_active ON roi_health_alerts(account,campaign,site,rule) WHERE resolved=0;
 CREATE TABLE IF NOT EXISTS roi_alert_reads(alert INTEGER NOT NULL,viewer TEXT NOT NULL,PRIMARY KEY(alert,viewer));`);
 const active=db.prepare('SELECT * FROM roi_health_alerts WHERE resolved=0');
 const close=db.prepare('UPDATE roi_health_alerts SET resolved=1 WHERE id=?');
 const update=db.prepare(`INSERT INTO roi_health_alerts(account,campaign,site,rule,name,start,end,finding) VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(account,campaign,site,rule) WHERE resolved=0 DO UPDATE SET name=excluded.name,start=excluded.start,end=excluded.end,finding=excluded.finding`);
 const selected=(rules,key)=>rules.enabled.includes(key)&&rules.notify?.includes(key);
 function evaluate(config,{rows,start,end}){
  const key=r=>JSON.stringify([r.account,r.campaign,r.site]),seen=new Map(rows.map(r=>[key(r),r]));
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const alert of active.all()){
    const row=seen.get(key(alert)),rules=effectiveHealthRules(config,alert.account,alert.site);
    if(!selected(rules,alert.rule)||(row?.evaluable.includes(alert.rule)&&!row.findings.some(f=>f.rule===alert.rule)))close.run(alert.id);
   }
   for(const row of rows)for(const f of row.findings){
    if(selected(row.rules,f.rule))update.run(row.account,row.campaign,row.site,f.rule,row.name||row.campaign,start,end,JSON.stringify(f));
   }
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 const viewer=user=>user.id||user.email;
 function list(user,offset=0,onlyCount=false){
  if(!Number.isSafeInteger(offset)||offset<0)throw new AdsError('Página inválida.',{status:400});
  const args=[viewer(user)];
  let scope='';
  if(user.role!=='admin'){
   scope=" WHERE EXISTS (SELECT 1 FROM json_each(?) g WHERE json_extract(g.value,'$.account')=a.account AND (json_type(g.value,'$.campaigns')='null' OR EXISTS (SELECT 1 FROM json_each(g.value,'$.campaigns') c WHERE c.value=a.campaign)))";
   args.push(JSON.stringify(user.grants||[]));
  }
  const from=' FROM roi_health_alerts a LEFT JOIN roi_alert_reads r ON r.alert=a.id AND r.viewer=?'+scope;
  const counts=db.prepare('SELECT COUNT(*) AS total, COUNT(CASE WHEN r.alert IS NULL AND a.resolved=0 THEN 1 END) AS unread'+from).get(...args);
  if(onlyCount)return counts;
  const rows=db.prepare('SELECT a.*,r.alert IS NOT NULL AS was_read'+from+' ORDER BY resolved,end DESC,a.id DESC LIMIT 30 OFFSET ?').all(...args,offset);
  return {...counts,items:rows.map(r=>({...r,finding:JSON.parse(r.finding)}))};
 }
 function mark(user,id){
  const row=Number.isSafeInteger(id)&&db.prepare('SELECT account,campaign FROM roi_health_alerts WHERE id=?').get(id);
  if(!row||!canCampaign(user,row.account,row.campaign))throw new AdsError('Alerta indisponível.',{status:404});
  db.prepare('INSERT OR IGNORE INTO roi_alert_reads VALUES(?,?)').run(id,viewer(user));
  return {ok:true};
 }
 return {evaluate,list,mark};
}
