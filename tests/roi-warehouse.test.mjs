import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createROIWarehouse} from '../apps/roi/warehouse.mjs';
import {createROIScheduler} from '../apps/roi/scheduler.mjs';
import {dailyReport,siteDailyReport} from '../apps/roi/public/campaign-report.js';
const day='2026-10-24',account='1234567890',network='1234',scope={start:day,end:day,accounts:[account],networks:[network]};
const cost=(value=10)=>({date:day,account,campaign:'1',name:'Campaign',site:'exemplo.com.br',utm:'u',currency:'BRL',timezone:'America/Sao_Paulo',cost:value});
const revenue=(value=15)=>({date:day,network,site:'exemplo.com.br',utm:'u',currency:'BRL',timezone:'America/Sao_Paulo',revenue:value,impressions:100});

test('missing unrelated accounts preserve ID-attributed ROI while shared UTMs and missing GAM stay pending',()=>{
 const db=new DatabaseSync(':memory:');try{
  const store=createROIWarehouse(db),other='9876543210',range={...scope,accounts:[account,other]};
  store.saveSource('ads',account,day,day,[{...cost(),utm:'1'}]);
  store.saveSource('gam',network,day,day,[{...revenue(),utm:'1'}]);
  let report=store.read(range);
  assert.equal(report.partial,true);assert.equal(report.rows[0].profit,5);assert.equal(report.totals.profit,5);
  assert.deepEqual(report.rows[0].missing_coverage_days,[]);
  store.saveSource('gam',network,day,day,[revenue()]);
  store.saveSource('ads',account,day,day,[cost()]);
  assert.equal(store.read(range).rows[0].profit,null);
  const rules=[{network,site:'exemplo.com.br',utm:'u',account,campaign:'1'}];
  assert.equal(store.read(range,rules).rows[0].profit,5);
  report=store.read({...range,networks:[network,'5678']},rules);
  assert.equal(report.rows[0].profit,null);assert.deepEqual(report.rows[0].missing_revenue_days,[day]);
 }finally{db.close();}
});

