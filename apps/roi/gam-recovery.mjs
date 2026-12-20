export function gamFailureDates(rows){
 const byReason=new Map();
 for(const {day,error} of rows){
  if(!error)continue;
  if(!byReason.has(error))byReason.set(error,[]);
  byReason.get(error).push(day.split('-').reverse().join('/'));
 }
 return [...byReason].map(([reason,days])=>days.join(', ')+' · '+reason).join(' | ');
}

export function createGamRecovery(db){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_gam_retry(
  kind TEXT, source TEXT, day TEXT, attempts INTEGER NOT NULL, last_try TEXT NOT NULL,
  PRIMARY KEY(kind,source,day));
 CREATE TABLE IF NOT EXISTS roi_gam_retry_budget(id INTEGER PRIMARY KEY,day TEXT,count INTEGER,last_try TEXT);`);
 for(const [table,kind] of [['roi_source_days','gam-roi'],['roi_placement_days','gam-placements']]){
  db.exec(`CREATE TRIGGER IF NOT EXISTS clear_retry_${table} AFTER INSERT ON ${table}
   WHEN NEW.kind='gam' AND NEW.error IS NULL BEGIN
   DELETE FROM roi_gam_retry WHERE kind='${kind}' AND source=NEW.source AND day=NEW.day; END;`);
 }
 function claim({networks,roi,placements,day,now=new Date()}){
  if(!networks.length||(!roi&&!placements))return null;
  db.exec('BEGIN IMMEDIATE');
  try{
   const stamp=now.toISOString(),hourAgo=new Date(+now-3600000).toISOString(),yesterday=new Date(+now-86400000).toISOString();
   const budget=db.prepare('SELECT * FROM roi_gam_retry_budget WHERE id=1').get();
   let task;
   if(!budget||(budget.last_try<=hourAgo&&(budget.day!==day||budget.count<4))){
    task=db.prepare(`WITH pending AS (
     SELECT 'gam-roi' kind, source,day,last_attempt FROM roi_source_days WHERE ? AND kind='gam' AND error IS NOT NULL
     UNION ALL SELECT 'gam-placements',source,day,last_attempt FROM roi_placement_days WHERE ? AND kind='gam' AND error IS NOT NULL)
     SELECT p.kind,p.source,p.day FROM pending p LEFT JOIN roi_gam_retry r USING(kind,source,day)
     WHERE p.source IN (SELECT value FROM json_each(?)) AND p.day<? AND p.last_attempt<=?
      AND coalesce(r.attempts,0)<3 AND (r.last_try IS NULL OR r.last_try<=?)
     ORDER BY coalesce(r.attempts,0),p.day,p.source,p.kind LIMIT 1`).get(+roi,+placements,JSON.stringify(networks),day,hourAgo,yesterday);
    if(task){
     db.prepare(`INSERT INTO roi_gam_retry VALUES (?,?,?,1,?) ON CONFLICT(kind,source,day)
      DO UPDATE SET attempts=attempts+1,last_try=excluded.last_try`).run(task.kind,task.source,task.day,stamp);
     db.prepare('INSERT OR REPLACE INTO roi_gam_retry_budget VALUES(1,?,?,?)').run(day,budget?.day===day?budget.count+1:1,stamp);
    }
   }
   db.exec('COMMIT');return task||null;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {claim};
}
