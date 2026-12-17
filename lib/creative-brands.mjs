import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {authJSON,sameOrigin} from './auth.mjs';
import {defaultBranding,logoPlacement} from '../apps/criativos/public/branding-core.js';
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(id);
const fail=(error,status=400)=>authJSON({error},status);
export function createBrandsAPI(storage){
 const db=storage.db;
 db.exec(`CREATE TABLE IF NOT EXISTS creative_brands(id TEXT PRIMARY KEY,name TEXT NOT NULL,site TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS creative_logos(id TEXT PRIMARY KEY,brand_id TEXT NOT NULL,name TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,bytes BLOB NOT NULL,created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS creative_logos_brand ON creative_logos(brand_id);`);
 const pending=new Map();
 const logo=id=>db.prepare('SELECT * FROM creative_logos WHERE id=?').get(id);
 const used=id=>(pending.get(id)||0)>0||db.prepare("SELECT count(*) AS n FROM images WHERE json_extract(metadata,'$.branding.logoId')=?").get(id).n>0;
 function retainBranding(value){if(!value)return ()=>{};pending.set(value.logoId,(pending.get(value.logoId)||0)+1);return ()=>{const n=(pending.get(value.logoId)||1)-1;if(n)pending.set(value.logoId,n);else pending.delete(value.logoId);};}
 function validateBranding(value){
  if(value==null)return null;
  if(typeof value!=='object'||!validId(value.logoId))throw new Error('Escolha uma logo cadastrada ou desative o uso da logo.');
  const row=logo(value.logoId);if(!row)throw new Error('A logo escolhida não está mais disponível. Selecione outra.');
  const result={...defaultBranding,...Object.fromEntries(['size','margin','x','y','background'].filter(k=>value[k]!==undefined).map(k=>[k,value[k]])),logoId:row.id,brandId:row.brand_id};
  for(const [key,min,max] of [['size',.08,.5],['margin',0,.15],['x',0,1],['y',0,1]])if(typeof result[key]!=='number'||!Number.isFinite(result[key])||result[key]<min||result[key]>max)throw new Error('Posição ou tamanho da logo inválido.');
  if(!['none','white','black'].includes(result.background))throw new Error('Fundo da logo inválido.');return result;
 }
 async function composite(bytes,w,h,settings){
  const row=logo(settings.logoId);if(!row)throw new Error('Logo não encontrada.');
  const r=logoPlacement(row.width,row.height,w,h,settings);
  let mark=await sharp(row.bytes).resize(r.width,r.height,{fit:'fill'}).png().toBuffer();
  if(r.padding)mark=await sharp(mark).extend({top:r.padding,bottom:r.padding,left:r.padding,right:r.padding,background:settings.background==='white'?'#ffffff':'#111111'}).png().toBuffer();
  return sharp(bytes,{limitInputPixels:40000000}).rotate().resize(w,h,{fit:'cover'}).flatten({background:'#ffffff'}).composite([{input:mark,left:r.left,top:r.top}]).jpeg({quality:90}).toBuffer();
 }
 async function api(request){
  const url=new URL(request.url),path=url.pathname,method=request.method;
  if(!['GET','HEAD'].includes(method)&&!sameOrigin(request))return fail('Origem não permitida.',403);
  let data=null;if(['POST','PUT'].includes(method)){try{data=await request.json();}catch{return fail('JSON inválido.');}if(!data||typeof data!=='object'||Array.isArray(data))return fail('Dados inválidos.');}
  const brandMatch=path.match(/^\/api\/data\/brands\/([a-zA-Z0-9-]{1,100})$/);
  if(path==='/api/data/brands'&&method==='GET'){
   const rows=db.prepare('SELECT id,brand_id AS brandId,name,width,height FROM creative_logos ORDER BY created,id').all();
   return authJSON(db.prepare('SELECT * FROM creative_brands ORDER BY name COLLATE NOCASE').all().map(b=>({...b,logos:rows.filter(l=>l.brandId===b.id)})));
  }
  if((path==='/api/data/brands'&&method==='POST')||(brandMatch&&method==='PUT')){
   if(typeof data.name!=='string'||!data.name.trim()||data.name.length>100||typeof data.site!=='string'||data.site.length>300)return fail('Informe o nome e o domínio do site.');
   let site;try{const u=new URL(data.site.includes('://')?data.site:'https://'+data.site);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!u.hostname.includes('.'))throw Error();site=u.hostname.toLowerCase();}catch{return fail('Informe um domínio válido, como meusite.com.br.');}
   const id=brandMatch?.[1]||randomUUID();
   if(brandMatch){if(!db.prepare('SELECT id FROM creative_brands WHERE id=?').get(id))return fail('Site não encontrado.',404);db.prepare('UPDATE creative_brands SET name=?,site=? WHERE id=?').run(data.name.trim(),site,id);}
   else{if(db.prepare('SELECT count(*) AS n FROM creative_brands').get().n>=100)return fail('Limite de 100 sites atingido.');db.prepare('INSERT INTO creative_brands VALUES (?,?,?,?)').run(id,data.name.trim(),site,Date.now());}
   return authJSON({id},brandMatch?200:201);
  }
  if(brandMatch&&method==='DELETE'){
   const rows=db.prepare('SELECT id FROM creative_logos WHERE brand_id=?').all(brandMatch[1]);
   if(rows.some(l=>used(l.id)))return fail('Este site tem logos usadas por imagens. Remova a logo dessas imagens antes de excluir o site.',409);
   db.exec('BEGIN');try{db.prepare('DELETE FROM creative_logos WHERE brand_id=?').run(brandMatch[1]);db.prepare('DELETE FROM creative_brands WHERE id=?').run(brandMatch[1]);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}return authJSON({ok:true});
  }
  if(path==='/api/data/logos'&&method==='POST'){
   if(!validId(data.brandId)||!db.prepare('SELECT id FROM creative_brands WHERE id=?').get(data.brandId))return fail('Site não encontrado.',404);
   if(db.prepare('SELECT count(*) AS n FROM creative_logos WHERE brand_id=?').get(data.brandId).n>=10)return fail('Cadastre até 10 logos por site.');
   if(typeof data.name!=='string'||!data.name.trim()||data.name.length>100||!['image/png','image/jpeg','image/webp'].includes(data.mime)||typeof data.base64!=='string'||data.base64.length>7*1024*1024||!data.base64.length||!/^[a-zA-Z0-9+/]*={0,2}$/.test(data.base64))return fail('Envie uma logo PNG, JPG ou WebP de até 5 MB.');
   const raw=Buffer.from(data.base64,'base64');if(!raw.length||raw.length>5*1024*1024)return fail('A logo deve ter até 5 MB.');
   let result;try{const meta=await sharp(raw,{limitInputPixels:16000000}).metadata();if(!['png','jpeg','webp'].includes(meta.format)||(meta.pages||1)>1)throw Error();result=await sharp(raw,{limitInputPixels:16000000}).rotate().resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});}catch{return fail('Arquivo de logo inválido. Use PNG, JPG ou WebP estático de até 16 megapixels.');}
   // Recheck after decoding to bound concurrent uploads to the same site.
   if(!db.prepare('SELECT id FROM creative_brands WHERE id=?').get(data.brandId))return fail('Site não encontrado.',404);
   if(db.prepare('SELECT count(*) AS n FROM creative_logos WHERE brand_id=?').get(data.brandId).n>=10)return fail('Cadastre até 10 logos por site.');
   const id=randomUUID();db.prepare('INSERT INTO creative_logos VALUES (?,?,?,?,?,?,?)').run(id,data.brandId,data.name.trim(),result.info.width,result.info.height,result.data,Date.now());return authJSON({id},201);
  }
  const logoMatch=path.match(/^\/api\/data\/logos\/([a-zA-Z0-9-]{1,100})$/);
  if(logoMatch){const row=logo(logoMatch[1]);if(!row)return fail('Logo não encontrada.',404);
   if(method==='GET')return new Response(row.bytes,{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...(url.searchParams.has('download')?{'Content-Disposition':`attachment; filename="logo-${row.id}.png"`}:{})}});
   if(method==='DELETE'){if(used(row.id))return fail('Logo usada por imagens salvas. Remova a logo dessas imagens antes de excluí-la.',409);db.prepare('DELETE FROM creative_logos WHERE id=?').run(row.id);return authJSON({ok:true});}
  }
  const imageMatch=path.match(/^\/api\/data\/images\/([a-zA-Z0-9-]{1,100})\/(branding|branded)$/);
  if(imageMatch){
   const row=db.prepare('SELECT metadata,mime,bytes FROM images WHERE id=?').get(imageMatch[1]);if(!row)return fail('Imagem não encontrada.',404);
   const meta=JSON.parse(row.metadata);
   if(imageMatch[2]==='branding'&&method==='PUT'){
    let branding;try{branding=validateBranding(data.branding);}catch(e){return fail(e.message);}
    db.prepare('UPDATE images SET metadata=? WHERE id=?').run(JSON.stringify({...meta,branding}),meta.id);return authJSON({ok:true,branding});
   }
   if(imageMatch[2]==='branded'&&method==='GET'){
    if(!meta.branding)return fail('Esta imagem não tem uma logo selecionada.');
    if(![meta.w,meta.h].every(n=>Number.isInteger(n)&&n>=32&&n<=4096))return fail('Formato da imagem inválido.');
    let bytes;try{bytes=await composite(row.bytes,meta.w,meta.h,meta.branding);}catch{return fail('Não foi possível aplicar a logo. Abra o editor e selecione a logo novamente.',422);}
    return new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store',...(url.searchParams.has('download')?{'Content-Disposition':`attachment; filename="criativo-com-logo-${meta.id}.jpg"`}:{})}});
   }
  }
  return fail('Método ou endereço não permitido.',405);
 }
 return {api,validateBranding,composite,retainBranding};
}
