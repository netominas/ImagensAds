import {createCampaignChanges} from '../apps/roi/campaign-changes.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {placementKey,contentFacts,placementReport,adgroupRevenueReport} from '../apps/roi/placement-model.mjs';
import {createPlacements} from '../apps/roi/placements.mjs';
import {createROIWarehouse} from '../apps/roi/warehouse.mjs';
import {createROIAPI} from '../apps/roi/api.mjs';
import {today} from '../apps/roi/fx.mjs';
const account='9537482884',campaign='24148744957',day=today(),key=placementKey('portal.com'),network={id:'9',name:'Private network',currency:'BRL',timezone:'America/Sao_Paulo'};
const scope={account,campaign,start:day,end:day};
const ads=(patch={})=>({account,campaign,date:day,placement:'portal.com',placement_key:key,type:'WEBSITE',currency:'BRL',timezone:'America/Sao_Paulo',cost:10,impressions:100,clicks:10,ads_metrics:{clicks:10,average_cpc:1,interactions:10,conversions:2,conversion_rate:.2,cost_per_conversion:5},...patch});
const gam=(patch={})=>({campaign,date:day,network:'9',site:'destino.com.br',placement:'portal.com',placement_key:key,currency:'BRL',timezone:'America/Sao_Paulo',revenue:20,impressions:1000,clicks:100,ecpm:20,cpc:.2,programmatic_responses:800,eligible_requests:1000,...patch});
const csv=(patch={})=>({'Dimension.DATE':day,'Dimension.DOMAIN':'destino.com.br','Dimension.CUSTOM_CRITERIA':'utm_content='+campaign+'_portal.com','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'20000000','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS':'1000','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_CLICKS':'100','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_AVERAGE_ECPM':'20000000','Column.AD_EXCHANGE_COST_PER_CLICK':'200000','Column.PROGRAMMATIC_RESPONSES_SERVED':'800','Column.TOTAL_PROGRAMMATIC_ELIGIBLE_AD_REQUESTS':'1000',...patch});
test('content extraction splits only the campaign prefix, ignores other keys, preserves raw placement names and groups website subdomains and paths',()=>{
 const f=contentFacts({mode:'CUSTOM_CRITERIA',rows:[csv(),csv({'Dimension.CUSTOM_CRITERIA':'utm_campaign='+campaign}),csv({'Dimension.CUSTOM_CRITERIA':'utm_content='+campaign+'_sub.portal.com/path_with_under'}),csv({'Dimension.CUSTOM_CRITERIA':'utm_content={campaignid}_{placement}'})]},network);
 assert.equal(f.length,2);assert.equal(f[0].revenue,20);assert.equal(f[1].placement,'sub.portal.com/path_with_under');assert.equal(placementKey('sub.portal.com'),key);assert.equal(placementKey('https://www.portal.com/'),key);assert.equal(placementKey('portal.com/a'),key);assert.equal(placementKey('Other'),null);assert.equal(placementKey('javascript:alert(1)'),null);
 const custom=contentFacts({mode:'CUSTOM_DIMENSION',key:'5',rows:[csv({'Dimension.TOP_LEVEL_DIMENSION_KEY[5]_VALUE':campaign+'_portal.com'})]},network);assert.equal(custom[0].placement,'portal.com');
});
test('placement ROI sums sources without multiplying cost, converts daily FX and keeps source metrics weighted',()=>{
 const result=placementReport({...scope,ads:[ads(),ads({account:'1111111111',cost:999})],revenues:[gam(),gam({network:'10',currency:'USD',revenue:2,ecpm:2,cpc:.02}),gam({campaign:'12',revenue:999})],totals:[ads({cost:12})],rates:{[day]:{rate:5}},complete:true});
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].cost,10);assert.equal(result.rows[0].revenue,30);assert.equal(result.rows[0].profit,20);assert.equal(result.rows[0].roi,2);assert.equal(result.rows[0].ecpm,15);assert.equal(result.rows[0].pmr,.8);assert.equal(result.coverage.cost_difference,2);assert.equal(result.rows[0].ads_cpc,1);
});
test('unmatched, Other, missing FX, timezone, stale, incomplete and ambiguous records never invent profitability',()=>{
 const base={...scope,ads:[ads()],revenues:[gam()],totals:[ads()],complete:true};
 for(const patch of [{complete:false},{stale:true},{collision:true},{revenues:[gam({currency:'USD'})]},{revenues:[gam({timezone:'America/New_York'})]},{baseline:{revenue:10}}])assert.equal(placementReport({...base,...patch}).rows[0].profit,null);
 const r=placementReport({...base,ads:[ads({placement:'Other',placement_key:null}),ads({placement:'unmatched.com',placement_key:placementKey('unmatched.com')})]});assert.ok(r.rows.every(r=>r.profit===null));assert.equal(r.rows.find(r=>r.placement==='portal.com').cost,null);assert.equal(r.rows.find(r=>r.placement==='unmatched.com').revenue,null);
});
function fixture(type='DISPLAY',options={}){
 const db=new DatabaseSync(':memory:'),warehouse=createROIWarehouse(db),calls=[],state={fail:false,type};
 const catalog=async()=>({accounts:[{id:account,mcc:'',status:'ENABLED'}],networks:[network]});
 const google={search:async(id,q)=>{calls.push(q);if(q.includes('FROM customer'))return [{customer:{currencyCode:'BRL',timeZone:'America/Sao_Paulo'}}];if(q.includes('FROM ad_group WHERE')){if(state.groupFail)throw Error('private-group-error');return [{campaign:{id:campaign},adGroup:{id:'123',name:'Grupo um'},segments:{date:day},metrics:{costMicros:'10000000'}},{campaign:{id:campaign},adGroup:{id:'456',name:'Grupo dois'},segments:{date:day},metrics:{costMicros:'2000000'}}];}if(q.includes('FROM group_placement_view'))return [{campaign:{id:campaign},adGroup:{id:'123',name:'Grupo um'},segments:{date:day},groupPlacementView:{placement:'portal.com',placementType:'WEBSITE'},metrics:{costMicros:'10000000',clicks:'10',impressions:'100',averageCpc:'1000000',conversions:'2',interactions:'10',conversionsFromInteractionsRate:.2,costPerConversion:'5000000'}}];if(!q.includes('segments.date'))return [{campaign:{id:campaign,name:'Target only',advertisingChannelType:state.type}}];return [{campaign:{id:campaign},segments:{date:day},metrics:{costMicros:'12000000',clicks:'10',impressions:'100'}}];}};
 const admanager={keys:async()=>[{id:'5',name:'utm_content',reportableType:'ON'}],report:async()=>{calls.push('gam');if(state.fail)throw Error('private-secret');return {mode:'CUSTOM_CRITERIA',rows:[csv(),csv({'Dimension.CUSTOM_CRITERIA':'utm_content=12_secret.com','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'999000000'})],report_id:'1'};}};
 const service=createPlacements(db,{google,admanager,catalog,settings:()=>({networks:['9']}),warehouse,loadRates:async()=>({}),baseline:()=>({revenue:20}),...options});
 return {db,warehouse,calls,service,state,google,admanager};
}
async function done(f){for(let i=0;i<30;i++){const status=f.db.prepare('SELECT status FROM roi_placement_jobs ORDER BY created DESC LIMIT 1').get()?.status;if(status&&status!=='running')return;await new Promise(r=>setImmediate(r));}assert.fail('job did not complete');}
test('scheduled placements run once per campaign in the 5 AM Brasilia window',async()=>{
 let time=Date.parse(day+'T07:59:00Z');
 const f=fixture('DISPLAY',{autoSync:true,clock:()=>time});
 try{
  f.db.prepare('INSERT INTO roi_placement_subscriptions VALUES (?,?,?,NULL)').run(account,campaign,new Date(time).toISOString());
  await f.service.tick();assert.equal(f.calls.length,0);
  time+=60000;await f.service.tick();await done(f);
  assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,1);
  time+=1800000;await f.service.tick();
  time+=1800000;await f.service.tick();
  assert.equal(f.db.prepare('SELECT count(*) n FROM roi_placement_jobs').get().n,1);
  await f.service.launch(scope,{force:true});await done(f);
  assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,2);
 }finally{f.service.stop();f.db.close();}
});
test('local cache persists daily data, GET never calls providers, missing data imports once and failures preserve facts',async()=>{
 const f=fixture();try{
  assert.equal((await f.service.read(scope)).rows.length,0);assert.equal(f.calls.length,0);await f.service.launch(scope);await done(f);let r=await f.service.read(scope);assert.equal(r.complete,true);assert.equal(r.rows.length,1);assert.equal(r.rows[0].profit,10);assert.ok(!JSON.stringify(r).includes('secret.com'));
  const n=f.calls.length;await f.service.read(scope);await f.service.launch(scope);assert.equal(f.calls.length,n);assert.equal(f.db.prepare('SELECT count(*) n FROM roi_placement_jobs').get().n,1);
  f.state.fail=true;await f.service.launch(scope,{force:true});await done(f);r=await f.service.read(scope);assert.equal(r.stale,true);assert.equal(r.rows[0].revenue,20);assert.equal(r.rows[0].profit,null);assert.ok(!JSON.stringify(r).includes('private-secret'));
 }finally{f.service.stop();f.db.close();}
});
test('readers get only authorized campaign placements and cannot launch collection; API rejects invalid IDs and origin',async()=>{
 const f=fixture(),api=createROIAPI({db:f.db},{google:f.google,admanager:f.admanager,autoSync:false}),reader={role:'reader',grants:[{account,campaigns:[campaign]}]},url='https://roi.test/apps/roi/api/placements';
 const req=(path='',body=null,origin='https://roi.test')=>new Request(url+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 try{f.warehouse.putMeta('catalog',{accounts:[{id:account}],networks:[network]});f.db.prepare('INSERT OR REPLACE INTO roi_settings VALUES (1,?)').run(JSON.stringify({accounts:[account],networks:['9']}));await f.service.launch(scope);await done(f);
  const r=await api(req('?'+new URLSearchParams(scope)),reader);assert.equal(r.status,200);const result=await r.json();assert.equal(result.rows[0].placement,'portal.com');assert.ok(!JSON.stringify(result).includes('Private network'));assert.ok(!JSON.stringify(result).includes('secret.com'));
  assert.equal((await api(req('?'+new URLSearchParams({...scope,campaign:'12'})),reader)).status,403);assert.equal((await api(req('/refresh',scope),reader)).status,403);assert.equal((await api(new Request('https://roi.test/apps/roi/api/adgroup-revenue/refresh',{method:'POST',headers:{Origin:'https://roi.test','Content-Type':'application/json'},body:JSON.stringify(scope)}),reader)).status,403);assert.equal((await api(req('/ensure',scope,'https://evil.test'))).status,403);assert.equal((await api(req('?'+new URLSearchParams({...scope,account:'bad'})))).status,400);
  const groupsURL='https://roi.test/apps/roi/api/adgroup-revenue?';
  const groups=await api(new Request(groupsURL+new URLSearchParams(scope)),reader);assert.equal(groups.status,200);const grouped=await groups.json();assert.equal(grouped.rows.find(r=>r.id==='123').cost,10);assert.equal(grouped.rows.find(r=>r.id===null).revenue,20);assert.ok(!JSON.stringify(grouped).includes('Private network'));assert.ok(!JSON.stringify(grouped).includes('secret.com'));
  assert.equal((await api(new Request(groupsURL+new URLSearchParams({...scope,campaign:'12'})),reader)).status,403);
  const before=f.calls.length;
  assert.deepEqual(await (await api(req('/ensure',{...scope,campaign:'12'}))).json(),{id:null});
  assert.equal(f.calls.length,before);
 }finally{api.stopAuto();f.service.stop();f.db.close();}
});

test('shared GAM cache is not exposed without Ads ownership and duplicate campaign IDs hide ambiguous reader revenue',async()=>{
 const f=fixture();try{await f.service.launch(scope);await done(f);assert.equal((await f.service.read({...scope,campaign:'12'},{reader:true})).rows.length,0);
 f.warehouse.saveSource('ads','1111111111',day,day,[{account:'1111111111',campaign,date:day,cost:1}]);const r=await f.service.read(scope,{reader:true});assert.ok(r.rows.every(row=>row.revenue===null&&row.profit===null));assert.ok(r.warnings.some(w=>w.includes('mais de uma conta')));
 }finally{f.service.stop();f.db.close();}
});

test('Demand Gen placements collect and reconcile with GAM while unsupported campaign types stay blocked',async()=>{
 const f=fixture('DEMAND_GEN');try{
  f.warehouse.saveSource('ads',account,day,day,[{account,campaign,campaign_type:'DEMAND_GEN',date:day,cost:12}]);
  await f.service.launch(scope);await done(f);const report=await f.service.read(scope);
  assert.equal(report.complete,true);assert.equal(report.rows[0].placement,'portal.com');assert.equal(report.rows[0].cost,10);assert.equal(report.rows[0].revenue,20);assert.equal(report.rows[0].profit,10);
  assert.equal(JSON.parse(f.db.prepare("SELECT data FROM roi_placement_days WHERE kind='ads'").get().data).type,'DEMAND_GEN');
  f.state.type='SEARCH';await f.service.launch(scope,{force:true});await done(f);const failed=await f.service.read(scope);assert.equal(failed.stale,true);assert.equal(failed.rows[0].profit,null);assert.ok(failed.sources.some(s=>s.error?.includes('Display e Geração de Demanda')));
 }finally{f.service.stop();f.db.close();}
 const unsupported=fixture('SEARCH');try{
  unsupported.warehouse.saveSource('ads',account,day,day,[{account,campaign,campaign_type:'SEARCH',date:day,cost:12}]);
  await assert.rejects(()=>unsupported.service.launch(scope),e=>e.status===400);assert.equal(unsupported.calls.length,0);
 }finally{unsupported.service.stop();unsupported.db.close();}
});


test('new ad group UTMs and legacy UTMs merge by placement including cached facts without duplicating cost',()=>{
 const utms=[campaign+'_portal.com',campaign+'_201921906698_sub.portal.com/path_with_under',campaign+'_201921906699_portal.com'];
 const facts=contentFacts({mode:'CUSTOM_CRITERIA',rows:utms.map(utm=>csv({'Dimension.CUSTOM_CRITERIA':'utm_content='+utm}))},network);
 assert.deepEqual(facts.map(f=>f.adgroup),[null,'201921906698','201921906699']);
 assert.equal(facts[1].placement,'sub.portal.com/path_with_under');assert.equal(facts[1].utm,utms[1]);
 const cached=facts.map((f,i)=>({...f,placement:utms[i].slice(campaign.length+1)}));
 const report=placementReport({...scope,ads:[ads()],revenues:cached,totals:[ads()],complete:true});
 assert.equal(report.rows.length,1);assert.equal(report.rows[0].cost,10);assert.equal(report.rows[0].revenue,60);assert.equal(report.rows[0].profit,50);assert.equal(report.rows[0].roi,5);
 assert.equal(cached[1].placement,'201921906698_sub.portal.com/path_with_under');
 const custom=contentFacts({mode:'CUSTOM_DIMENSION',key:'5',rows:[csv({'Dimension.TOP_LEVEL_DIMENSION_KEY[5]_VALUE':campaign+'_201921906698_guiadin.com'})]},network);
 assert.equal(custom[0].placement,'guiadin.com');assert.equal(custom[0].adgroup,'201921906698');
});


test('ad group revenue separates groups and unknown legacy facts with weighted metrics and deductions',()=>{
 const a=gam({utm:campaign+'_123_portal.com',revenue:20}),b=gam({utm:campaign+'_123_sub.portal.com',revenue:10,impressions:500,ecpm:10}),c=gam({utm:campaign+'_456_other.com',revenue:5}),legacy=gam({utm:campaign+'_portal.com',revenue:2});
 const input={...scope,ads:[ads({adgroup:'123',adgroup_name:'Grupo conhecido'})],revenues:[a,b,c,legacy,gam({campaign:'999',revenue:900})],rates:{},baseline:{deductions:{enabled:true,networks:{'9':10},revenue_share_enabled:true,tax_enabled:true,tax_percent:6,tax_base:'revenue'}}};
 const result=adgroupRevenueReport(input);assert.equal(result.rows.length,3);const first=result.rows.find(r=>r.id==='123');assert.equal(first.name,'Grupo conhecido');assert.equal(first.gross_revenue,30);assert.ok(Math.abs(first.revenue-25.38)<1e-9);assert.equal(first.placements.length,1);assert.equal(first.ecpm,50/3);assert.equal(first.pmr,.8);assert.equal(result.rows.find(r=>r.id===null).gross_revenue,2);assert.equal(result.rows.find(r=>r.id==='456').name,'Grupo 456');
 assert.equal(adgroupRevenueReport({...input,collision:true}).rows.length,0);
 assert.equal(adgroupRevenueReport({...input,revenues:[gam({utm:campaign+'_123_portal.com',currency:'USD'})]}).rows[0].revenue,null);
});


test('group ROI uses actual group totals, isolates custom periods and never attributes legacy revenue to a group',()=>{
 const input={...scope,costComplete:true,gamComplete:true,placementComplete:true,groupTotals:[ads({adgroup:'123',cost:15})],ads:[ads({adgroup:'123',cost:10})],revenues:[gam({utm:campaign+'_123_portal.com'}),gam({utm:campaign+'_portal.com',revenue:8})]};
 const report=adgroupRevenueReport(input),group=report.rows.find(r=>r.id==='123'),unknown=report.rows.find(r=>!r.id);assert.equal(group.cost,15);assert.equal(group.revenue,20);assert.equal(group.profit,5);assert.equal(group.roi,1/3);assert.equal(group.placements[0].cost,10);assert.equal(group.placements[0].profit,10);assert.equal(unknown.cost,null);assert.equal(unknown.profit,null);
 for(const patch of [{costComplete:false},{costStale:true},{gamComplete:false},{groupTimezones:['America/New_York']},{baseline:{revenue:10}}])assert.equal(adgroupRevenueReport({...input,...patch}).rows.find(r=>r.id==='123').profit,null);
 assert.equal(adgroupRevenueReport({...input,adgroup:'unknown'}).rows.length,1);assert.equal(adgroupRevenueReport({...input,start:'2000-01-01',end:'2000-01-02'}).rows.length,0);
 assert.equal(adgroupRevenueReport({...input,groupTotals:[],adgroup:'123'}).rows[0].cost,0);assert.equal(adgroupRevenueReport({...input,groupTotals:[],adgroup:'123'}).rows[0].roi,null);
});

test('group channel cost per conversion weights native conversions, isolates groups and leaves missing metrics unavailable',()=>{
 const metric=(conversions,cpa)=>({clicks:10,average_cpc:1,interactions:10,conversion_rate:.5,conversions,cost_per_conversion:cpa});
 const input={...scope,costComplete:true,gamComplete:true,placementComplete:true,groupTotals:[],ads:[ads({adgroup:'123',ads_metrics:metric(2,5)}),ads({adgroup:'123',ads_metrics:metric(.5,20)}),ads({adgroup:'456',ads_metrics:metric(1,99)}),ads({adgroup:'123',placement:'missing.com',ads_metrics:undefined})],revenues:[gam({utm:campaign+'_123_portal.com'}),gam({utm:campaign+'_456_portal.com'})]};
 const result=adgroupRevenueReport(input),first=result.rows.find(r=>r.id==='123');
 assert.equal(first.placements.find(r=>r.placement==='portal.com').cost_per_conversion,8);
 assert.equal(first.placements.find(r=>r.placement==='missing.com').cost_per_conversion,null);
 assert.equal(result.rows.find(r=>r.id==='456').placements[0].cost_per_conversion,99);
 const zero=adgroupRevenueReport({...input,ads:[ads({adgroup:'123',ads_metrics:metric(0,0)})]});assert.equal(zero.rows.find(r=>r.id==='123').placements[0].cost_per_conversion,null);
});

test('manual group collection stores daily total costs, never subscribes automation and preserves failed facts',async()=>{
 const f=fixture('DISPLAY',{baseline:()=>({revenue:100})});try{
 f.admanager.report=async()=>({mode:'CUSTOM_CRITERIA',rows:[csv({'Dimension.CUSTOM_CRITERIA':'utm_content='+campaign+'_123_portal.com'}),csv({'Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'2000000'})]});
 await f.service.launch(scope,{force:true,groupsOnly:true});await done(f);let result=await f.service.read(scope,{groupsOnly:true});assert.equal(result.complete,true);const row=result.rows.find(r=>r.id==='123');assert.equal(row.cost,10);assert.equal(row.profit,10);assert.equal(row.name,'Grupo um');assert.equal(row.placements[0].cost,10);assert.equal(row.placements[0].profit,10);assert.equal(row.placements[0].cost_per_conversion,5);f.db.prepare("UPDATE roi_placement_days SET error='Falha de teste' WHERE kind='adgroup-placement'").run();const staleDetails=await f.service.read(scope,{groupsOnly:true});assert.equal(staleDetails.rows.find(r=>r.id==='123').profit,10);assert.equal(staleDetails.rows.find(r=>r.id==='123').placements[0].profit,null);assert.equal(result.rows.find(r=>r.id===null).cost,null);
 assert.equal(f.db.prepare('SELECT count(*) n FROM roi_placement_subscriptions').get().n,0);assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,1);assert.equal(f.calls.filter(q=>q.includes('FROM ad_group WHERE')).length,1);const before=f.calls.length;await f.service.read(scope,{groupsOnly:true});assert.equal(f.calls.length,before);
 f.state.groupFail=true;await f.service.launch(scope,{force:true,groupsOnly:true});await done(f);result=await f.service.read(scope,{groupsOnly:true});assert.equal(result.complete,false);assert.equal(result.rows.find(r=>r.id==='123').cost,10);assert.equal(result.rows.find(r=>r.id==='123').profit,null);assert.ok(!JSON.stringify(result).includes('private-group-error'));
 }finally{f.service.stop();f.db.close();}
});


test('hourly placements collect today for selected spending campaigns, reuse GAM once per cycle, and obey pause',async()=>{
 let enabled=false,busy=false,slot='cycle-1',time=Date.parse(day+'T15:00:00Z');const options={hourlySync:()=>enabled,hourlyCycle:()=>slot,isBusy:()=>busy,clock:()=>time,settings:()=>({accounts:[account],networks:['9']})};const f=fixture('DISPLAY',options);try{
 f.warehouse.saveSource('ads',account,day,day,[{account,campaign,date:day,campaign_type:'DISPLAY',cost:10},{account,campaign:'12',date:day,campaign_type:'DEMAND_GEN',cost:2},{account,campaign:'44',date:day,campaign_type:'SEARCH',cost:20},{account,campaign:'45',date:day,campaign_type:'DISPLAY',cost:0}]);f.warehouse.saveSource('ads','1111111111',day,day,[{account:'1111111111',campaign:'99',date:day,campaign_type:'DISPLAY',cost:10}]);
 await f.service.tick();assert.equal(f.calls.length,0);enabled=true;busy=true;await f.service.tick();assert.equal(f.calls.length,0);busy=false;await f.service.tick();
 assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,1);time+=31*60000;await f.service.tick();assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,2);assert.equal(f.calls.filter(q=>q==='gam').length,1);
 assert.ok(f.db.prepare('SELECT start,end FROM roi_placement_jobs').all().every(r=>r.start===day&&r.end===day));assert.equal(f.db.prepare('SELECT count(*) n FROM roi_placement_subscriptions').get().n,0);
 const before=f.calls.length;await f.service.tick();assert.equal(f.calls.length,before);enabled=false;slot='cycle-2';time+=3600000;await f.service.tick();assert.equal(f.calls.length,before);enabled=true;await f.service.tick();assert.equal(f.calls.filter(q=>q.includes('FROM group_placement_view')).length,3);
 }finally{f.service.stop();f.db.close();}
});

test('hourly group totals and latest shared placements replace old dedicated data without duplicate placement queries',async()=>{
 let time=Date.parse(day+'T14:00:00Z'),slot='first',groupCost=10,placementCost=10;
 const f=fixture('DISPLAY',{hourlySync:true,hourlyCycle:()=>slot,clock:()=>time,settings:()=>({accounts:[account],networks:['9']}),baseline:()=>({revenue:100})});
 const search=f.google.search;f.google.search=async(id,q)=>{const rows=await search(id,q);if(q.includes('FROM ad_group WHERE'))for(const r of rows)if(r.adGroup.id==='123')r.metrics.costMicros=String(groupCost*1e6);if(q.includes('FROM group_placement_view'))for(const r of rows)r.metrics.costMicros=String(placementCost*1e6);return rows;};
 f.admanager.report=async()=>{f.calls.push('gam');return {mode:'CUSTOM_CRITERIA',rows:[csv({'Dimension.CUSTOM_CRITERIA':'utm_content='+campaign+'_123_portal.com'})]};};
 try{
  await f.service.launch(scope,{force:true,groupsOnly:true});await done(f);
  f.db.prepare("UPDATE roi_placement_days SET error='Old dedicated failure' WHERE kind='adgroup-placement'").run();
  f.warehouse.saveSource('ads',account,day,day,[{account,campaign,date:day,campaign_type:'DISPLAY',cost:20}]);
  time+=3600000;groupCost=20;placementCost=15;const before=f.calls.length;await f.service.tick();
  const queries=f.calls.slice(before);assert.equal(queries.filter(q=>q.includes('FROM ad_group WHERE')).length,1);assert.equal(queries.filter(q=>q.includes('FROM group_placement_view')).length,1);assert.equal(queries.filter(q=>q.includes('FROM customer')).length,1);assert.equal(queries.filter(q=>q!=='gam').length,5);assert.equal(queries.filter(q=>q==='gam').length,1);
  let result=await f.service.read(scope,{groupsOnly:true}),row=result.rows.find(r=>r.id==='123');assert.equal(result.complete,true);assert.equal(row.cost,20);assert.equal(row.profit,0);assert.equal(row.placements[0].cost,15);assert.equal(row.placements[0].profit,5);assert.equal(result.sources[1].error,null);
  const count=f.calls.length;await f.service.read(scope,{groupsOnly:true});await f.service.tick();assert.equal(f.calls.length,count);
  time+=3600000;slot='second';f.state.groupFail=true;placementCost=16;await f.service.tick();result=await f.service.read(scope,{groupsOnly:true});row=result.rows.find(r=>r.id==='123');assert.equal(result.complete,false);assert.equal(row.cost,20);assert.equal(row.profit,null);assert.equal(row.placements[0].cost,16);assert.equal(row.placements[0].profit,4);assert.equal(f.db.prepare('SELECT status FROM roi_placement_jobs ORDER BY created DESC LIMIT 1').get().status,'error');
  const failedCount=f.calls.length;await f.service.tick();assert.equal(f.calls.length,failedCount);
 }finally{f.service.stop();f.db.close();}
});

test('missing group totals can fill from the shared collection without fetching fresh placements or GAM again',async()=>{
 const f=fixture();try{
  await f.service.launch(scope);await done(f);f.db.prepare("DELETE FROM roi_placement_days WHERE kind='adgroup'").run();const before=f.calls.length;
  await f.service.launch(scope);await done(f);const queries=f.calls.slice(before);
  assert.equal(queries.filter(q=>q.includes('FROM ad_group WHERE')).length,1);assert.equal(queries.filter(q=>q.includes('FROM group_placement_view')).length,0);assert.equal(queries.filter(q=>q==='gam').length,0);assert.equal((await f.service.read(scope,{groupsOnly:true})).complete,true);
 }finally{f.service.stop();f.db.close();}
});

test('hourly attempts persist through restarts and failed GAM is not automatically retried within the cycle',async()=>{
 let slot='cycle-1',time=Date.parse(day+'T15:00:00Z');const options={hourlySync:true,hourlyCycle:()=>slot,clock:()=>time,settings:()=>({accounts:[account],networks:['9']})};const f=fixture('DISPLAY',options);let restarted;try{
 f.warehouse.saveSource('ads',account,day,day,[{account,campaign,date:day,campaign_type:'DISPLAY',cost:10}]);f.state.fail=true;await f.service.tick();const before=f.calls.length;await f.service.tick();assert.equal(f.calls.length,before);f.service.stop();
 restarted=createPlacements(f.db,{google:f.google,admanager:f.admanager,catalog:async()=>({accounts:[{id:account}],networks:[network]}),warehouse:f.warehouse,loadRates:async()=>({}),...options});await restarted.tick();assert.equal(f.calls.length,before);slot='cycle-2';time+=3600000;await restarted.tick();assert.ok(f.calls.length>before);assert.equal(f.calls.filter(q=>q==='gam').length,2);
 }finally{restarted?.stop();f.service.stop();f.db.close();}
});

test('automation settings expose hourly placements disabled by default, persist selection and protect admin writes',async()=>{
 const f=fixture(),api=createROIAPI({db:f.db},{google:f.google,admanager:f.admanager,autoSync:false}),admin={role:'admin'},url='https://roi.test/apps/roi/api/automacoes';const request=(body,origin='https://roi.test')=>new Request(url,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});try{
 const initial=await(await api(request(),admin)).json();assert.equal(initial.placements_hourly,false);const legacy={ads:false,gam:false,history:false,placements:false,analysis:false,script:false};f.warehouse.putMeta('automation_settings',legacy);const migrated=await(await api(request(),admin)).json();assert.equal(migrated.placements_hourly,false);
 const input={...legacy,placements_hourly:true};assert.equal((await api(request(input),admin)).status,200);assert.equal((await(await api(request(),admin)).json()).placements_hourly,true);assert.equal(f.calls.length,0);assert.equal((await api(request(input),{role:'reader',grants:[]})).status,403);assert.equal((await api(request(input,'https://evil.test'),admin)).status,403);
 await api(request({...input,placements_hourly:false}),admin);assert.equal((await(await api(request(),admin)).json()).placements_hourly,false);
 }finally{api.stopAuto();f.service.stop();f.db.close();}
});


test('daily principal review refreshes placement history once, includes past-only spend and shares GAM across campaigns',async()=>{
 let slot='first',time=Date.parse(day+'T15:00:00Z'),enabled=true;
 const start=new Date(Date.parse(day+'T12:00:00Z')-6*86400000).toISOString().slice(0,10),yesterday=new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10),other='12345678901';
 const options={hourlySync:()=>enabled,hourlyCycle:()=>slot,historicalRange:()=>({start,end:day}),clock:()=>time,settings:()=>({accounts:[account],networks:['9']})};
 const f=fixture('DISPLAY',options);let restarted;
 try{
  // A fresh cache must still be revised along with the principal history batch.
  await f.service.launch({...scope,start},{force:true});await done(f);const initial=f.calls.length;
  f.warehouse.saveSource('ads',account,yesterday,day,[{account,campaign,date:day,campaign_type:'DISPLAY',cost:10},{account,campaign:other,date:yesterday,campaign_type:'DISPLAY',cost:5}]);
  enabled=false;await f.service.tick();assert.equal(f.calls.length,initial);enabled=true;
  await f.service.tick();await f.service.tick();const queries=f.calls.slice(initial);
  assert.equal(queries.filter(q=>q.includes('FROM group_placement_view')).length,2);
  assert.ok(queries.filter(q=>q.includes('FROM group_placement_view')).every(q=>q.includes(start)&&q.includes(day)));
  assert.equal(queries.filter(q=>q==='gam').length,1);
  const count=f.calls.length;await f.service.tick();assert.equal(f.calls.length,count);
  f.service.stop();restarted=createPlacements(f.db,{google:f.google,admanager:f.admanager,catalog:async()=>({accounts:[{id:account}],networks:[network]}),warehouse:f.warehouse,loadRates:async()=>({}),...options});
  await restarted.tick();assert.equal(f.calls.length,count);
  time+=3600000;slot='second';await restarted.tick();await restarted.tick();
  const hourly=f.calls.slice(count).filter(q=>q.includes('FROM group_placement_view'));
  assert.equal(hourly.length,1);assert.ok(hourly[0].includes("BETWEEN '"+day+"' AND '"+day+"'"));
 }finally{restarted?.stop();f.service.stop();f.db.close();}
});

test('placement coverage exposes all excluded costs against principal total without inventing ROI for unmatched rows',()=>{
 const r=placementReport({...scope,ads:[ads(),ads({placement:'missing.com',cost:3})],revenues:[gam()],totals:[ads({cost:15})],baseline:{cost:20,revenue:25},complete:true});
 assert.equal(r.totals.profit,10);assert.equal(r.coverage.campaign_cost,20);assert.equal(r.coverage.placement_campaign_cost,15);assert.equal(r.coverage.roi_cost,10);
 assert.equal(r.coverage.outside_roi_cost,10);assert.equal(r.coverage.unmatched_detail_cost,3);assert.equal(r.coverage.cost_difference,7);
 assert.equal(r.rows.find(r=>r.placement==='missing.com').profit,null);
 const missing=placementReport({...scope,baseline:{cost:20},complete:false});assert.equal(missing.coverage.outside_roi_cost,20);assert.equal(missing.totals.roi,null);
});

test('Display exclusions confirm an exact Ads host, preserve siblings and reconcile an uncertain write only once',async()=>{
 const f=fixture(),changes=createCampaignChanges(f.db),host='sft3.example.com';
 const dayData={type:'DISPLAY',placements:[
  ads({placement:host}),ads({placement:'www.example.com'}),ads({placement:'example.com/section'}),
  ads({placement:'app.example.com',type:'MOBILE_APPLICATION'})
 ],totals:[]};
 f.db.prepare('INSERT INTO roi_placement_days VALUES (?,?,?,?,?,NULL,?)').run('ads',account+':'+campaign,day,JSON.stringify(dayData),day,day);
 const input={...scope,host},apply=()=>f.service.exclude(input);
 try{
  const report=await f.service.read(scope);
  assert.deepEqual(report.rows.find(r=>r.key==='web:example.com').exclusion_targets.map(t=>t.host),[host,'www.example.com']);
  for(const invalid of ['example.com','app.example.com','unobserved.example.com'])await assert.rejects(f.service.exclude({...scope,host:invalid}),/endereço exato/);
  let excluded=false,writes=0;
  f.google.search=async(id,q)=>q.includes('FROM campaign_criterion')?(excluded?[{campaignCriterion:{placement:{url:host}}}]:[]):[{campaign:{advertisingChannelType:f.state.type}}];
  f.google.mutate=async(id,ops,options)=>{
   assert.deepEqual(ops,[{campaignCriterionOperation:{create:{campaign:'customers/'+account+'/campaigns/'+campaign,negative:true,placement:{url:host}}}}]);
   if(options.validateOnly)return {};
   writes++;excluded=true;throw Error('connection lost');
  };
  f.state.type='DEMAND_GEN';await assert.rejects(apply(),/Display/);
  f.state.type='DISPLAY';await assert.rejects(apply(),/sem confirmação/);
  assert.equal(changes.list(account,campaign).length,0);
  assert.deepEqual(await apply(),{alreadyExcluded:false});
  assert.deepEqual(await apply(),{alreadyExcluded:true});assert.equal(writes,1);
  const entries=changes.list(account,campaign);assert.equal(entries.length,1);assert.equal(entries[0].source,'google_ads');assert.ok(entries[0].description.includes(host));
  assert.throws(()=>changes.remove({account,campaign,id:entries[0].id}),/auditoria/);
  f.google.mutate=async(id,[operation],{validateOnly})=>{
   assert.equal(operation.campaignCriterionOperation.create.placement.url,'www.example.com');
   if(validateOnly)return {};
   return {mutateOperationResponses:[{campaignCriterionResult:{resourceName:'customers/'+account+'/campaignCriteria/'+campaign+'~789'}}]};
  };
  assert.deepEqual(await f.service.exclude({...scope,host:'www.example.com'}),{alreadyExcluded:false});
  assert.equal(changes.list(account,campaign).length,2);
  const after=await f.service.read(scope);
  assert.ok(after.rows.find(r=>r.key==='web:example.com').exclusion_targets.every(t=>t.confirmed));
 }finally{f.service.stop();f.db.close();}
});

test('a group exclusion uses only hosts from that Display group, with independent history and state',async()=>{
 const f=fixture(),history=createCampaignChanges(f.db),host='www.portal.com';
 const payload={type:'DISPLAY',placements:[
  ads({placement:host,adgroup:'123'}),ads({placement:host,adgroup:'456'}),ads({placement:'news.portal.com',adgroup:'456'})
 ],totals:[]};
 f.db.prepare('INSERT INTO roi_placement_days VALUES (?,?,?,?,?,NULL,?)').run('ads',account+':'+campaign,day,JSON.stringify(payload),day,day);
 let writes=0;
 try{
  f.google.search=async(id,q)=>{
   assert.ok(q.includes('campaign.id = '+campaign)&&q.includes('ad_group.id = 123'));
   if(q.includes('FROM ad_group_criterion'))return writes?[{adGroupCriterion:{placement:{url:host}}}]:[];
   return [{campaign:{advertisingChannelType:'DISPLAY'},adGroup:{id:'123',name:'Primeiro'}}];
  };
  f.google.mutate=async(id,ops,{validateOnly})=>{
   assert.deepEqual(ops,[{adGroupCriterionOperation:{create:{adGroup:'customers/'+account+'/adGroups/123',negative:true,placement:{url:host}}}}]);
   if(validateOnly)return {};
   writes++;return {mutateOperationResponses:[{adGroupCriterionResult:{resourceName:'customers/'+account+'/adGroupCriteria/123~888'}}]};
  };
  const body={...scope,adgroup:'123',host};
  await assert.rejects(f.service.excludeGroup({...body,host:'news.portal.com'}),/neste grupo/);
  await assert.rejects(f.service.excludeGroup({...body,adgroup:'unknown'}),/Grupo inválido/);
  assert.deepEqual(await f.service.excludeGroup(body),{alreadyExcluded:false});
  assert.deepEqual(await f.service.excludeGroup(body),{alreadyExcluded:true});
  const groups=(await f.service.read(scope,{groupsOnly:true})).rows;
  const targets=id=>groups.find(g=>g.id===id).placements.flatMap(p=>p.exclusion_targets||[]);
  assert.deepEqual(targets('123'),[{host,confirmed:true}]);
  assert.ok(targets('456').length===2&&targets('456').every(t=>!t.confirmed));
  assert.ok((await f.service.read(scope)).rows.flatMap(p=>p.exclusion_targets||[]).every(t=>!t.confirmed));
  const entries=history.list(account,campaign);
  assert.equal(writes,1);assert.equal(entries.length,1);assert.match(entries[0].description,/Primeiro.*123.*www\.portal\.com/);
 }finally{f.service.stop();f.db.close();}
});

test('current-day placement gap uses only today even for longer ranges',async()=>{
 const yesterday=new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 const f=fixture('DISPLAY',{baseline:({start,end})=>({cost:start===end?14:114})});
 try{
  assert.equal((await f.service.read(scope)).current_day.undetailed_cost,null);
  await f.service.launch(scope);
  await done(f);
  for(const start of [day,yesterday]){
   const report=await f.service.read({...scope,start});
   assert.deepEqual(report.current_day,{date:day,undetailed_cost:4});
  }
  assert.equal((await f.service.read({...scope,start:yesterday,end:yesterday})).current_day,undefined);
 }finally{f.service.stop();f.db.close();}
});
