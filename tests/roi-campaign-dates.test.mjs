import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createCampaignDates,campaignTimestamp} from '../apps/roi/campaign-dates.mjs';
import {campaignDateInfo,compareCampaignDates} from '../apps/roi/public/campaign-report.js';
import {costFacts} from '../apps/roi/ads.mjs';
import {reconcile} from '../apps/roi/model.mjs';
const account={id:'1234567890',mcc:'9876543210'},day='2026-12-10';
const event=(id,date='2026-12-02 14:35:12.123456',patch={})=>({changeEvent:{changeResourceName:`customers/${account.id}/campaigns/${id}`,changeDateTime:date,changeResourceType:'CAMPAIGN',resourceChangeOperation:'CREATE',...patch}});
const fact=(campaign,start='2026-12-03 00:00:00')=>({account:account.id,campaign,campaign_start_at:start,timezone:'America/Sao_Paulo'});
const result={rows:[{account:account.id,campaign:'42',name:'Confirmada',cost:10,revenue:20,profit:10,roi:1},{account:account.id,campaign:'43',name:'Antiga'},{account:'9999999999',campaign:'42',name:'Outra conta'},{account:account.id,campaign:'44',name:'Sem data'}]};
function fixture(rows=[event('42')]){const db=new DatabaseSync(':memory:'),calls=[];let date=new Date('2026-12-10T15:00:00Z'),error;const google={search:async(...args)=>{calls.push(args);if(error)throw error;return rows;}};const options={now:()=>date},service=createCampaignDates(db,google,options);return {db,google,service,calls,options,set date(v){date=new Date(v);},set error(v){error=v;}};}
test('creation events are confirmed, scoped and persisted separately from the editable start date',async()=>{
 const f=fixture([event('42'),event('42','2026-12-04 00:00:00'),event('43','2026-12-02 00:00:00',{resourceChangeOperation:'UPDATE'}),event('42','2026-12-02 00:00:00',{changeResourceName:'customers/9999999999/campaigns/42'}),event('44','2026-02-30 00:00:00')]);
 try{await f.service.capture(account,[fact('42'),fact('43','2025-01-01 00:00:00')]);let report=f.service.enrich(result);assert.equal(report.rows[0].created_at,'2026-12-02 14:35:12');assert.equal(report.rows[0].campaign_start_at,'2026-12-03 00:00:00');assert.equal(report.rows[0].campaign_date_source,'creation');assert.equal(report.rows[1].created_at,null);assert.equal(report.rows[1].campaign_date_source,'start');assert.equal(report.rows[2].campaign_date,null);assert.equal(report.rows[3].campaign_date,null);assert.equal(result.rows[0].created_at,undefined);assert.equal(report.rows[0].profit,10);
 f.date='2027-02-01T15:00:00Z';f.google.search=async()=>[];const reopened=createCampaignDates(f.db,f.google,f.options);await reopened.capture(account,[fact('42','2026-12-05 00:00:00')]);report=reopened.enrich(result);assert.equal(report.rows[0].created_at,'2026-12-02 14:35:12');assert.equal(report.rows[0].campaign_start_at,'2026-12-05 00:00:00');assert.equal(report.rows[0].campaign_date_timezone,'America/Sao_Paulo');
 }finally{f.db.close();}
});
test('creation capture runs once per account day, coalesces calls, does not retry errors hourly and preserves dates',async()=>{
 const f=fixture();try{await Promise.all([f.service.capture(account,[fact('42')]),f.service.capture(account,[fact('43')])]);assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],account.id);assert.equal(f.calls[0][2],account.mcc);assert.match(f.calls[0][1],/>= '2026-11-11 00:00:00'/);assert.match(f.calls[0][1],/LIMIT 10000/);assert.doesNotMatch(f.calls[0][1],/user_email/);
 await f.service.capture(account);assert.equal(f.calls.length,1);f.date='2026-12-11T15:00:00Z';f.error=Error('quota');await f.service.capture(account);await f.service.capture(account);assert.equal(f.calls.length,2);assert.equal(f.service.enrich(result).rows[0].created_at,'2026-12-02 14:35:12');assert.ok(f.db.prepare('SELECT error FROM roi_campaign_date_checks').get().error);
 }finally{f.db.close();}
});
test('creation history windows follow the account timezone across midnight',async()=>{
 const f=fixture([]);try{f.date='2026-12-10T01:00:00Z';await f.service.capture(account,[fact('42')]);assert.match(f.calls[0][1],/< '2026-12-09 22:00:01'/);assert.equal(f.db.prepare('SELECT day FROM roi_campaign_date_checks').get().day,'2026-12-09');}finally{f.db.close();}
});
test('creation query splits saturated windows without losing boundary events or falsely saving truncated results',async()=>{
 const f=fixture([]);let calls=0;f.google.search=async(id,q)=>{calls++;if(calls===1)return Array(10000).fill(event('99'));if(calls===2)return [event('42','2026-11-12 00:00:00.999999')];return [event('43','2026-12-09 00:00:00')];};
 try{await f.service.capture(account);assert.equal(calls,3);const rows=f.service.enrich(result).rows;assert.equal(rows[0].created_at,'2026-11-12 00:00:00');assert.equal(rows[1].created_at,'2026-12-09 00:00:00');assert.equal(f.db.prepare('SELECT count(*) n FROM roi_campaign_dates WHERE campaign=?').get('99').n,0);}finally{f.db.close();}
});
test('campaign dates distinguish creation and start, sort chronologically both ways and leave unknown dates last',()=>{
 const rows=[{name:'Unknown'},{name:'Start',campaign_start_at:'2026-11-01 00:00:00'},{name:'Created',created_at:'2026-12-01 00:00:00',campaign_start_at:'2026-10-01 00:00:00'}];
 assert.deepEqual([...rows].sort((a,b)=>compareCampaignDates(a,b,1)).map(r=>r.name),['Start','Created','Unknown']);assert.deepEqual([...rows].sort((a,b)=>compareCampaignDates(a,b,-1)).map(r=>r.name),['Created','Start','Unknown']);
 assert.equal(campaignDateInfo(rows[1]).text,'Início: 01/11/2026');assert.equal(campaignDateInfo(rows[2]).text,'Criada em 01/12/2026');assert.equal(campaignDateInfo(rows[0]),null);
 for(const invalid of ['2026-02-30 00:00:00','2026-12-10 25:00:00','<script>','10/12/2026',null])assert.equal(campaignTimestamp(invalid),null);
});
test('start dates use the existing cost query and propagate through reconciliation without extra API reads',async()=>{
 const calls=[],campaign={id:'42',name:'Teste',status:'ENABLED',startDateTime:'2026-10-01 00:00:00',advertisingChannelType:'DISPLAY'},metrics={costMicros:'1000000',clicks:'1'};
 const google={search:async(id,q)=>{calls.push(q);if(q.includes('FROM customer'))return [{customer:{currencyCode:'BRL',timeZone:'America/Sao_Paulo'}}];if(q.includes('FROM campaign'))return [{campaign,segments:{date:day},metrics}];return [{campaign,segments:{date:day},metrics,adGroupAd:{ad:{finalUrls:['https://example.com/?utm_campaign=42']}}}];}};
 const facts=await costFacts(google,account,day,day);assert.equal(calls.length,3);assert.match(calls[1],/campaign.start_date_time/);assert.equal(facts[0].campaign_start_at,campaign.startDateTime);assert.equal(reconcile(facts,[],{}).rows[0].campaign_start_at,campaign.startDateTime);
});
import {createROIAPI} from '../apps/roi/api.mjs';
import {createROIWarehouse} from '../apps/roi/warehouse.mjs';
import {today} from '../apps/roi/fx.mjs';
test('campaign dates enrich current and archived API reports while preserving reader scope',async()=>{
 const f=fixture();const api=createROIAPI({db:f.db},{google:f.google,admanager:{},autoSync:false}),warehouse=createROIWarehouse(f.db),date=today();
 warehouse.putMeta('catalog',{accounts:[account],networks:[{id:'9'}]});
 f.db.prepare('INSERT INTO roi_settings VALUES (1,?)').run(JSON.stringify({accounts:[account.id],networks:['9']}));
 const costs=['42','43'].map(campaign=>({...fact(campaign),name:'Campaign '+campaign,account_name:'Account',site:'example.com',utm:campaign,currency:'BRL',date,cost:10}));warehouse.saveSource('ads',account.id,date,date,costs);
 try{
  await f.service.capture(account,costs);
  const origin='https://roi.test',get=(path,user={role:'admin'})=>api(new Request(origin+'/apps/roi/api'+path),user);
  const report=await(await get('/report?start='+date+'&end='+date)).json();assert.equal(report.result.rows.find(r=>r.campaign==='42').created_at,'2026-12-02 14:35:12');assert.equal(report.result.rows.find(r=>r.campaign==='43').campaign_date_source,'start');
  const scoped=await(await get('/report?start='+date+'&end='+date,{role:'reader',grants:[{account:account.id,campaigns:['42']}]})).json();assert.equal(scoped.result.rows.length,1);assert.equal(scoped.result.rows[0].created_at,'2026-12-02 14:35:12');
  const id='a'.repeat(32);f.db.prepare('INSERT INTO roi_runs VALUES (?,?,?,?,?,?,?,?,?,?)').run(id,'done',date,date,JSON.stringify({accounts:[account.id],networks:['9']}),JSON.stringify({rows:result.rows}), 'Done',null,new Date().toISOString(),new Date().toISOString());
  const archive=await(await get('/run?id='+id)).json();assert.equal(archive.result.rows[0].created_at,'2026-12-02 14:35:12');
  assert.equal(f.calls.length,1,'Report reads must not request Google Ads');
 }finally{api.stopAuto();f.db.close();}
});
