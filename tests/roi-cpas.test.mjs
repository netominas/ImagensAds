import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {AdsError} from '../apps/google-ads/client.mjs';
import {createCampaignChanges} from '../apps/roi/campaign-changes.mjs';
import {cpaAmount,createCPAs} from '../apps/roi/cpas.mjs';
import {campaignDetailCpa,cpaIndicator} from '../apps/roi/public/campaign-bidding.js';
const account='1234567890',campaign='42',mcc='9876543210';
function fixture({type='TARGET_CPA',shared=false,owner=account,channel}={}){
 const db=new DatabaseSync(':memory:'),notes=createCampaignChanges(db),calls=[];
 let micros='450000',sendError,invalidResponse=false,delay,members=[{id:campaign,name:'Campanha',status:'ENABLED'},...(shared?[{id:'43',name:'Outra',status:'PAUSED'}]:[])];
 let resource=`customers/${owner}/${shared?'biddingStrategies/7':'campaigns/'+campaign}`;
 const scheme=()=>({[type==='TARGET_CPA'?'targetCpa':'maximizeConversions']:{targetCpaMicros:micros}});
 const google={search:async(cid,q,login)=>{
  assert.equal(cid,account);assert.equal(login,mcc);
  if(q.includes('FROM bidding_strategy'))return [{biddingStrategy:{resourceName:resource,type,...scheme()}}];
  if(q.includes('campaign.bidding_strategy ='))return members.map(campaign=>({campaign}));
  return [{customer:{currencyCode:'BRL'},campaign:{id:campaign,name:'Campanha',status:'ENABLED',resourceName:`customers/${account}/campaigns/${campaign}`,advertisingChannelType:channel,biddingStrategyType:type,...(shared?{biddingStrategy:resource}:scheme())}}];
 },mutate:async(cid,operations,options)=>{
  calls.push({operations,options});assert.equal(cid,account);assert.equal(options.mcc,mcc);
  if(!options.validateOnly){if(delay)await delay;if(sendError)throw sendError;const update=operations[0][shared?'biddingStrategyOperation':'campaignOperation'].update;type=update.targetCpa?'TARGET_CPA':'MAXIMIZE_CONVERSIONS';micros=(update.targetCpa??update.maximizeConversions).targetCpaMicros;return invalidResponse?{}:{mutateOperationResponses:[{[shared?'biddingStrategyResult':'campaignResult']:{resourceName:resource}}]};}return {};
 }};
 const options={accountFor:async id=>{if(id!==account)throw new AdsError('Conta inválida.',{status:403});return {id:account,mcc,currency:'BRL'};}},service=createCPAs(db,google,options);
 return {db,notes,calls,service,google,options,get micros(){return micros;},set micros(v){micros=v;},set sendError(v){sendError=v;},set invalidResponse(v){invalidResponse=v;},set delay(v){delay=v;},set members(v){members=v;},preview:()=>service.preview({account,campaign,expected:micros,mode:'amount',value:'0,55'})};
}
test('CPA values preserve precision and reject invalid, unchanged, zero and excessive targets',()=>{
 assert.equal(cpaAmount('450000','amount','0,550001'),'550001');
 for(const v of ['0','-1','0,1234567','1e2','1000001','0.45',null])assert.throws(()=>cpaAmount('450000','amount',v));
 assert.throws(()=>cpaAmount('450000','increase_percent','10'));
});
for(const type of ['TARGET_CPA','MAXIMIZE_CONVERSIONS'])for(const shared of [false,true])test(`CPA ${type}, shared=${shared}: validates then updates only target, audits all campaigns exactly once`,async()=>{
 const f=fixture({type,shared});try{
  const q=await f.preview();assert.equal(f.micros,'450000');assert.equal(f.calls[0].options.validateOnly,true);assert.equal(f.notes.list(account,campaign).length,0);
  assert.deepEqual(f.calls[0].operations,[{[shared?'biddingStrategyOperation':'campaignOperation']:{update:{resourceName:`customers/${account}/${shared?'biddingStrategies/7':'campaigns/42'}`,[type==='TARGET_CPA'?'targetCpa':'maximizeConversions']:{targetCpaMicros:'550000'}},updateMask:(type==='TARGET_CPA'?'target_cpa':'maximize_conversions')+'.target_cpa_micros'}}]);
  if(shared)await assert.rejects(f.service.apply({id:q.id}),e=>e.status===400);
  assert.equal((await f.service.apply({id:q.id,confirmShared:true})).status,'DONE');
  assert.equal((await f.service.apply({id:q.id,confirmShared:true})).status,'DONE');assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,1);
  for(const id of shared?['42','43']:['42']){const note=f.notes.list(account,id)[0];assert.equal(note.type,'cpa_increase');assert.equal(note.source,'google_ads');assert.match(note.description,/0,45.*0,55/);assert.doesNotMatch(note.description,/diário|total/);assert.throws(()=>f.notes.save({...note,date:note.date}),e=>e.status===403);}
  assert.equal(f.service.listing([account])[0].bidding.target_cpa,.55);assert.deepEqual(f.service.listing(['1111111111']),[]);
 }finally{f.db.close();}
});
test('CPA decreases use existing decrease history type',async()=>{
 const f=fixture();try{f.micros='650000';const q=await f.preview();await f.service.apply({id:q.id});assert.equal(f.notes.list(account,campaign)[0].type,'cpa_decrease');}finally{f.db.close();}
});
test('CPA rejects changed values, expired previews and changed shared membership before sending',async()=>{
 for(const mode of ['value','expiry','members']){
  const f=fixture({shared:mode==='members'});try{const q=await f.preview();if(mode==='value')f.micros='500000';if(mode==='expiry')f.db.prepare("UPDATE roi_cpa_operations SET created='2000-01-01'").run();if(mode==='members')f.members=[{id:campaign,name:'Campanha',status:'ENABLED'}];await assert.rejects(f.service.apply({id:q.id,confirmShared:true}),e=>e.status===409);assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,0);assert.equal(f.notes.list(account,campaign).length,0);}finally{f.db.close();}
 }
});
test('CPA protects scope and cross-account strategies; no-target campaigns cannot be edited',async()=>{
 for(const setup of [{owner:mcc,shared:true},{type:'MANUAL_CPC'},{}]){
  const f=fixture(setup);try{if(!Object.keys(setup).length)f.micros='0';await assert.rejects(f.service.read(account,campaign));assert.equal(f.calls.length,0);}finally{f.db.close();}
 }
 const f=fixture();try{await assert.rejects(f.service.read('1111111111',campaign),e=>e.status===403);await assert.rejects(f.service.read(account,'42 OR 1=1'));}finally{f.db.close();}
});
test('CPA rejects stale preview and Google validation failures without mutation or history',async()=>{
 const f=fixture();try{await assert.rejects(f.service.preview({account,campaign,expected:'400000',mode:'amount',value:'0,55'}),e=>e.status===409);assert.equal(f.calls.length,0);f.google.mutate=async()=>{throw new AdsError('Invalid target',{definite:true});};await assert.rejects(f.preview(),e=>e.status===422);assert.equal(f.notes.list(account,campaign).length,0);}finally{f.db.close();}
});
test('CPA uncertain results block retries and definite failures stay out of history',async()=>{
 for(const mode of ['network','response','definite']){
  const f=fixture();try{const q=await f.preview();if(mode==='response')f.invalidResponse=true;else f.sendError=mode==='network'?Error('Timeout'):new AdsError('Denied',{definite:true});await assert.rejects(f.service.apply({id:q.id}));assert.equal((await f.service.status(q.id)).status,mode==='definite'?'FAILED':'UNKNOWN');assert.equal(f.notes.list(account,campaign).length,0);if(mode!=='definite'){assert.equal((await f.service.read(account,campaign)).blocked,'UNKNOWN');await assert.rejects(f.preview(),e=>e.status===409);}await assert.rejects(f.service.apply({id:q.id}));assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,1);}finally{f.db.close();}
 }
});
test('CPA concurrent confirmation sends once and restart preserves uncertain locks',async()=>{
 const f=fixture();try{const q=await f.preview();let release;f.delay=new Promise(r=>{release=r;});const first=f.service.apply({id:q.id});await new Promise(r=>setImmediate(r));await assert.rejects(f.service.apply({id:q.id}),e=>e.status===409);release();await first;assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,1);f.db.prepare("UPDATE roi_cpa_operations SET status='SENDING' WHERE id=?").run(q.id);const reopened=createCPAs(f.db,f.google,f.options);assert.equal((await reopened.status(q.id)).status,'UNKNOWN');assert.equal((await reopened.read(account,campaign)).blocked,'UNKNOWN');}finally{f.db.close();}
});
test('CPA action uses accessible buttons for editable scopes and plain text for readers',()=>{
 const b={type:'TARGET_CPA',target_cpa:.45,currency:'BRL',checked_at:'2026-12-10T12:00:00Z'};
 for(const valueOnly of [false,true]){assert.match(cpaIndicator(b,{account,campaign,valueOnly}),/<button.*data-cpa-account="1234567890".*data-cpa-campaign="42"/);assert.match(cpaIndicator(b,{account,campaign,valueOnly,readOnly:true}),/^<span/);}
});
import {createROIAPI} from '../apps/roi/api.mjs';
test('CPA API enforces admin and origin, exposes cached values by reader scope and updates history through confirmation',async()=>{
 const f=fixture();const api=createROIAPI({db:f.db},{google:f.google,admanager:{},autoSync:false});
 f.db.prepare('INSERT OR REPLACE INTO roi_metadata VALUES (?,?,?)').run('catalog',JSON.stringify({accounts:[{id:account,mcc,currency:'BRL'}],networks:[]}),new Date().toISOString());
 const origin='https://roi.test',admin={role:'admin'},reader={role:'reader',grants:[{account,campaigns:['42']}]};
 const request=(path,body,user=admin,host=origin)=>api(new Request(origin+'/apps/roi/api'+path,{method:body?'POST':'GET',headers:{Origin:host,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),user);
 try{
  assert.equal((await request('/cpa?account='+account+'&campaign=42',null,reader)).status,403);
  assert.equal((await request('/cpa-preview',{account,campaign},admin,'https://evil.test')).status,403);
  assert.equal((await request('/cpa?account='+account+'&campaign=42')).status,200);
  const quoteResponse=await request('/cpa-preview',{account,campaign,expected:'450000',mode:'amount',value:'0,55'});assert.equal(quoteResponse.status,200);const quote=await quoteResponse.json();
  assert.equal(f.micros,'450000');assert.equal((await request('/cpa-apply',{id:quote.id},reader)).status,403);
  assert.equal((await request('/cpa-apply',{id:quote.id})).status,200);assert.equal(f.micros,'550000');
  const history=await(await request('/campaign-changes?account='+account+'&campaign=42')).json();assert.equal(history.items[0].type,'cpa_increase');
  const cache=await(await request('/campaign-cpas?accounts='+account,null,reader)).json();assert.equal(cache.items[0].bidding.target_cpa,.55);
  const hidden=await(await request('/campaign-cpas?accounts='+account,null,{role:'reader',grants:[{account,campaigns:['43']}]})).json();assert.equal(hidden.items.length,0);
 }finally{api.stopAuto();f.db.close();}
});

for(const channel of ['DISPLAY','DEMAND_GEN','PERFORMANCE_MAX','SEARCH'])test('first CPA activation for '+channel,async()=>{
 const f=fixture({channel,type:'MAXIMIZE_CONVERSIONS'});
 try{
  f.micros=null;
  const bidding={type:'MAXIMIZE_CONVERSIONS',portfolio:false,target_cpa:null};
  assert.match(campaignDetailCpa(bidding,channel,{account,campaign}),/Definir CPA desejado/);
  assert.equal(campaignDetailCpa(bidding,channel,{account,campaign,readOnly:true}),'');
  const q=await f.preview();
  assert.equal(q.micros,null);
  const changesStrategy=['DISPLAY','DEMAND_GEN'].includes(channel);
  assert.equal(q.nextType,changesStrategy?'TARGET_CPA':'MAXIMIZE_CONVERSIONS');
  assert.equal(f.calls[0].operations[0].campaignOperation.updateMask,(changesStrategy?'target_cpa':'maximize_conversions')+'.target_cpa_micros');
  assert.equal(f.calls[0].options.validateOnly,true);
  assert.equal(f.notes.list(account,campaign).length,0);
  await f.service.apply({id:q.id});await f.service.apply({id:q.id});
  assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,1);
  const [note]=f.notes.list(account,campaign);
  assert.equal(note.type,'cpa_activation');assert.match(note.description,/ativado.*0,55/);
  assert.equal(f.service.listing([account])[0].bidding.type,q.nextType);
 }finally{f.db.close();}
});
test('new target set outside the panel invalidates a pending activation',async()=>{
 const f=fixture({channel:'DISPLAY',type:'MAXIMIZE_CONVERSIONS'});
 try{
  f.micros=null;const q=await f.preview();f.micros='240000';
  await assert.rejects(f.service.apply({id:q.id}),e=>e.status===409);
  assert.equal(f.calls.filter(c=>!c.options.validateOnly).length,0);
 }finally{f.db.close();}
});
