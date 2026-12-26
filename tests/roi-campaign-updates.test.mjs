import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createCampaignUpdates,updateDifference} from '../apps/roi/campaign-updates.mjs';
import {createROIWarehouse,shiftDay} from '../apps/roi/warehouse.mjs';
import {deductionDefaults} from '../apps/roi/deductions.mjs';
import {today} from '../apps/roi/fx.mjs';
const account='1234567890',other='9876543210',campaign='42',network='9',day=today(),site='example.com',scope={start:day,end:day,accounts:[account],networks:[network]};
const cost=(value=100,host=site,id=account)=>({date:day,account:id,campaign,name:'Campanha',site:host,utm:campaign,currency:'BRL',timezone:'America/Sao_Paulo',cost:value});
const revenue=(value=150,host=site)=>({date:day,network,site:host,utm:campaign,currency:'BRL',timezone:'America/Sao_Paulo',revenue:value,impressions:1000});
function fixture(){const db=new DatabaseSync(':memory:');let clock=day+'T09:00:00.000Z',config=deductionDefaults();const warehouse=createROIWarehouse(db,{now:()=>clock}),options={warehouse,deductions:()=>config,now:()=>clock},service=createCampaignUpdates(db,options);return {db,warehouse,options,service,set clock(v){clock=v;},set config(v){config=v;},save:(c=100,r=150)=>{warehouse.saveSource('ads',account,day,day,[cost(c)]);warehouse.saveSource('gam',network,day,day,[revenue(r)]);},capture:(cycle='first',extra={})=>service.capture({cycle,day,scope,started_at:day+'T00:00:00.000Z',finished_at:clock,mode:'automatic',...extra}),read:(extra={})=>service.read({account,campaign,site,day,...extra})};}
test('snapshots freeze accumulated values and compute interval ROI from differences, never percentage subtraction',()=>{
 const f=fixture();try{f.save();assert.equal(f.capture().saved,2);let data=f.read();assert.equal(data.items[0].cost,100);assert.equal(data.items[0].revenue,150);assert.equal(data.items[0].roi,.5);assert.equal(data.items[0].delta.status,'first');assert.equal(data.items[0].delta.cost,null);
 f.clock=day+'T10:00:00.000Z';f.save(140,190);f.capture('second');data=f.read();assert.equal(data.items.length,2);assert.equal(data.items[1].roi,50/140);assert.deepEqual(data.items[1].delta,{cost:40,revenue:40,profit:0,roi:0,status:'ok',since:day+'T09:00:00.000Z'});assert.equal(data.items[0].cost,100,'Replacing daily facts must not rewrite saved observations');assert.equal(f.read({site:''}).items[1].cost,140);assert.equal(data.timezone,'America/Sao_Paulo');assert.equal(data.items[1].ads_at,day+'T10:00:00.000Z');assert.equal(data.items[1].gam_at,day+'T10:00:00.000Z');
 }finally{f.db.close();}
});
test('no snapshots with stale, failed, missing or disabled sources; no invented historical observations',()=>{
 const f=fixture();try{f.save();assert.equal(f.capture('missing-gam',{scope:{...scope,networks:[]}}).saved,0);assert.equal(f.capture('missing-ads',{scope:{...scope,accounts:[]}}).saved,0);assert.equal(f.capture('old',{day:shiftDay(day,-1)}).saved,0);assert.equal(f.capture('stale',{started_at:day+'T09:30:00.000Z'}).saved,0);f.warehouse.failSource('gam',network,day,day,'fail');assert.equal(f.capture().saved,0);assert.equal(f.read().items.length,0);f.save();f.warehouse.failSource('ads',account,day,day,'fail');assert.equal(f.capture().saved,0);assert.equal(f.read().items.length,0);
 }finally{f.db.close();}
});
test('scope, campaign, sites and whole-campaign values remain isolated; duplicate cycles are idempotent',()=>{
 const f=fixture();try{f.warehouse.saveSource('ads',account,day,day,[cost(),cost(50,'second.com')]);f.warehouse.saveSource('gam',network,day,day,[revenue(),revenue(100,'second.com')]);assert.equal(f.capture().saved,3);assert.equal(f.capture().saved,0);assert.equal(f.read({site:''}).items[0].cost,150);assert.equal(f.read({site:''}).items[0].revenue,250);assert.equal(f.read({site:'second.com'}).items[0].cost,50);assert.equal(f.read({account:other}).items.length,0);assert.equal(f.read({campaign:'43'}).items.length,0);assert.equal(f.read({day:shiftDay(day,-1)}).items.length,0);
 const reopened=createCampaignUpdates(f.db,f.options);assert.equal(reopened.read({account,campaign,site,day}).items[0].revenue,150);for(const bad of [{account:'bad'},{campaign:'42 OR 1=1'},{site:'*'},{day:shiftDay(day,1)},{day:'2026-02-30'}])assert.throws(()=>f.read(bad));
 }finally{f.db.close();}
});
test('discount changes preserve historical amounts and reset interval comparisons; reads redact unrelated network settings',()=>{
 const f=fixture();try{f.config={...deductionDefaults(),enabled:true,tax_enabled:true,tax_base:'revenue',tax_percent:10,networks:{[network]:20,'999':30}};f.save();f.capture();let item=f.read().items[0];assert.equal(item.revenue,108);assert.equal(item.profit,8);assert.equal(item.deductions.networks,undefined);
 f.config={...deductionDefaults(),enabled:false};f.clock=day+'T10:00:00.000Z';f.save();f.capture('new-config');const data=f.read();assert.equal(data.items[0].revenue,108);assert.equal(data.items[1].revenue,150);assert.equal(data.items[1].delta.status,'basis_changed');assert.equal(data.items[1].delta.revenue,null);
 }finally{f.db.close();}
});
test('negative corrections stay signed, carry a revision flag and do not produce misleading interval ROI',()=>{
 const a={basis:'same',comparable:true,cost:100,revenue:150,captured_at:'2026-12-11T09:00:00Z'},b={...a,cost:90,revenue:145};
 assert.deepEqual(updateDifference(b,a),{cost:-10,revenue:-5,profit:5,roi:null,status:'revision',since:a.captured_at});assert.equal(updateDifference({...b,cost:100,revenue:170},a).roi,null);assert.equal(updateDifference({...b,cost:120,revenue:155},a).roi,-.75);assert.equal(updateDifference({...b,comparable:false},a).status,'incomplete');assert.equal(updateDifference({...b,basis:'changed'},a).status,'basis_changed');
});
test('only fresh accounts with explicit ownership survive unrelated Ads failures; shared UTMs require all candidates fresh',()=>{
 const f=fixture();try{f.save();f.warehouse.saveSource('ads',other,day,day,[{...cost(1,site,other),campaign:'43'}]);f.warehouse.failSource('ads',other,day,day,'fail');assert.equal(f.capture('explicit',{scope:{...scope,accounts:[account,other]}}).saved,2);
 f.clock=day+'T10:00:00.000Z';f.warehouse.saveSource('ads',account,day,day,[{...cost(),utm:'shared'}]);f.warehouse.saveSource('gam',network,day,day,[{...revenue(),utm:'shared'}]);assert.equal(f.capture('shared',{scope:{...scope,accounts:[account,other]}}).saved,0);
 }finally{f.db.close();}
});
test('incomplete attribution is stored as pending and never produces profit or differences',()=>{
 const f=fixture();try{f.warehouse.saveSource('ads',account,day,day,[cost()]);f.warehouse.saveSource('gam',network,day,day,[]);f.capture();assert.equal(f.read().items[0].cost,100);assert.equal(f.read().items[0].revenue,null);assert.equal(f.read().items[0].profit,null);f.clock=day+'T10:00:00.000Z';f.save();f.capture('complete');assert.equal(f.read().items[1].delta.cost,null);assert.ok(['incomplete','basis_changed'].includes(f.read().items[1].delta.status));}finally{f.db.close();}
});
import {createROIAPI} from '../apps/roi/api.mjs';
test('scheduled collections persist observations with no extra provider calls; reads and reloads are local and permission-scoped',async()=>{
 const db=new DatabaseSync(':memory:'),calls={cost:0,gam:0,keys:0,events:0,rates:0};let c=100,r=150;
 const google={configured:()=>true,search:async(id,q)=>{calls.events++;assert.match(q,/FROM change_event/);return [];}};
 const admanager={keys:async()=>{calls.keys++;return [{id:'1',name:'utm_campaign',reportableType:'CUSTOM_CRITERIA'}];},report:async()=>{calls.gam++;return {mode:'CUSTOM_CRITERIA',rows:[{'Dimension.DATE':day,'Dimension.DOMAIN':site,'Dimension.CUSTOM_CRITERIA':'utm_campaign='+campaign,'Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':String(r*1e6),'Column.AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS':'1000'}]};}};
 const api=createROIAPI({db},{google,admanager,autoSync:true,loadCosts:async()=>{calls.cost++;return [cost(c)];},rates:async()=>{calls.rates++;return {};}}),warehouse=createROIWarehouse(db);
 warehouse.putMeta('catalog',{accounts:[{id:account,name:'Conta',status:'ENABLED',currency:'BRL'}],networks:[{id:network,name:'GAM',currency:'BRL',timezone:'America/Sao_Paulo'}]});warehouse.putMeta('automation_settings',{ads:true,gam:true,history:false,analysis:false,placements:false,placements_hourly:false});
 const origin='https://roi.test',request=(path,user={role:'admin'},body)=>api(new Request(origin+'/apps/roi/api'+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),user);
 try{
  await api.automaticTick();assert.deepEqual(calls,{cost:1,gam:1,keys:1,events:1,rates:1});
  let data=await(await request('/campaign-updates?account='+account+'&campaign='+campaign+'&site='+site+'&day='+day)).json();assert.equal(data.items.length,1);assert.equal(data.items[0].profit,50);
  c=140;r=190;warehouse.putMeta('auto_sync',{last_attempt:'2020-01-01T00:00:00Z',last_regular_at:'2020-01-01T00:00:00Z'});await api.automaticTick();assert.deepEqual(calls,{cost:2,gam:2,keys:2,events:1,rates:2});
  const reader={role:'reader',grants:[{account,campaigns:[campaign]}]};data=await(await request('/campaign-updates?account='+account+'&campaign='+campaign+'&site='+site+'&day='+day,reader)).json();assert.equal(data.items.length,2);assert.equal(data.items[1].delta.cost,40);assert.equal(data.items[1].delta.roi,0);
  const before={...calls};const rangeData=await(await request('/campaign-updates?account='+account+'&campaign='+campaign+'&site='+site+'&start='+shiftDay(day,-29)+'&end='+day,reader)).json();assert.equal(rangeData.start,shiftDay(day,-29));assert.equal(rangeData.items.length,2);await request('/campaign-updates?account='+account+'&campaign='+campaign);assert.deepEqual(calls,before,'Reading the block must not query providers');
  assert.equal((await request('/campaign-updates?account='+account+'&campaign=99',reader)).status,403);assert.equal((await request('/campaign-updates?account='+other+'&campaign='+campaign,reader)).status,403);assert.equal((await request('/campaign-updates',reader,{account,campaign})).status,403);
  warehouse.putMeta('automation_settings',{ads:false,gam:false});await api.automaticTick();assert.deepEqual(calls,before,'No collection when all automatic sources are disabled');
  warehouse.putMeta('automation_settings',{ads:true,gam:false,history:false});warehouse.putMeta('auto_sync',{last_attempt:'2020-01-01T00:00:00Z',last_regular_at:'2020-01-01T00:00:00Z'});await api.automaticTick();data=await(await request('/campaign-updates?account='+account+'&campaign='+campaign+'&site='+site+'&day='+day)).json();assert.equal(data.items.length,2,'Single-source collection cannot create a paired observation');
 }finally{api.stopAuto();db.close();}
});
test('switching GAM report mode starts a new snapshot baseline instead of presenting recovered revenue as hourly growth',()=>{
 const f=fixture();try{f.warehouse.saveSource('ads',account,day,day,[cost()]);f.warehouse.saveSource('gam',network,day,day,[{...revenue(10),report_mode:'CUSTOM_DIMENSION'}]);f.capture();f.clock=day+'T10:00:00.000Z';f.warehouse.saveSource('ads',account,day,day,[cost()]);f.warehouse.saveSource('gam',network,day,day,[{...revenue(150),report_mode:'CUSTOM_CRITERIA'}]);f.capture('repaired');const rows=f.read().items;assert.equal(rows[0].revenue,10);assert.equal(rows[1].revenue,150);assert.equal(rows[1].delta.status,'basis_changed');assert.equal(rows[1].delta.revenue,null);}finally{f.db.close();}
});
test('update metrics use native conversion/impression weighting and retain gross eCPM after deductions',()=>{
 const f=fixture();try{
 f.config={...deductionDefaults(),enabled:true,tax_base:'revenue',tax_percent:10,networks:{[network]:20}};
 const metrics=(conversions,cost_per_conversion)=>({conversions,cost_per_conversion,interactions:100,conversion_rate:.1,clicks:20,average_cpc:1});
 f.warehouse.saveSource('ads',account,day,day,[{...cost(100),ads_metrics:metrics(2,10)},{...cost(200,'second.com'),ads_metrics:metrics(8,30)}]);
 f.warehouse.saveSource('gam',network,day,day,[{...revenue(150),impressions:100,ecpm:100},{...revenue(250,'second.com'),impressions:900,ecpm:300}]);
 f.capture();let item=f.read({site:''}).items[0];assert.equal(item.cost_per_conversion,26);assert.equal(item.ecpm,280);assert.equal(f.read().items[0].cost_per_conversion,10);assert.equal(f.read().items[0].ecpm,100);assert.equal(item.revenue,288);
 f.clock=day+'T10:00:00.000Z';f.save(500,1000);f.capture('later');item=f.read({site:''}).items[0];assert.equal(item.cost_per_conversion,26);assert.equal(item.ecpm,280,'Future imports cannot rewrite observed metrics');
 }finally{f.db.close();}
});
test('old observations and absent conversion/GAM metric data remain unavailable, without backfilling from current facts',()=>{
 const f=fixture();try{f.save();f.capture();let item=f.read().items[0];assert.equal(item.cost_per_conversion,null);assert.equal(item.ecpm,null);f.db.prepare("UPDATE roi_campaign_updates SET data=json_remove(data,'$.cost_per_conversion','$.ecpm')").run();item=f.read().items[0];assert.equal(item.cost_per_conversion,null);assert.equal(item.ecpm,null);}finally{f.db.close();}
});


