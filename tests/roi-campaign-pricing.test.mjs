import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createCampaignChanges,createCampaignPricing} from '../apps/roi/campaign-changes.mjs';
import {createROIAPI} from '../apps/roi/api.mjs';
import {today} from '../apps/roi/fx.mjs';
const account='1234567890',campaign='42',scope={account,campaign};
const rules={content:{minimum:10,currency:'BRL',pmr:70},interstitial:{minimum:2.5,currency:'USD',pmr:null},reward:null};

test('campaign pricing keeps independent blocks, persists revisions and audits creation, changes and clearing atomically',()=>{
 const db=new DatabaseSync(':memory:'),changes=createCampaignChanges(db);let pricing=createCampaignPricing(db,changes);
 try{
  assert.equal(pricing.read(account,campaign).revision,0);
  let result=pricing.save({...scope,rules,revision:0});assert.equal(result.revision,1);assert.deepEqual(result.rules,rules);
  pricing=createCampaignPricing(db,createCampaignChanges(db));assert.deepEqual(pricing.read(account,campaign).rules,rules);
  let log=changes.list(account,campaign);assert.equal(log.length,1);assert.equal(log[0].source,'pricing_rule');assert.equal(log[0].date,today());assert.match(log[0].description,/Content: Não informada →.*10,00.*70%/);assert.match(log[0].description,/Interstitial: Não informada →.*2,50.*sem meta de PMR/);
  assert.equal(pricing.save({...scope,rules,revision:1}).changed,false);assert.equal(changes.list(account,campaign).length,1);
  assert.throws(()=>pricing.save({...scope,rules,revision:0}),e=>e.status===409);
  result=pricing.save({...scope,rules:{...rules,content:{...rules.content,pmr:null},interstitial:null},revision:1});assert.equal(result.revision,2);
  log=changes.list(account,campaign);assert.equal(log.length,2);assert.ok(log.some(r=>r.description.includes(' → Não informada')));
  assert.equal(pricing.read(account,'43').revision,0);assert.equal(pricing.read('9876543210',campaign).revision,0);
  assert.throws(()=>changes.save({...scope,id:log[0].id,date:today(),type:'pricing',description:'Rewrite audit'}),e=>e.status===403);assert.throws(()=>changes.remove({...scope,id:log[0].id}),e=>e.status===403);
  db.exec("CREATE TRIGGER reject_pricing_log BEFORE INSERT ON roi_campaign_changes BEGIN SELECT RAISE(ABORT,'audit failure'); END");
  assert.throws(()=>pricing.save({...scope,rules,revision:2}),/audit failure/);assert.equal(pricing.read(account,campaign).revision,2);assert.equal(changes.list(account,campaign).length,2);
 }finally{db.close();}
});

test('campaign pricing rejects malformed blocks, numbers and scopes without creating state or history',()=>{
 const db=new DatabaseSync(':memory:'),changes=createCampaignChanges(db),pricing=createCampaignPricing(db,changes);
 try{
  for(const patch of [{account:'bad'},{rules:null},{rules:{...rules,other:null}},{rules:{content:null}},{rules:{...rules,content:{minimum:-1,currency:'BRL',pmr:null}}},{rules:{...rules,content:{minimum:NaN,currency:'BRL',pmr:null}}},{rules:{...rules,content:{minimum:1,currency:'XXX',pmr:null}}},{rules:{...rules,content:{minimum:1,currency:'BRL',pmr:101}}},{rules:{...rules,content:{minimum:1,currency:'BRL',pmr:''}}},{revision:-1}])assert.throws(()=>pricing.save({...scope,rules,revision:0,...patch}),e=>e.status===400);
  assert.equal(pricing.read(account,campaign).revision,0);assert.equal(changes.list(account,campaign).length,0);
 }finally{db.close();}
});

test('pricing API protects accounts, reader scope and writes, and uses no Google provider calls',async()=>{
 const db=new DatabaseSync(':memory:'),api=createROIAPI({db},{google:{configured:()=>false},admanager:{}});
 db.prepare('INSERT OR REPLACE INTO roi_metadata VALUES (?,?,?)').run('catalog',JSON.stringify({accounts:[{id:account}],networks:[]}),new Date().toISOString());
 const origin='https://roi.test',url=origin+'/apps/roi/api/campaign-pricing',reader={role:'reader',grants:[{account,campaigns:[campaign]}]};
 const get=(id=campaign)=>new Request(url+'?account='+account+'&campaign='+id);
 const post=(host=origin)=>new Request(url,{method:'POST',headers:{Origin:host,'Content-Type':'application/json'},body:JSON.stringify({...scope,rules,revision:0})});
 try{
  assert.equal((await api(post('https://evil.test'))).status,403);assert.equal((await api(post(),reader)).status,403);
  assert.equal((await api(get(),reader)).status,200);assert.equal((await api(get('43'),reader)).status,403);
  assert.equal((await api(post())).status,200);assert.deepEqual((await(await api(get(),reader)).json()).rules,rules);
  assert.equal((await api(new Request(url+'?account=9876543210&campaign=42'))).status,403);
 }finally{api.stopAuto();db.close();}
});
