import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createManualImports} from '../apps/roi/manual-imports.mjs';
import {createROIAPI} from '../apps/roi/api.mjs';
import {createROIWarehouse,shiftDay} from '../apps/roi/warehouse.mjs';
import {today} from '../apps/roi/fx.mjs';
import {createPushReport} from '../apps/roi/push.mjs';
import {createWhatsAppReport} from '../apps/roi/whatsapp.mjs';
const account='3523949327',other='9537482884',network='9',day=today(),campaign='24234641474';
const catalog={accounts:[{id:account,name:'CidadeInternet'},{id:other,name:'Other'}],networks:[{id:network,name:'GAM 9',currency:'BRL',timezone:'America/Sao_Paulo'},{id:'8',name:'Other GAM'}]};
const selection={accounts:[account],networks:[network],start:shiftDay(day,-59),end:day,datasets:['roi','placements']};

test('manual imports preview 60 days in bounded sequential batches and retry only failures, without automatic retry',async()=>{
 const db=new DatabaseSync(':memory:'),calls=[];let failing=true,concurrent=0,max=0;
 const service=createManualImports(db,{catalog:()=>catalog,execute:async task=>{concurrent++;max=Math.max(max,concurrent);calls.push(task.kind+task.start);await Promise.resolve();concurrent--;if(failing&&task.kind==='ads-placements')throw Error('private token');}});
 try{const preview=service.preview(selection);assert.equal(calls.length,0);assert.equal(preview.tasks.length,37);assert.ok(preview.tasks.filter(t=>t.kind!=='fx').every(t=>(Date.parse(t.end)-Date.parse(t.start))/86400000<7));
  const job=service.start(selection,'admin');assert.throws(()=>service.start(selection),/atualização|coleta/);await service.wait();const result=service.get(job.id);assert.equal(result.status,'partial');assert.equal(result.failed,9);assert.equal(max,1);assert.ok(!JSON.stringify(result).includes('private token'));
  const before=calls.length;await Promise.resolve();assert.equal(calls.length,before);failing=false;const retry=service.start(null,'admin',job.id);await service.wait();assert.equal(service.get(retry.id).status,'done');assert.equal(calls.length-before,9);assert.ok(calls.slice(before).every(c=>c.startsWith('ads-placements')));assert.equal(service.get(job.id).status,'partial');
  assert.throws(()=>service.preview({...selection,accounts:['1111111111']}));assert.throws(()=>service.preview({...selection,start:shiftDay(day,-93)}));assert.throws(()=>service.preview({...selection,accounts:[],networks:[]}));assert.throws(()=>service.preview({...selection,datasets:['bad']}));
  assert.ok(service.preview({...selection,accounts:[],datasets:['placements']}).tasks.every(t=>t.kind==='gam-placements'||t.kind==='fx'));
 }finally{service.stop();db.close();}
});

test('cancel stops after the current batch and interrupted imports are never replayed on restart',async()=>{
 const db=new DatabaseSync(':memory:');let release,entered=0;const service=createManualImports(db,{catalog:()=>catalog,execute:()=>{entered++;return new Promise(r=>release=r);}});
 try{const job=service.start(selection);service.cancel(job.id);release();await service.wait();assert.equal(entered,1);assert.equal(service.get(job.id).status,'cancelled');
  db.prepare("INSERT INTO roi_manual_imports VALUES ('interrupted','2026-12-01',NULL,'running','admin',?,?,NULL)").run(JSON.stringify(selection),JSON.stringify([{kind:'ads-roi',source:account,start:day,end:day,status:'running'},{kind:'gam-roi',source:network,start:day,end:day,status:'queued'}]));
  const restarted=createManualImports(db,{catalog:()=>catalog,execute:()=>assert.fail('automatic replay')});assert.equal(restarted.get('interrupted').failed,2);assert.equal(restarted.get('interrupted').status,'partial');restarted.stop();
 }finally{service.stop();db.close();}
});

test('Push and WhatsApp batch imports use explicitly chosen networks even outside the report defaults',async()=>{
 const db=new DatabaseSync(':memory:'),warehouse=createROIWarehouse(db),calls=[];
 const admanager={keys:async id=>{calls.push(id);return [{id:'1',name:'utm_campaign',reportableType:'CUSTOM_DIMENSION'},{id:'2',name:'utm_medium',reportableType:'CUSTOM_DIMENSION'},{id:'3',name:'utm_source',reportableType:'CUSTOM_DIMENSION'}];},report:async(id)=>{calls.push(id);return {mode:'CUSTOM_DIMENSION',rows:[]};}};
 const deps={warehouse,admanager,deductions:{read:()=>({enabled:false})},networks:()=>[catalog.networks[1]]};
 try{await createPushReport(db,deps).importNetwork(catalog.networks[0],day,day);await createWhatsAppReport(db,deps).importNetwork(catalog.networks[0],day,day);assert.ok(calls.every(id=>id===network));for(const kind of ['gam-push','gam-whatsapp']){const source=warehouse.sourceDays(kind,network,day,day);assert.equal(source.length,1);assert.equal(source[0].error,null);assert.ok(source[0].collected_at);}}
 finally{db.close();}
});