test('date ranges read saved observations in chronological order and restart deltas every day, including gaps',()=>{
 const f=fixture();try{
  f.save();f.capture('today');const saved=f.db.prepare('SELECT * FROM roi_campaign_updates WHERE site=?').get(site),previous=shiftDay(day,-2),missing=shiftDay(day,-1);
  const insert=f.db.prepare('INSERT INTO roi_campaign_updates(cycle,account,campaign,site,day,captured_at,basis,data) VALUES (?,?,?,?,?,?,?,?)');
  const initial=JSON.parse(saved.data);
  for(const [cycle,hour,c,r] of [['old-first','09',70,90],['old-second','10',80,105]])insert.run(cycle,account,campaign,site,previous,previous+'T'+hour+':00:00Z',saved.basis,JSON.stringify({...initial,cost:c,revenue:r,profit:r-c,roi:(r-c)/c}));
  let result=f.service.read({account,campaign,site,start:previous,end:day});
  assert.deepEqual(result.items.map(r=>r.day),[previous,previous,day]);assert.equal(result.start,previous);assert.equal(result.end,day);assert.equal(result.day,null);
  assert.equal(result.items[0].delta.status,'first');assert.equal(result.items[1].delta.cost,10);assert.equal(result.items[1].delta.revenue,15);assert.equal(result.items[2].delta.status,'first');assert.equal(result.items[2].delta.cost,null);
  assert.ok(!result.items.some(r=>r.day===missing));assert.equal(f.service.read({account,campaign,site,start:missing,end:missing}).items.length,0);
  assert.equal(f.service.read({account,campaign,site:'',start:previous,end:day}).items.length,1,'Site observations cannot leak into the whole-campaign series');
  for(const patch of [{start:previous},{start:day,end:previous},{start:previous,end:shiftDay(day,1)},{start:shiftDay(day,-93),end:day},{start:'2026-02-30',end:day},{day,start:previous,end:day}])assert.throws(()=>f.service.read({account,campaign,site,...patch}),e=>e.status===400);
 }finally{f.db.close();}
});

test('manual hourly ranking uses weighted deltas, Brasilia midpoint and selected accounts without duplicating sites',()=>{
 const f=fixture();
 try{
  f.save();f.capture();
  f.clock=day+'T10:15:00.000Z';f.save(110,180);f.capture('two');
  f.clock=day+'T11:15:00.000Z';f.save(140,210);f.capture('three');
  const filter={end:day,days:7,from:6,to:8};
  const result=f.service.hourly(filter,[account]);
  assert.equal(result.rows.length,1);
  const [r]=result.rows;
  assert.deepEqual([r.cost,r.revenue,r.profit,r.roi,r.intervals,r.days],[40,60,20,.5,2,1]);
  assert.equal(f.service.hourly({...filter,from:7},[account]).rows[0].cost,30);
  assert.equal(f.service.hourly(filter,[other]).rows.length,0);
  assert.throws(()=>f.service.hourly({...filter,from:8},[account]));
 }finally{f.db.close();}
});
