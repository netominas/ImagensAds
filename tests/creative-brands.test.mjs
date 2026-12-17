import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {createBrandsAPI} from '../lib/creative-brands.mjs';
import {openStorage} from '../lib/persistent.mjs';
import {createAppServer} from '../server.mjs';
import {hashPassword} from '../lib/auth.mjs';
import {logoPlacement} from '../apps/criativos/public/branding-core.js';
import {formats} from '../apps/criativos/public/core.js';
test('logo placement stays inside every output format, preserves aspect ratio and ignores source cropping',()=>{
 for(const {w,h} of [...formats,{w:32,h:32},{w:4096,h:32}])for(const [iw,ih] of [[400,100],[100,400]])for(const background of ['none','white'])for(const x of [0,.5,1])for(const y of [0,.5,1]){
  const r=logoPlacement(iw,ih,w,h,{size:.5,margin:.15,x,y,background});assert.ok(r.left>=0&&r.top>=0);assert.ok(r.left+r.boxWidth<=w&&r.top+r.boxHeight<=h);assert.ok(Math.abs(r.width/iw-r.height/ih)<.011);
 }
});
test('brand library normalizes uploads, persists, protects used logos, and exports without changing originals',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'creative-brand-'));let storage=openStorage(dir,'a'.repeat(64));
 try{let service=createBrandsAPI(storage);const req=(path,method='GET',body,origin='https://app.example')=>service.api(new Request('https://app.example/api/data/'+path,{method,headers:{Origin:origin,'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})}));
  assert.equal((await req('brands','POST',{name:'A',site:'a.example'},'https://evil.example')).status,403);
  assert.equal((await req('brands','POST',{name:'A',site:'javascript:bad'})).status,400);
  const a=await (await req('brands','POST',{name:'Site A',site:'https://a.example/path'})).json();const b=await (await req('brands','POST',{name:'Site B',site:'b.example'})).json();
  const mark=await sharp({create:{width:100,height:40,channels:4,background:'#ff0000'}}).png().toBuffer();
  assert.equal((await req('logos','POST',{brandId:a.id,name:'bad',mime:'image/png',base64:Buffer.from('<svg/>').toString('base64')})).status,400);
  const upload=await req('logos','POST',{brandId:a.id,name:'Vermelha',mime:'image/png',base64:mark.toString('base64')});assert.equal(upload.status,201);const {id:logoId}=await upload.json();
  const list=await (await req('brands')).json();assert.equal(list.find(i=>i.id===a.id).site,'a.example');assert.equal(list.find(i=>i.id===a.id).logos.length,1);assert.equal(list.find(i=>i.id===b.id).logos.length,0);
  assert.throws(()=>service.validateBranding({logoId,size:20}),/inválido/);assert.throws(()=>service.validateBranding({logoId:'missing'}),/disponível/);
  const original=await sharp({create:{width:336,height:280,channels:3,background:'#ffffff'}}).png().toBuffer();storage.addImage({id:'sample',w:336,h:280,theme:'Teste'},'image/png',original);
  const choice=service.validateBranding({logoId,x:1,y:1});await req('images/sample/branding','PUT',{branding:choice});
  const output=await req('images/sample/branded');assert.equal(output.status,200);const bytes=Buffer.from(await output.arrayBuffer());const meta=await sharp(bytes).metadata();assert.equal(meta.width,336);assert.equal(meta.height,280);
  const pixel=await sharp(bytes).extract({left:300,top:260,width:1,height:1}).raw().toBuffer();assert.ok(pixel[0]>200&&pixel[1]<40);assert.deepEqual(Buffer.from(storage.image('sample').bytes),original);
  assert.equal((await req('logos/'+logoId,'DELETE')).status,409);assert.equal((await req('brands/'+a.id,'DELETE')).status,409);
  storage.close();storage=openStorage(dir,'a'.repeat(64));service=createBrandsAPI(storage);assert.equal((await (await req('brands')).json()).length,2);assert.equal((await req('logos/'+logoId)).headers.get('content-type'),'image/png');
  await req('images/sample/branding','PUT',{branding:null});const release=service.retainBranding(choice);assert.equal((await req('logos/'+logoId,'DELETE')).status,409);release();assert.equal((await req('logos/'+logoId,'DELETE')).status,200);assert.equal((await req('logos/'+logoId)).status,404);
 }finally{storage.close();await rm(dir,{recursive:true,force:true});}
});
test('generation persists chosen logo and protects library and exports with existing permissions',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'creative-brand-http-'));const storage=openStorage(dir,'b'.repeat(64));
 let calls=0;const generated=await sharp({create:{width:336,height:280,channels:3,background:'#fff'}}).png().toBuffer();
 const env={APP_ORIGIN:'https://app.example',ADMIN_EMAIL:'test@example.com',ADMIN_PASSWORD_HASH:await hashPassword('test-password-long-123')};
 const server=createAppServer({env,storage,authStore:storage.store('auth'),jobStore:storage.store('jobs'),generate:async()=>{calls++;return {mime:'image/png',base64:generated.toString('base64')};},roiOptions:{auto:false}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;let cookie='';
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:{Origin:env.APP_ORIGIN,Cookie:cookie,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const prefix='/apps/criativos/api/data/';
 try{
  for(const p of ['brands','logos/test','images/test/branded'])assert.equal((await req(prefix+p)).status,401);
  const login=await req('/api/login','POST',{email:env.ADMIN_EMAIL,password:'test-password-long-123'});cookie=login.headers.get('set-cookie').split(';')[0];
  await storage.saveKeys({gemini:'test-secret-key'});const {id:brandId}=await (await req(prefix+'brands','POST',{name:'Site',site:'site.example'})).json();
  const {id:logoId}=await (await req(prefix+'logos','POST',{brandId,name:'Logo',mime:'image/png',base64:generated.toString('base64')})).json();
  const payload={token:'c'.repeat(64),theme:'Tema',provider:'gemini',model:'test-model',width:336,height:280,count:1,prompt:'Teste',branding:{logoId:'missing'}};
  assert.equal((await req('/apps/criativos/api/generate','POST',payload)).status,400);assert.equal(calls,0);
  payload.branding={logoId};assert.equal((await req('/apps/criativos/api/generate','POST',payload)).status,202);
  for(let i=0;i<50&&!storage.images().length;i++)await new Promise(r=>setTimeout(r,10));assert.equal(calls,1);assert.equal(storage.images()[0].branding.logoId,logoId);
  assert.equal((await req(prefix+'images/'+payload.token+'-0/branded')).status,200);
  const reader=await req('/api/users','POST',{name:'Reader',email:'reader@example.com',password:'reader-password-long-123',role:'finance-reader',active:true,grants:[]});assert.equal(reader.status,200);
  cookie='';const loginReader=await req('/api/login','POST',{email:'reader@example.com',password:'reader-password-long-123'});cookie=loginReader.headers.get('set-cookie').split(';')[0];assert.equal((await req(prefix+'brands')).status,403);assert.equal((await req(prefix+'logos/'+logoId)).status,403);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));storage.close();await rm(dir,{recursive:true,force:true});}
});
