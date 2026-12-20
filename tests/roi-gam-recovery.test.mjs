import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createGamRecovery} from '../apps/roi/gam-recovery.mjs';

test('historical GAM recovery respects scope, persistence, hourly and daily budget',()=>{
 const db=new DatabaseSync(':memory:');
 for(const table of ['roi_source_days','roi_placement_days']){
  db.exec(`CREATE TABLE ${table}(kind,source,day,last_attempt,error,PRIMARY KEY(kind,source,day))`);
 }
 const add=(table,source,day,error)=>db.prepare(`INSERT OR REPLACE INTO ${table} VALUES('gam',?,?,'2026-11-01',?)`).run(source,day,error);
 add('roi_source_days','a','2026-10-01','failure');
 add('roi_source_days','b','2026-09-01','failure');
 add('roi_source_days','a','2026-09-01',null);
 let recovery=createGamRecovery(db);
 const claim=(date,h,roi=true,placements=false)=>recovery.claim({day:date,now:new Date(date+'T'+h+':00:00Z'),networks:['a'],roi,placements});
 assert.equal(claim('2026-12-01','10',false,true),null);
 for(const date of ['2026-12-01','2026-12-02','2026-12-03']){
  assert.equal(claim(date,'10').day,'2026-10-01');recovery=createGamRecovery(db);
  assert.equal(claim(date,'11'),null);
 }
 assert.equal(claim('2026-12-04','10'),null);
 add('roi_source_days','a','2026-10-01',null);
 add('roi_source_days','a','2026-10-01','new failure');
 assert.equal(claim('2026-12-04','10').kind,'gam-roi');
 for(const n of ['01','02','03','04'])add('roi_placement_days','a','2026-11-'+n,'failure');
 assert.equal(claim('2026-12-04','10',false,true),null);
 for(const h of ['11','12','13'])assert.equal(claim('2026-12-04',h,false,true).kind,'gam-placements');
 assert.equal(claim('2026-12-04','14',false,true),null);
 db.close();
});
