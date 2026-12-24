import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {openStorage} from '../lib/persistent.mjs';
import {createBrandsAPI} from '../lib/creative-brands.mjs';
import {createBatchAPI} from '../lib/creative-batches.mjs';
import {crc32,zipEntries} from '../lib/zip.mjs';
function unpack(bytes){const out=[];let p=0;while(bytes.readUInt32LE(p)===0x04034b50){assert.equal(bytes.readUInt16LE(p+8),0);const length=bytes.readUInt32LE(p+18),n=bytes.readUInt16LE(p+26),extra=bytes.readUInt16LE(p+28),start=p+30+n+extra;out.push({name:bytes.subarray(p+30,p+30+n).toString(),bytes:bytes.subarray(start,start+length)});p=start+length;}assert.equal(bytes.readUInt32LE(p),0x02014b50);assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);return out;}
const wait=async fn=>{for(let i=0;i<100;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,5));}assert.fail('Timeout aguardando fila simulada.');};
test('ZIP uses standard headers and CRC-32, supports Unicode and multiple files',async()=>{
 assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);const parts=[];for await(const b of zipEntries([{name:'ação.txt',bytes:Buffer.from('Teste')},{name:'outro.txt',bytes:Buffer.from('123456789')}]))parts.push(b);
 const archive=Buffer.concat(parts),files=unpack(archive);assert.equal(files[0].name,'ação.txt');assert.equal(files[1].bytes.toString(),'123456789');assert.equal(archive.readUInt16LE(archive.length-12),2);
});
test('batch queue validates before billing, deduplicates, preserves partial results and exports exact sized ZIPs',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'creative-batch-'));let storage=openStorage(dir,'d'.repeat(64));let calls=0,release;
 try{
  await storage.saveKeys({gemini:'test-private-key'});const bytes=await sharp({create:{width:640,height:640,channels:3,background:'#7854d6'}}).png().toBuffer();
  let brands=createBrandsAPI(storage);let service=createBatchAPI(storage,{brands,generate:async input=>{calls++;assert.match(input.prompt,/Variação/);if(calls===1)await new Promise(r=>release=r);if(calls===2)throw Error('A IA recusou os parâmetros ou o conteúdo.');return {mime:'image/png',base64:bytes.toString('base64')};}});
  const req=(path,method='GET',body,origin='https://app.example')=>service.api(new Request('https://app.example/api/data/'+path,{method,headers:{Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
  const input={id:'a'.repeat(64),theme:'Café',provider:'gemini',model:'test-model',width:336,height:280,rows:[{promptName:'Realista',prompt:'Café em uma cozinha',detail:'Cozinha',count:2},{promptName:'Realista',prompt:'Café ao ar livre',detail:'Externo',count:1}]};
  assert.equal((await req('batches','POST',input,'https://evil.example')).status,403);
  assert.equal((await req('batches','POST',{...input,rows:[{...input.rows[0],count:5}]})).status,400);assert.equal(calls,0);
  assert.equal((await req('batches','POST',input)).status,202);await wait(()=>release);assert.equal((await req('batches','POST',input)).status,202);assert.equal(calls,1);
  assert.equal((await req('batches','POST',{...input,id:'b'.repeat(64)})).status,429);
  release();await wait(async()=>!['running','cancelling'].includes((await (await req('batches/'+input.id)).json()).status));
  const batch=await (await req('batches/'+input.id)).json();assert.equal(calls,3);assert.deepEqual(batch.items.map(i=>i.status),['done','error','done']);assert.equal(storage.images().length,2);assert.equal(storage.images()[0].batchId,input.id);assert.equal(storage.images()[0].variationDetail,'Externo');assert.equal(JSON.stringify(batch).includes('test-private-key'),false);
  assert.equal((await req('batches','POST',input)).status,202);assert.equal(calls,3);
  const response=await req('batches/'+input.id+'/download');assert.equal(response.headers.get('content-type'),'application/zip');const files=unpack(Buffer.from(await response.arrayBuffer()));assert.equal(files.length,3);const image=await sharp(files[0].bytes).metadata();assert.equal(image.width,336);assert.equal(image.height,280);assert.match(files[2].bytes.toString(),/recusou/);
  const originals=unpack(Buffer.from(await (await req('batches/'+input.id+'/download?mode=original')).arrayBuffer()));assert.deepEqual(originals[0].bytes,bytes);
  storage.close();storage=openStorage(dir,'d'.repeat(64));brands=createBrandsAPI(storage);service=createBatchAPI(storage,{brands,generate:async()=>{calls++;throw Error('Unexpected call');}});assert.equal((await (await req('batches')).json()).items[0].ready,2);assert.equal((await req('batches','POST',input)).status,202);assert.equal(calls,3);
 }finally{storage.close();await rm(dir,{recursive:true,force:true});}
});
test('cancellation finishes only the in-flight image and restart never replays paid or pending requests',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'creative-batch-cancel-')),storage=openStorage(dir,'e'.repeat(64));let release,calls=0;
 try{
  await storage.saveKeys({gemini:'test-private-key'});const brands=createBrandsAPI(storage);let service=createBatchAPI(storage,{brands,generate:async()=>{calls++;await new Promise(r=>release=r);return {mime:'image/png',base64:'AQID'};}});
  const req=(path,method='GET',body)=>service.api(new Request('https://app.example/api/data/'+path,{method,headers:{Origin:'https://app.example'},...(body?{body:JSON.stringify(body)}:{})}));
  const input={id:'c'.repeat(64),theme:'Café',provider:'gemini',model:'test-model',width:336,height:280,rows:[{promptName:'Real',prompt:'Café',detail:'',count:4}]};await req('batches','POST',input);await wait(()=>release);assert.equal((await req('batches/'+input.id+'/cancel','POST')).status,200);release();
  const result=await wait(async()=>{const b=await (await req('batches/'+input.id)).json();return b.status==='cancelled'?b:null;});assert.equal(calls,1);assert.deepEqual(result.items.map(i=>i.status),['done','cancelled','cancelled','cancelled']);
  const interrupted={...result,id:'d'.repeat(64),status:'running',items:result.items.map(i=>({...i,status:'pending'}))};storage.db.prepare('INSERT INTO creative_batches VALUES (?,?,?)').run(interrupted.id,Date.now(),JSON.stringify(interrupted));
  service=createBatchAPI(storage,{brands,generate:async()=>{calls++;}});const after=await (await req('batches/'+interrupted.id)).json();assert.equal(after.status,'interrupted');assert.ok(after.items.every(i=>i.status==='interrupted'));assert.equal(calls,1);
 }finally{storage.close();await rm(dir,{recursive:true,force:true});}
});
