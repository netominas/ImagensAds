import {Readable} from 'node:stream';
import {statfsSync} from 'node:fs';
import sharp from 'sharp';
import {authJSON,sameOrigin} from './auth.mjs';
import {validate,generateOne} from './generation.mjs';
import {zipEntries} from './zip.mjs';
const idOK=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const active=s=>['running','cancelling'].includes(s);
const fail=(error,status=400)=>authJSON({error},status);
const slug=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9-]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'criativo';
export function createBatchAPI(storage,{brands,generate=generateOne}={}){
 const db=storage.db;let working=false,downloads=0;
 const enoughSpace=count=>{if(!storage.directory)return true;const fs=statfsSync(storage.directory);return fs.bavail*fs.bsize>=count*18*1024*1024+128*1024*1024;};
 db.exec('CREATE TABLE IF NOT EXISTS creative_batches(id TEXT PRIMARY KEY,created INTEGER NOT NULL,data TEXT NOT NULL)');
 const get=id=>{const r=db.prepare('SELECT data FROM creative_batches WHERE id=?').get(id);return r?JSON.parse(r.data):null;};
 const save=data=>db.prepare('UPDATE creative_batches SET data=? WHERE id=?').run(JSON.stringify(data),data.id);
 for(const r of db.prepare('SELECT data FROM creative_batches').all()){
  const b=JSON.parse(r.data);if(active(b.status)){b.status='interrupted';b.finished=Date.now();b.items=b.items.map(i=>['pending','running'].includes(i.status)?{...i,status:'interrupted',error:'Servidor reiniciado. Confira o consumo antes de iniciar outro lote.'}:i);save(b);}
 }
 const summary=b=>({id:b.id,created:b.created,finished:b.finished,theme:b.theme,status:b.status,total:b.items.length,ready:b.items.filter(i=>i.status==='done').length,failed:b.items.filter(i=>i.status==='error').length,provider:b.provider,width:b.width,height:b.height});
 async function run(id,apiKey,release){
  try{
   const original=get(id);
   for(let index=0;index<original.items.length;index++){
    let b=get(id);if(b.cancelRequested)break;
    if(!enoughSpace(1)){b.status='interrupted';b.finished=Date.now();b.items=b.items.map(i=>i.status==='pending'?{...i,status:'interrupted',error:'Servidor sem espaço. Libere espaço antes de iniciar outra geração.'}:i);save(b);return;}
    const item=b.items[index];b.items[index]={...item,status:'running'};save(b);
    try{
     const image=await generate({provider:b.provider,model:b.model,apiKey,prompt:item.prompt,width:b.width,height:b.height});
     const bytes=Buffer.from(image.base64,'base64');if(!['image/png','image/jpeg','image/webp'].includes(image.mime)||!bytes.length||bytes.length>18*1024*1024)throw Error('Imagem inválida.');
     // Persist before marking success. A browser disconnect never repeats provider calls.
     const meta={id:item.imageId,batchId:b.id,batchRow:item.row,index,theme:b.theme,prompt:item.prompt,promptName:item.promptName,variationDetail:item.detail,provider:b.provider,model:b.model,w:b.width,h:b.height,branding:b.branding,created:Date.now()};
     storage.addImage(meta,image.mime,bytes);b=get(id);b.items[index]={...b.items[index],status:'done'};save(b);
    }catch(error){b=get(id);b.items[index]={...b.items[index],status:'error',error:error.name==='TimeoutError'?'A IA excedeu o tempo. Confira o consumo antes de tentar novamente.':/^(Chave de API|A chave não|Modelo indisponível|Limite de uso|A IA recusou|A IA apresentou|A IA não retornou)/.test(error.message||'')&&!error.message.includes(apiKey)?error.message:'Falha ao gerar ou salvar esta imagem. Confira o consumo antes de tentar novamente.'};save(b);}
   }
   const b=get(id);b.status=b.cancelRequested?'cancelled':'done';b.finished=Date.now();b.items=b.items.map(i=>i.status==='pending'?{...i,status:'cancelled'}:i);save(b);
  }finally{working=false;release();}
 }
 async function archive(batch,original,signal){
  let released=false;const release=()=>{if(!released){released=true;downloads--;}};
  async function* files(){
   const notes=[`Tema: ${batch.theme}`,`Lote: ${batch.id}`,original?'Arquivos originais da IA, sem recorte e sem logo.':'JPG no formato escolhido, com recorte central para preencher a área e logo quando cadastrada. Revise o enquadramento no editor quando necessário.'];
   let exported=0;
   for(let idx=0;idx<batch.items.length;idx++){
    if(signal.aborted)return;const item=batch.items[idx];
    if(item.status!=='done'){notes.push(`${idx+1}. ${item.promptName}: ${item.status}${item.error?' - '+item.error:''}`);continue;}
    const row=db.prepare('SELECT bytes,mime,metadata FROM images WHERE id=?').get(item.imageId);
    if(!row){notes.push(`${idx+1}. Imagem excluída da galeria.`);continue;}
    try{
     const meta=JSON.parse(row.metadata);let bytes=row.bytes;let ext=row.mime==='image/jpeg'?'jpg':row.mime.split('/')[1];
     if(!original){bytes=meta.branding?await brands.composite(row.bytes,meta.w,meta.h,meta.branding):await sharp(row.bytes,{limitInputPixels:40000000}).rotate().resize(meta.w,meta.h,{fit:'cover'}).flatten({background:'#fff'}).jpeg({quality:90}).toBuffer();ext='jpg';}
     const name=`${String(idx+1).padStart(2,'0')}-${slug(item.promptName)}${item.detail?'-'+slug(item.detail).slice(0,30):''}${original?'':`-${meta.w}x${meta.h}`}.${ext}`;
     notes.push(`${idx+1}. ${item.promptName}${item.detail?' | '+item.detail:''} | ${name}`);exported++;yield {name,bytes};
    }catch{notes.push(`${idx+1}. Não foi possível exportar. Abra a imagem no editor ou baixe o original.`);}
   }
   notes.push(`\nExportadas: ${exported} de ${batch.items.length} solicitadas. Somente as imagens prontas no início do download são incluídas.`);yield {name:'LEIA-ME.txt',bytes:Buffer.from(notes.join('\r\n'))};
  }
  const source=Readable.from((async function*(){try{yield* zipEntries(files());}finally{release();}})());source.once('close',release);
  signal.addEventListener('abort',()=>source.destroy(),{once:true});
  return new Response(Readable.toWeb(source),{headers:{'Content-Type':'application/zip','Cache-Control':'private, no-store','Content-Disposition':`attachment; filename="criativos-${batch.id.slice(0,8)}-${original?'originais':'prontos'}.zip"`}});
 }
 return {async api(request){
  const url=new URL(request.url),method=request.method,path=url.pathname;
  if(!['GET','HEAD'].includes(method)&&!sameOrigin(request))return fail('Origem não permitida.',403);
  if(path==='/api/data/batches'){
   if(method==='GET'){const offset=Math.max(0,Math.min(1000000,Math.trunc(Number(url.searchParams.get('offset')))||0));return authJSON({items:db.prepare('SELECT data FROM creative_batches ORDER BY created DESC LIMIT 20 OFFSET ?').all(offset).map(r=>summary(JSON.parse(r.data))),total:db.prepare('SELECT count(*) AS n FROM creative_batches').get().n});}
   if(method!=='POST')return fail('Método não permitido.',405);
   let d;try{d=await request.json();}catch{return fail('JSON inválido.');}
   if(!d||!idOK(d.id))return fail('Identificador inválido.');
   if(get(d.id))return authJSON({id:d.id},202);
   if(working)return fail('Já existe um lote em andamento. Acompanhe-o no histórico.',429);
   if(typeof d.theme!=='string'||!d.theme.trim()||d.theme.length>3000||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>10||d.rows.some(r=>!r||typeof r!=='object'))return fail('Informe o tema e selecione de 1 a 10 combinações de prompts.');
   const apiKey=(await storage.keys())[d.provider];
   let branding;try{branding=brands.validateBranding(d.branding);for(const row of d.rows){validate({...d,...row,count:row.count,apiKey,token:d.id});if(typeof row.promptName!=='string'||!row.promptName.trim()||row.promptName.length>200||typeof row.detail!=='string'||row.detail.length>2000)throw Error('Confira os nomes e detalhes dos prompts.');}}catch(e){return fail(e.message);}
   const items=d.rows.flatMap((r,row)=>Array.from({length:r.count},(_,variation)=>({row,variation,promptName:r.promptName.trim(),detail:r.detail,prompt:`${r.prompt}\nVariação ${variation+1} de ${r.count}: proponha uma composição própria.`,status:'pending'})));
   if(items.length>40)return fail('Gere até 40 imagens por lote.');
   if(!enoughSpace(items.length))return fail('Espaço insuficiente no servidor para este lote. Reduza a quantidade ou libere espaço antes de gerar.',507);
   if(get(d.id))return authJSON({id:d.id},202);if(working)return fail('Já existe um lote em andamento.',429);
   items.forEach((i,index)=>i.imageId=`${d.id}-b-${index}`);
   const batch={id:d.id,created:Date.now(),theme:d.theme.trim(),provider:d.provider,model:d.model,width:d.width,height:d.height,branding,status:'running',items};
   db.prepare('INSERT INTO creative_batches VALUES (?,?,?)').run(batch.id,batch.created,JSON.stringify(batch));working=true;
   const release=brands.retainBranding(branding);
   run(batch.id,apiKey,release).catch(()=>{const b=get(batch.id);if(b&&active(b.status)){b.status='interrupted';b.finished=Date.now();save(b);}console.error('Lote de criativos interrompido.');});return authJSON({id:batch.id},202);
  }
  const match=path.match(/^\/api\/data\/batches\/([a-f0-9]{64})(?:\/(cancel|download))?$/);
  if(!match)return fail('Não encontrado.',404);const b=get(match[1]);if(!b)return fail('Lote não encontrado.',404);
  if(!match[2]&&method==='GET')return authJSON(b);
  if(match[2]==='cancel'&&method==='POST'){if(active(b.status)){b.cancelRequested=true;b.status='cancelling';save(b);}return authJSON({ok:true});}
  if(match[2]==='download'&&method==='GET'){
   if(!b.items.some(i=>i.status==='done'))return fail('Este lote ainda não tem imagens prontas.',409);
   if(downloads>=2)return fail('Aguarde os downloads em andamento.',429);downloads++;return archive(b,url.searchParams.get('mode')==='original',request.signal);
  }
  return fail('Método não permitido.',405);
 }};
}
