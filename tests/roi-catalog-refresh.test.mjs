import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createROIAPI} from '../apps/roi/api.mjs';
import {createROIWarehouse} from '../apps/roi/warehouse.mjs';
const parent='1234567890',manager='8592607723',account='7641289758',prior='2032037458';
test('catalog refresh finds nested MCCs and new accounts without importing reports, altering settings or repeating nested queries',async()=>{
 const db=new DatabaseSync(':memory:'),warehouse=createROIWarehouse(db),calls=[];let failure=false;
 const google={accessible:async()=>({resourceNames:['customers/'+parent]}),search:async(id,q)=>{calls.push({id,q});if(failure)throw Error('secret');if(q.includes('FROM customer_client'))return [{customerClient:{id:parent,manager:true,descriptiveName:'Parent',status:'ENABLED'}},{customerClient:{id:manager,manager:true,descriptiveName:'Emprego e Carreira',status:'ENABLED'}},{customerClient:{id:account,manager:false,descriptiveName:'Carreira.PedeMeia',status:'ENABLED'}}];return [{customer:{id:parent,manager:true,descriptiveName:'Parent',status:'ENABLED'}}];}};
 const api=createROIAPI({db},{google,admanager:{networks:()=>assert.fail('GAM discovery is not needed')},autoSync:false});
 const request=(user={role:'admin'},origin='https://roi.test')=>api(new Request('https://roi.test/apps/roi/api/catalog/refresh',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'}),user);
 try{warehouse.putMeta('catalog',{accounts:[{id:prior,name:'Old account',status:'ENABLED'}],networks:[{id:'9',name:'GAM'}]});db.prepare('INSERT OR REPLACE INTO roi_settings VALUES (1,?)').run(JSON.stringify({accounts:[prior],networks:['9']}));const before=db.prepare('SELECT data FROM roi_settings').get().data;
  assert.equal((await request({role:'reader',grants:[]})).status,403);assert.equal((await request({role:'admin'},'https://evil.test')).status,403);assert.equal(calls.length,0);
  const response=await request();assert.equal(response.status,200);const result=await response.json();assert.ok(result.accounts.some(a=>a.id===account&&a.status==='ENABLED'));assert.ok(result.managers.some(m=>m.id===manager&&m.name==='Emprego e Carreira'));assert.equal(result.accounts.find(a=>a.id===account).mcc,parent);assert.equal(result.accounts.find(a=>a.id===prior).status,'UNAVAILABLE');assert.equal(calls.length,2);assert.equal(calls[1].id,parent);assert.equal(db.prepare('SELECT data FROM roi_settings').get().data,before);assert.equal(db.prepare('SELECT count(*) n FROM roi_daily_facts').get().n,0);assert.equal(result.networks[0].id,'9');
  failure=true;const failed=await(await request()).json();assert.ok(failed.accounts.some(a=>a.id===account));assert.ok(failed.warnings.length);assert.ok(!JSON.stringify(failed).includes('secret'));
 }finally{api.stopAuto();db.close();}
});