test('a missing day leaves the period pending without hiding fully collected daily ROI',()=>{
 const db=new DatabaseSync(':memory:');try{
  const store=createROIWarehouse(db),next='2026-10-25';
  store.saveSource('ads',account,day,day,[cost()]);store.saveSource('gam',network,day,day,[revenue()]);
  const report=store.read({...scope,end:next}),daily=dailyReport(report.rows,report.rates,day,next);
  assert.equal(report.rows[0].profit,null);assert.equal(report.rows[0].coverage_only_pending,true);
  assert.equal(daily[0].profit,5);assert.equal(daily[0].roi,.5);
  assert.equal(daily[1].cost,null);assert.equal(daily[1].revenue,null);assert.equal(daily[1].profit,null);
  const unsafe=structuredClone(report.rows);unsafe[0].ambiguous=true;unsafe[0].coverage_only_pending=false;
  assert.equal(dailyReport(unsafe,report.rates,day,next)[0].profit,null);
 }finally{db.close();}
});
test('daily storage is idempotent, replaces successful zero-activity days and validates batches atomically',()=>{
 const db=new DatabaseSync(':memory:');try{const store=createROIWarehouse(db);for(let i=0;i<2;i++){store.saveSource('ads',account,day,day,[cost()]);store.saveSource('gam',network,day,day,[revenue()]);}
 assert.equal(store.read(scope).totals.profit,5);assert.equal(db.prepare('SELECT count(*) AS n FROM roi_daily_facts').get().n,2);
 assert.throws(()=>store.saveSource('ads',account,day,day,[{...cost(),account:'999'}]));assert.equal(store.read(scope).rows[0].cost,10);
 store.saveSource('ads',account,day,day,[]);assert.equal(store.read(scope).cost_records,0);assert.equal(store.read(scope).data_coverage.complete,true);
 }finally{db.close();}
});
test('failed source refresh preserves last valid facts and marks freshness without fabricating zeroes',()=>{
 const db=new DatabaseSync(':memory:');try{const store=createROIWarehouse(db);store.saveSource('ads',account,day,day,[cost()]);store.saveSource('gam',network,day,day,[revenue()]);store.failSource('ads',account,day,day,'API temporarily unavailable');
 const r=store.read(scope);assert.equal(r.rows[0].cost,10);assert.equal(r.rows[0].profit,5);assert.equal(r.partial,false);assert.equal(r.data_coverage.stale_days,1);assert.ok(r.warnings[0].includes('preservados'));
 assert.deepEqual(store.missingRanges(scope,{retryFailed:true,cooldown:0}),[{kind:'ads',source:account,start:day,end:day}]);
 const missing=store.read({...scope,end:'2026-10-25'});assert.equal(missing.partial,true);assert.equal(missing.data_coverage.missing_days,2);assert.equal(missing.rows[0].profit,null);
 const daily=dailyReport(missing.rows,missing.rates,day,'2026-10-25');assert.equal(daily[0].cost,10);assert.equal(daily[1].cost,null);assert.equal(daily[1].revenue,null);
 store.failSource('gam',network,'2026-10-25','2026-10-25','error');const plan=store.missingRanges({...scope,end:'2026-10-25'});assert.equal(plan.length,1);assert.equal(plan[0].kind,'ads');
 }finally{db.close();}
});
test('local queries isolate source and period and join multiple networks without duplicating ad cost',()=>{
 const db=new DatabaseSync(':memory:');try{const store=createROIWarehouse(db);store.saveSource('ads',account,day,day,[cost()]);store.saveSource('gam',network,day,day,[revenue()]);store.saveSource('gam','5678',day,day,[{...revenue(2),network:'5678',currency:'USD'}]);store.saveRates({[day]:{rate:5,quote_date:day}});
 assert.equal(store.read(scope).totals.revenue,15);const both=store.read({...scope,networks:[network,'5678']});assert.equal(both.totals.cost,10);assert.equal(both.totals.revenue,25);assert.equal(both.totals.profit,15);
 }finally{db.close();}
});
test('daily site performance combines confirmed campaigns and keeps the site totals',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const store=createROIWarehouse(db),next='2026-10-25',range={...scope,end:next};
  store.saveSource('ads',account,day,next,[
   cost(10),{...cost(30),campaign:'2',utm:'v'},{...cost(20),date:next},
   {...cost(90),campaign:'3',utm:'pending'},{...cost(80),campaign:'4',site:'outro.com.br'}
  ]);
  store.saveSource('gam',network,day,next,[
   revenue(25),{...revenue(20),utm:'v'},{...revenue(35),date:next},{...revenue(100),site:'outro.com.br'}
  ]);
  const result=store.read(range),site=result.sites.find(row=>row.site==='exemplo.com.br');
  const days=siteDailyReport(result,site.site,day,next);
  assert.deepEqual(days.map(({date,cost,revenue,profit,roi})=>({date,cost,revenue,profit,roi})),[
   {date:day,cost:40,revenue:45,profit:5,roi:0.125},
   {date:next,cost:20,revenue:35,profit:15,roi:0.75}
  ]);
  for(const metric of ['cost','revenue','profit'])assert.equal(days.reduce((total,row)=>total+row[metric],0),site[metric]);
  assert.deepEqual(siteDailyReport(result,'ausente.com.br',day,next),[]);
 }finally{db.close();}
});
test('ROI uses the last stored PTAX provisionally until the daily quote arrives',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const store=createROIWarehouse(db),friday='2026-11-13',sunday='2026-11-15',monday='2026-11-16';
  const prior={rate:5.6518,quote_date:friday,previous_day:true,source:'BCB/PTAX venda (informada manualmente)'};
  store.saveMissingRate(sunday,prior);
  store.saveSource('ads',account,monday,monday,[{...cost(),date:monday}]);
  store.saveSource('gam',network,monday,monday,[{...revenue(2),date:monday,currency:'USD'}]);
  const range={...scope,start:monday,end:monday},provisional=store.read(range);
  assert.deepEqual(provisional.rates[monday],{...prior,cached:true});
  assert.deepEqual(provisional.cached_fx_days,[monday]);
  assert.deepEqual(provisional.missing_fx_days,[]);
  assert.equal(provisional.totals.revenue,2*prior.rate);
  assert.ok(provisional.warnings.some(warning=>warning.includes('Conversão provisória')));
  assert.equal(store.readRates(friday,friday)[friday],undefined);
  assert.deepEqual(store.readRates('2026-12-30','2026-12-30')['2026-12-30'],{...prior,cached:true});

  const published={rate:5.7,quote_date:monday,previous_day:false};
  store.saveRates({[monday]:published});
  store.saveRates({[monday]:prior});
  const updated=store.read(range);
  assert.deepEqual(updated.rates[monday],published);
  assert.deepEqual(updated.cached_fx_days,[]);
  assert.equal(updated.totals.revenue,11.4);
 }finally{db.close();}
});
test('automatic collection runs hourly, revisits seven days once daily, and prevents overlapping work',async()=>{
 let time=Date.parse('2026-10-26T12:00:00Z'),state={},count=0,release;
 const scheduler=createROIScheduler({enabled:true,clock:()=>time,day:()=>new Date(time).toISOString().slice(0,10),read:()=>state,write:s=>state=s,isBusy:()=>false,run:async range=>{count++;assert.deepEqual(range,count===1?{start:'2026-10-20',end:'2026-10-26',deep:true}:{start:'2026-10-26',end:'2026-10-26',deep:false});if(count===1)await new Promise(r=>release=r);return {complete:true};}});
 const first=scheduler.tick();await Promise.resolve();await scheduler.tick();assert.equal(count,1);release();await first;time+=59*60000;await scheduler.tick();assert.equal(count,1);time+=60000;await scheduler.tick();assert.equal(count,2);assert.equal(scheduler.status().interval_minutes,60);scheduler.stop();
});
test('failed automatic collection waits for the next hour and keeps the previous successful timestamp',async()=>{
 let time=Date.parse('2026-10-26T12:00:00Z'),state={last_success:'2026-10-25T12:00:00Z'},count=0;
 const scheduler=createROIScheduler({enabled:true,clock:()=>time,day:()=>day,read:()=>state,write:s=>state=s,isBusy:()=>false,run:async()=>{count++;throw Error('offline');}});await scheduler.tick();assert.equal(state.last_ok,false);assert.equal(state.last_success,'2026-10-25T12:00:00Z');time+=4*60000;await scheduler.tick();assert.equal(count,1);time+=56*60000;await scheduler.tick();assert.equal(count,2);scheduler.stop();
});
test('a failed seven-day collection is only attempted once per day',async()=>{
 let time=Date.parse('2026-10-26T12:00:00Z'),state={};
 const calls=[];
 const scheduler=createROIScheduler({enabled:true,clock:()=>time,day:()=> '2026-10-26',read:()=>state,write:s=>state=s,isBusy:()=>false,run:async range=>{calls.push(range);return {complete:false};}});
 await scheduler.tick();
 time+=5*60000;await scheduler.tick();
 assert.deepEqual(calls,[{start:'2026-10-20',end:'2026-10-26',deep:true}]);
 assert.equal(scheduler.status().next_at,'2026-10-26T13:00:00.000Z');
 time+=55*60000;await scheduler.tick();
 assert.deepEqual(calls.at(-1),{start:'2026-10-26',end:'2026-10-26',deep:false});
 scheduler.stop();
});
