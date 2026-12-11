import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createROIAPI} from '../apps/roi/api.mjs';
import {createROIWarehouse} from '../apps/roi/warehouse.mjs';
import {today} from '../apps/roi/fx.mjs';
const account='1234567890',network='23294198727',campaign='24101933499',day=today();
const source={id:network,name:'GAM',currency:'BRL',timezone:'America/Sao_Paulo'};
const key={id:'15808534',name:'utm_campaign',reportableType:'CUSTOM_DIMENSION'};
const fact={date:day,account,campaign,name:'Campanha',site:'example.com',utm:campaign,currency:'BRL',timezone:'America/Sao_Paulo',cost:100};
function setup(){const db=new DatabaseSync(':memory:'),calls=[];const admanager={keys:async()=>[key],report:async(id,options)=>{calls.push({id,options});assert.equal(id,network);assert.equal(options.mode,'CUSTOM_CRITERIA','Do not switch the ROI to a newly activated custom dimension');return {mode:'CUSTOM_CRITERIA',key:key.id,rows:[{'Dimension.DATE':day,'Dimension.DOMAIN':'example.com','Dimension.CUSTOM_CRITERIA':'utm_campaign='+campaign,'Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'150000000','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS':'1000'},{'Dimension.DATE':day,'Dimension.DOMAIN':'example.com','Dimension.CUSTOM_CRITERIA':'utm_source=google','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE':'150000000','Column.AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS':'1000'}]};}};
 const api=createROIAPI({db},{autoSync:true,google:{search:async()=>[],configured:()=>true},admanager,loadCosts:async()=>[fact],rates:async()=>({})}),warehouse=createROIWarehouse(db);warehouse.putMeta('catalog',{accounts:[{id:account,name:'Account',status:'ENABLED',currency:'BRL'}],networks:[source]});warehouse.putMeta('automation_settings',{ads:true,gam:true,history:false,analysis:false,placements:false,placements_hourly:false});
 const origin='https://roi.test',request=(path,body)=>api(new Request(origin+'/apps/roi/api'+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),{role:'admin',email:'test@example.test'});
 return {db,api,warehouse,calls,request};
}
test('scheduled ROI uses historical key-values even when the GAM key is now a custom dimension, without overlapping revenue twice',async()=>{
 const f=setup();try{await f.api.automaticTick();assert.equal(f.calls.length,1);const report=f.warehouse.read({start:day,end:day,accounts:[account],networks:[network]});assert.equal(report.rows[0].revenue,150);assert.equal(report.rows[0].profit,50);assert.equal(report.rows[0].roi,.5);assert.equal(report.rows[0].gam_original.length,1);assert.equal(key.reportableType,'CUSTOM_DIMENSION','The external GAM configuration is preserved');}finally{f.api.stopAuto();f.db.close();}
});
test('network-only manual reimport repairs affected daily facts through key-values and preserves selected sources',async()=>{
 const f=setup();f.db.prepare('INSERT INTO roi_settings VALUES(1,?)').run(JSON.stringify({accounts:[account],networks:[network]}));f.warehouse.saveSource('ads',account,day,day,[fact]);f.warehouse.saveSource('gam',network,day,day,[{date:day,network,site:'example.com',utm:campaign,currency:'BRL',timezone:'America/Sao_Paulo',revenue:10,impressions:50}]);
 try{const response=await f.request('/imports/start',{accounts:[],networks:[network],datasets:['roi'],start:day,end:day});assert.equal(response.status,202);const job=await response.json();let result;for(let i=0;i<100;i++){result=await(await f.request('/imports/run?id='+job.id)).json();if(result.status!=='running')break;await new Promise(setImmediate);}assert.equal(result.status,'done');assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.key,key.id);assert.deepEqual(JSON.parse(f.db.prepare('SELECT data FROM roi_settings').get().data),{accounts:[account],networks:[network]});assert.equal(f.warehouse.read({start:day,end:day,accounts:[account],networks:[network]}).rows[0].revenue,150);}finally{f.api.stopAuto();f.db.close();}
});