test('manual API imports only selected sources, reuses account-wide group/placement data and preserves good facts on failure',async()=>{
 const db=new DatabaseSync(':memory:'),warehouse=createROIWarehouse(db),calls=[],state={fail:false},admin={role:'admin',email:'admin@test'},reader={role:'reader',grants:[{account,campaigns:'all'}]};
 warehouse.putMeta('catalog',catalog);
 const metric={costMicros:'10000000',clicks:'10',impressions:'100'},base={campaign:{id:campaign,name:'Target',advertisingChannelType:'DISPLAY'},segments:{date:day},metrics:metric};
 const google={search:async(id,q)=>{calls.push({id,q});if(q.includes('FROM customer'))return [{customer:{currencyCode:'BRL',timeZone:'America/Sao_Paulo'}}];if(q.includes('FROM group_placement_view')){if(state.fail)throw Error('private API secret');return [{...base,adGroup:{id:'123',name:'Group'},groupPlacementView:{placement:'portal.com',placementType:'WEBSITE'}}];}if(q.includes('FROM ad_group'))return [{...base,adGroup:{id:'123',name:'Group'},metrics:{costMicros:'12000000'}}];return [base];}};
 const admanager={keys:async id=>{calls.push({id,q:'keys'});return [{id:'1',name:'utm_campaign',reportableType:'ON'},{id:'2',name:'utm_content',reportableType:'ON'}];},report:async(id,query)=>{calls.push({id,q:'gam '+query.key});return {mode:'CUSTOM_CRITERIA',rows:[{'Dimension.DATE':day,'Dimension.DOMAIN':'destination.com','Dimension.CUSTOM_CRITERIA':query.key==='1'?'utm_campaign='+campaign:'utm_content='+campaign+'_123_portal.com','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'20000000','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS':'1000'}]};}};
 const api=createROIAPI({db},{autoSync:false,google,admanager,rates:async()=>({}),loadCosts:async(client,a,start,end)=>{calls.push({id:a.id,q:'main costs'});return [{account:a.id,campaign,name:'Target',campaign_type:'DISPLAY',date:day,cost:12,site:'destination.com',utm:campaign,currency:'BRL',timezone:'America/Sao_Paulo'}];}});
 const request=(path,body,user=admin,origin='https://roi.test')=>api(new Request('https://roi.test/apps/roi/api/imports'+path,body?{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),user);
 const finish=async id=>{for(let i=0;i<200;i++){const data=await(await request('/run?id='+id)).json();if(data.status!=='running')return data;await new Promise(r=>setImmediate(r));}assert.fail('import did not finish');};
 try{
  db.prepare('INSERT OR REPLACE INTO roi_settings VALUES(1,?)').run(JSON.stringify({accounts:[other],networks:['8']}));const beforeSettings=db.prepare('SELECT data FROM roi_settings').get().data;
  assert.equal((await request('',null,reader)).status,403);assert.equal((await request('/start',selection,reader)).status,403);assert.equal((await request('/start',selection,admin,'https://evil.test')).status,403);
  assert.equal((await request('')).status,200);assert.equal(calls.length,0);const body={...selection,start:day,end:day};await request('/preview',body);assert.equal(calls.length,0);
  const start=await request('/start',body);assert.equal(start.status,202);const job=await start.json(),result=await finish(job.id);assert.equal(result.status,'done');assert.equal(db.prepare('SELECT data FROM roi_settings').get().data,beforeSettings);assert.ok(calls.every(c=>c.id===account||c.id===network));assert.equal(calls.filter(c=>c.q.includes('FROM group_placement_view')).length,1);assert.equal(calls.filter(c=>c.q.includes('FROM ad_group')).length,1);
  assert.equal(warehouse.sourceDays('ads',account,day,day)[0].error,null);assert.equal(warehouse.sourceDays('gam',network,day,day)[0].error,null);
  const detail=JSON.parse(db.prepare("SELECT data FROM roi_placement_days WHERE kind='ads' AND source=?").get(account+':'+campaign).data);assert.equal(detail.placements[0].adgroup,'123');assert.equal(detail.placements[0].cost,10);
  const total=JSON.parse(db.prepare("SELECT data FROM roi_placement_days WHERE kind='adgroup' AND source=?").get(account+':'+campaign).data);assert.equal(total.facts[0].cost,12);
  state.fail=true;const failed=await(await request('/start',{...body,networks:[],datasets:['placements']})).json();assert.equal((await finish(failed.id)).status,'partial');const saved=db.prepare("SELECT data,error FROM roi_placement_days WHERE kind='ads' AND source=?").get(account+':'+campaign);assert.ok(saved.error);assert.equal(saved.data,JSON.stringify(detail));assert.ok(!JSON.stringify(await(await request('')).json()).includes('private API secret'));
  const count=calls.length;await request('');await request('/run?id='+job.id);assert.equal(calls.length,count);
 }finally{api.stopAuto();db.close();}
});
