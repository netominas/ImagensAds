import {createUsers,canCampaign,canWhatsApp} from './lib/users.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {runJob,validate} from './lib/generation.mjs';
import {dataAPI} from './lib/data-api.mjs';
import {createCopyAPI} from './lib/copy-api.mjs';
import {createBrandsAPI} from './lib/creative-brands.mjs';
import {createBatchAPI} from './lib/creative-batches.mjs';
import {hashPassword,authSettings} from './lib/auth.mjs';
import {timingSafeEqual} from 'node:crypto';
import {memoryStore} from './lib/memory-store.mjs';
import {serveJob} from './netlify/functions/job.mjs';
import {login,logout,sessionStatus,requireSession,getSession,sameOrigin,authJSON} from './lib/auth.mjs';
import {createGoogleAdsAPI} from './apps/google-ads/api.mjs';
import {createROIAPI} from './apps/roi/api.mjs';
import {createFinanceAPI} from './apps/financas/api.mjs';
import {createGruposAPI} from './apps/grupos/api.mjs';
import {createMeta} from './apps/grupos/meta.mjs';

export function createAppServer({env=process.env,authStore=memoryStore(),jobStore=memoryStore(),generate,generateText,storage,googleAds,googleGenerateText,googleGenerateImage,roiOptions,meta}={}){
  const copyAPI=storage?createCopyAPI(storage,generateText):null;
  const brandsAPI=storage?createBrandsAPI(storage):null;
  const batchAPI=storage?createBatchAPI(storage,{brands:brandsAPI,...(generate?{generate}:{})}):null;
  const financeAPI=storage?createFinanceAPI(storage):null;
  const gruposAPI=storage?createGruposAPI(storage,{meta:meta||createMeta(env)}):null;
  const googleAPI=storage?createGoogleAdsAPI(storage,{env,...(googleAds?{google:googleAds}:{}),...(googleGenerateText?{generateText:googleGenerateText}:{}),...(googleGenerateImage?{generateImage:googleGenerateImage}:{})}):null;
  const roiAPI=storage?createROIAPI(storage,{env,...(googleAds?{google:googleAds}:{}),...roiOptions}):null;
  const users=storage?createUsers(storage.db,env):null;if(users)authStore.users=users;
  let activeJobs=0;
  const allowed=new Set(['index.html','login.js','login.css','access.js','activate.html','activate.js','favicon.svg','dashboard.js','dashboard.css','users.js','users.css']);
  const creativeAssets=new Set(['app.js','core.js','styles.css','copy.js','copy-core.js','copy.css','brands.js','brands.css','branding-core.js','batches.js','batches.css']);
  const financeAssets=new Set(['app.js','fixed.js','catalog.js','filters.js','navigation.js','colors.js','style.css']);
  const gruposAssets=new Set(['app.js','grupo.js','numeros.js','agrupamentos.js','agrupamento.js','campanhas.js','campanha.js','common.js','style.css']);
  const financeReadPaths=new Set(['/apps/financas/api/fixed','/apps/financas/api/expenses']);
  const publicReader=new Set(['/login','/index.html','/login.js','/login.css','/access.js','/favicon.svg','/api/session','/api/logout','/api/login','/.netlify/functions/login','/.netlify/functions/logout','/.netlify/functions/session']);
  const googleAssets=new Set(['app.js','creator.js','style.css','creator.css','session.js']);
  const server=createServer(async(req,res)=>{
    const send=response=>{
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if(response.body){const stream=Readable.fromWeb(response.body);res.once('close',()=>stream.destroy());stream.once('error',()=>res.destroy());stream.pipe(res);}else res.end();
    };
    try{
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      const origin=env.APP_ORIGIN||`http://${req.headers.host}`,url=new URL(req.url,origin);
      const originalPath=url.pathname;
      const redirect=location=>new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store'}});
      const roiInstallFiles={
        '/apps/roi/manifest.webmanifest':'application/manifest+json',
        '/apps/roi/icon-192.png':'image/png',
        '/apps/roi/icon-512.png':'image/png',
        '/apps/roi/sw.js':'text/javascript; charset=utf-8'
      };
      if(Object.hasOwn(roiInstallFiles,originalPath)){
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        const file=new URL('./apps/roi/public/'+originalPath.split('/').pop(),import.meta.url);
        return send(new Response(req.method==='HEAD'?null:await readFile(file),{headers:{
          'Content-Type':roiInstallFiles[originalPath],'Cache-Control':'no-cache'
        }}));
      }
      const session=await getSession(new Request(url,{headers:req.headers}),authStore,env);
      const whatsappRead=['GET','HEAD'].includes(req.method)&&canWhatsApp(session)&&(
        ['/apps/roi/whatsapp','/apps/roi/whatsapp.js','/apps/roi/style.css'].includes(originalPath)||
        req.method==='GET'&&originalPath==='/apps/roi/api/whatsapp');
      const financeReader=session?.role==='finance-reader';
      if(financeReader){
        if(['/','/dashboard'].includes(originalPath))return send(redirect('/apps/financas/'));
        const financePage=['/apps/financas','/apps/financas/'].includes(originalPath);
        const financeAsset=originalPath.startsWith('/apps/financas/')&&financeAssets.has(originalPath.slice('/apps/financas/'.length));
        const canRead=['GET','HEAD'].includes(req.method)&&(financePage||financeAsset||originalPath==='/dashboard.css');
        if(!publicReader.has(originalPath)&&!canRead&&!whatsappRead&&!(req.method==='GET'&&financeReadPaths.has(originalPath)))return send(authJSON({error:'Acesso somente para visualização do Finanças.'},403));
      }
      if(session?.role==='reader'){
        if(['/', '/dashboard'].includes(originalPath))return send(redirect(session.home));
        const roiPage=['/apps/roi','/apps/roi/','/apps/roi/sites'].includes(originalPath);
        const roiFile=originalPath.startsWith('/apps/roi/')&&!originalPath.startsWith('/apps/roi/private/')&&!originalPath.startsWith('/apps/roi/api/');
        if(!publicReader.has(originalPath)&&!roiPage&&!roiFile&&!originalPath.startsWith('/apps/roi/api/'))return send(authJSON({error:'Acesso não permitido.'},403));
        if(roiPage&&url.searchParams.has('campaign')&&!canCampaign(session,url.searchParams.get('account'),url.searchParams.get('campaign')))return send(authJSON({error:'Campanha não autorizada.'},403));
        if(['/apps/roi/vinculos','/apps/roi/redes','/apps/roi/pagamentos','/apps/roi/configuracoes','/apps/roi/saude'].includes(originalPath))return send(authJSON({error:'Acesso não permitido.'},403));
      }
      if(['/apps/financas','/apps/financas/'].includes(originalPath)){
        if(!session)return send(redirect('/login'));
        if(session.role!=='admin'&&!financeReader)return send(authJSON({error:'Acesso não permitido.'},403));
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        if(originalPath==='/apps/financas')return send(redirect('/apps/financas/'));
        return send(new Response(await readFile(new URL('./apps/financas/private/index.html',import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      const isFinance=originalPath.startsWith('/apps/financas/api/');
      if(isFinance){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(denied);
        if(session?.role!=='admin'&&!(financeReader&&req.method==='GET'&&financeReadPaths.has(originalPath)))return send(authJSON({error:'Acesso não permitido.'},403));
        if(!financeAPI)return send(authJSON({error:'Persistência indisponível.'},503));
      }
      if(['/apps/grupos','/apps/grupos/','/apps/grupos/grupo','/apps/grupos/numeros','/apps/grupos/agrupamentos','/apps/grupos/agrupamento','/apps/grupos/campanhas','/apps/grupos/campanha'].includes(originalPath)){
        if(!session)return send(redirect('/login'));
        if(session.role!=='admin')return send(authJSON({error:'Acesso não permitido.'},403));
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        if(originalPath==='/apps/grupos')return send(redirect('/apps/grupos/'));
        return send(new Response(await readFile(new URL({'/apps/grupos/grupo':'./apps/grupos/private/grupo.html','/apps/grupos/numeros':'./apps/grupos/private/numeros.html','/apps/grupos/agrupamentos':'./apps/grupos/private/agrupamentos.html','/apps/grupos/agrupamento':'./apps/grupos/private/agrupamento.html','/apps/grupos/campanhas':'./apps/grupos/private/campanhas.html','/apps/grupos/campanha':'./apps/grupos/private/campanha.html'}[originalPath]||'./apps/grupos/private/index.html',import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      const isGrupos=originalPath.startsWith('/apps/grupos/api/');
      if(isGrupos){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(denied);
        if(session?.role!=='admin')return send(authJSON({error:'Acesso não permitido.'},403));
        if(!gruposAPI)return send(authJSON({error:'Persistência indisponível.'},503));
      }
      if(originalPath==='/usuarios'){
        if(!session)return send(redirect('/login'));
        if(session.role!=='admin')return send(authJSON({error:'Acesso exclusivo do administrador.'},403));
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        return send(new Response(await readFile(new URL('./private/users.html',import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}}));
      }
      const isUsers=originalPath==='/api/users'||originalPath.startsWith('/api/users/');
      if(isUsers){if(!session)return send(authJSON({error:'Entre novamente.'},401));if(session.role!=='admin')return send(authJSON({error:'Acesso exclusivo do administrador.'},403));}
      if(['/apps/roi/script','/apps/roi/automacoes','/apps/roi/importacoes','/apps/roi/push','/apps/roi/whatsapp'].includes(originalPath)){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(redirect('/login'));
        if(session?.role!=='admin'&&!whatsappRead)return send(authJSON({error:'Acesso não permitido.'},403));
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        return send(new Response(await readFile(new URL({ '/apps/roi/importacoes':'./apps/roi/private/imports.html', '/apps/roi/automacoes':'./apps/roi/private/automations.html', '/apps/roi/push':'./apps/roi/private/push.html', '/apps/roi/whatsapp':'./apps/roi/private/whatsapp.html', '/apps/roi/script':'./apps/roi/private/script-report.html' }[originalPath],import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      if(['/apps/roi','/apps/roi/','/apps/roi/sites','/apps/roi/vinculos','/apps/roi/redes','/apps/roi/pagamentos','/apps/roi/configuracoes','/apps/roi/saude'].includes(originalPath)){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(redirect('/login'));
        if(!['GET','HEAD'].includes(req.method))return send(authJSON({error:'Método não permitido.'},405));
        if(originalPath==='/apps/roi')return send(redirect('/apps/roi/'));
        return send(new Response(await readFile(new URL('./apps/roi/private/index.html',import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      const isROI=originalPath.startsWith('/apps/roi/api/');
      const scriptIngest=originalPath==='/apps/roi/api/script-report/ingest';
      let scriptAccount;
      if(scriptIngest){
        if(req.method!=='POST')return send(authJSON({error:'Método não permitido.'},405));
        scriptAccount=roiAPI?.scriptAccount(req.headers.authorization);
        if(!scriptAccount)return send(authJSON({error:'Chave de importação inválida.'},401));
      }else if(isROI){const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(denied);if(!roiAPI)return send(authJSON({error:'Persistência indisponível.'},503));}
      if(['/apps/google-ads','/apps/google-ads/','/apps/google-ads/criar','/apps/google-ads/criar/'].includes(originalPath)){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);
        if(denied)return send(redirect('/login'));
        if(req.method!=='GET'&&req.method!=='HEAD')return send(authJSON({error:'Método não permitido.'},405));
        if(originalPath==='/apps/google-ads')return send(redirect('/apps/google-ads/'));
        if(originalPath==='/apps/google-ads/criar/')return send(redirect('/apps/google-ads/criar'));
        const file=originalPath==='/apps/google-ads/'?'campaigns.html':'create.html';
        return send(new Response(await readFile(new URL('./apps/google-ads/private/'+file,import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      const isGoogle=originalPath.startsWith('/apps/google-ads/api/');
      if(isGoogle){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(denied);
        if(!googleAPI)return send(authJSON({error:'Persistência indisponível.'},503));
      }
      if(['/', '/dashboard', '/apps/criativos', '/apps/criativos/', '/studio', '/.netlify/functions/studio'].includes(originalPath)){
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);
        if(denied)return send(redirect('/login'));
        if(originalPath==='/dashboard')return send(redirect('/'));
        if(['/studio','/.netlify/functions/studio','/apps/criativos'].includes(originalPath))return send(redirect('/apps/criativos/'));
        const file=originalPath==='/'?'./private/dashboard.html':'./apps/criativos/private/studio.html';
        return send(new Response(await readFile(new URL(file,import.meta.url)),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie'}}));
      }
      // New application routes share authentication and storage with the platform.
      if(originalPath.startsWith('/apps/criativos/api/data/'))url.pathname=originalPath.slice('/apps/criativos'.length);
      if(originalPath==='/apps/criativos/api/generate')url.pathname='/.netlify/functions/generate-background';
      if(originalPath==='/apps/criativos/api/job')url.pathname='/.netlify/functions/job';
      const isData=url.pathname.startsWith('/api/data/');
      if(isData){
        if(!storage)return send(authJSON({error:'Não encontrado.'},404));
        const denied=await requireSession(new Request(url,{headers:req.headers}),authStore,env);if(denied)return send(denied);
      }
      let raw='';
      if(!['GET','HEAD'].includes(req.method)){
        const chunks=[];let size=0;const limit=isData?29*1024*1024:isGoogle?21*1024*1024:scriptIngest||(originalPath==='/apps/roi/api/script-report'&&session?.role==='admin')?8*1024*1024:64000;
        for await(const chunk of req){size+=chunk.length;if(size>limit){res.writeHead(413).end();return;}chunks.push(chunk);}raw=Buffer.concat(chunks).toString();
      }
      const request=new Request(url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:raw}:{})});
      if(isFinance)return send(await financeAPI(request));
      if(isGrupos)return send(await gruposAPI(request));
      if(isUsers)return send(users?await users.api(request,session,{catalog:roiAPI.userCatalog,campaigns:roiAPI.userCampaigns}):authJSON({error:'Persistência indisponível.'},503));
      if(scriptIngest)return send(await roiAPI.receiveScriptBatch(request,scriptAccount));
      if(isROI)return send(await roiAPI(request,session));
      if(isGoogle)return send(await googleAPI(request));
      if(url.pathname==='/api/activate'){
        if(req.method!=='POST'||!sameOrigin(request)||!storage||authSettings(env))return send(authJSON({error:'Ativação indisponível.'},403));
        let data;try{data=JSON.parse(raw);}catch{return send(authJSON({error:'Dados inválidos.'},400));}
        const a=Buffer.from(String(data.token||'')),b=Buffer.from(env.SETUP_TOKEN||'');
        if(b.length!==64||a.length!==b.length||!timingSafeEqual(a,b))return send(authJSON({error:'Link inválido.'},403));
        if(typeof data.email!=='string'||data.email.length>254||!data.email.includes('@'))return send(authJSON({error:'Informe um e-mail válido.'},400));
        let hash;try{hash=await hashPassword(data.password);}catch(e){return send(authJSON({error:e.message},400));}
        const admin={ADMIN_EMAIL:data.email.trim().toLowerCase(),ADMIN_PASSWORD_HASH:hash};
        const saved=await storage.store('config').setJSON('administrator',admin,{onlyIfNew:true});
        if(!saved.modified)return send(authJSON({error:'O acesso já foi configurado.'},409));
        Object.assign(env,admin);delete env.SETUP_TOKEN;
        return send(authJSON({ok:true}));
      }
      if(isData){
        if(/^\/api\/data\/batches(?:\/|$)/.test(url.pathname))return send(await batchAPI.api(request));
        const brandRoute=/^\/api\/data\/(?:brands|logos)(?:\/|$)/.test(url.pathname)||/^\/api\/data\/images\/[^/]+\/(?:branding|branded)$/.test(url.pathname);
        return send(await (brandRoute?brandsAPI.api(request):url.pathname.startsWith('/api/data/cop')?copyAPI(request):dataAPI(request,storage)));
      }
      if(['/api/login','/.netlify/functions/login'].includes(url.pathname))return send(await login(request,authStore,{env,ip:req.socket.remoteAddress}));
      if(['/api/logout','/.netlify/functions/logout'].includes(url.pathname))return send(await logout(request,authStore));
      if(['/api/session','/.netlify/functions/session'].includes(url.pathname))return send(await sessionStatus(request,authStore,env));
      if(['/.netlify/functions/job','/.netlify/functions/generate-background'].includes(url.pathname)){
        const denied=await requireSession(request,authStore,env);
        if(denied){
          return send(denied);
        }
        if(url.pathname.endsWith('/job'))return send(await serveJob(request,jobStore));
        if(req.method!=='POST')return send(authJSON({error:'Método não permitido.'},405));
        if(!sameOrigin(request))return send(authJSON({error:'Origem não permitida.'},403));
        let input;try{const data=JSON.parse(raw);if(storage)data.apiKey=(await storage.keys())[data.provider]||data.apiKey;input=validate(data);input.branding=brandsAPI?brandsAPI.validateBranding(data.branding):null;}catch(e){return send(authJSON({error:e.message},400));}
        if(activeJobs>=2)return send(authJSON({error:'Há gerações em andamento. Aguarde a conclusão.'},429));
        let outputStore=jobStore;
        if(storage){
          const promptName=typeof input.promptName==='string'?input.promptName.trim().slice(0,200):undefined;
          const meta={theme:String(input.theme||'Criativo').slice(0,3000),prompt:input.prompt,promptName:promptName||undefined,model:input.model,provider:input.provider,w:input.width,h:input.height,jobToken:input.token,created:Date.now(),branding:input.branding};
          outputStore={...jobStore,async set(key,value,options){
            const match=key.match(/\/image-(\d+)$/);
            if(match){const index=Number(match[1]);const b=Buffer.from(value);const mime=b[0]===137?'image/png':b.toString('ascii',0,4)==='RIFF'?'image/webp':'image/jpeg';storage.addImage({...meta,id:`${input.token}-${index}`,index},mime,b);return {modified:true};}
            return jobStore.set(key,value,options);
          }};
        }
        const releaseBranding=brandsAPI?.retainBranding(input.branding)||(()=>{});
        send(new Response(null,{status:202}));
        activeJobs++;
        runJob(input,outputStore,generate).catch(()=>console.error('Falha na execução da geração.')).finally(()=>{activeJobs--;releaseBranding();});
        return;
      }
      if(originalPath.startsWith('/apps/financas/')){
        const asset=originalPath.slice('/apps/financas/'.length);
        if(!financeAssets.has(asset))return send(authJSON({error:'Não encontrado.'},404));
        return send(new Response(await readFile(new URL('./apps/financas/public/'+asset,import.meta.url)),{headers:{'Content-Type':asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'}}));
      }
      if(originalPath.startsWith('/apps/grupos/')){
        const asset=originalPath.slice('/apps/grupos/'.length);
        if(!gruposAssets.has(asset))return send(authJSON({error:'Não encontrado.'},404));
        return send(new Response(await readFile(new URL('./apps/grupos/public/'+asset,import.meta.url)),{headers:{'Content-Type':asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'}}));
      }
      if(originalPath.startsWith('/apps/roi/')){
        const asset=originalPath.slice('/apps/roi/'.length);if(!new Set(['app.js','adgroup-revenue.js','campaign-bell.js','health.js','source-selector.js','style.css','script-report.js','push.js','whatsapp.js','automations.js','imports.js','campaign-report.js','campaign-quick-roi.js','campaign-updates.js','campaign-bidding.js','campaign-changes.js','campaign-pricing.js','campaign-analysis.js','placements.js','placement-grid.js','roi-grid.js','budget-editor.js','cpa-editor.js','recent-changes.js','gam-metrics.js','ads-metrics.js','payments.js','report-period.js','sticky-report.js','brand.svg']).has(asset))return send(authJSON({error:'Não encontrado.'},404));
        return send(new Response(await readFile(new URL('./apps/roi/public/'+asset,import.meta.url)),{headers:{'Content-Type':asset.endsWith('.svg')?'image/svg+xml':asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'}}));
      }
      if(originalPath.startsWith('/apps/google-ads/')){
        const asset=originalPath.slice('/apps/google-ads/'.length);
        if(!googleAssets.has(asset))return send(authJSON({error:'Não encontrado.'},404));
        return send(new Response(await readFile(new URL('./apps/google-ads/public/'+asset,import.meta.url)),{headers:{'Content-Type':asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'}}));
      }
      const asset=originalPath.startsWith('/apps/criativos/')?originalPath.slice('/apps/criativos/'.length):originalPath.slice(1);
      if(creativeAssets.has(asset))return send(new Response(await readFile(new URL('./apps/criativos/public/'+asset,import.meta.url)),{headers:{'Content-Type':asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'}}));
      const file=url.pathname==='/login'?'index.html':url.pathname.slice(1);
      if(!allowed.has(file)){res.writeHead(404).end('Not found');return;}
      res.writeHead(200,{'Content-Type':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.js')?'text/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(await readFile(new URL(`./public/${file}`,import.meta.url)));
    }catch{if(!res.headersSent)res.writeHead(500);res.end('Erro interno.');}
  });
  server.on('listening',()=>roiAPI?.startAuto());server.on('close',()=>roiAPI?.stopAuto());
  return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{process.loadEnvFile('.env');}catch(error){if(error.code!=='ENOENT')throw error;}
  const port=Number(process.env.PORT||8888);
  let options={};
  if(process.env.DATA_DIR){
    const {openStorage}=await import('./lib/persistent.mjs');
    const storage=openStorage(process.env.DATA_DIR,process.env.STORAGE_SECRET);
    const admin=await storage.store('config').get('administrator',{type:'json'});if(admin)Object.assign(process.env,admin);
    const authStore=storage.store('auth'),jobStore=storage.store('jobs');
    for(const row of storage.db.prepare("SELECT key,value FROM entries WHERE scope='jobs' AND key LIKE '%/job'").all()){
      const state=JSON.parse(Buffer.from(row.value).toString());if(state.status==='running')await jobStore.setJSON(row.key,{...state,status:'done',errors:[...(state.errors||[]),{index:state.images.length,message:'Servidor reiniciado. Confira o consumo antes de gerar novamente.'}]});
    }
    options={storage,authStore,jobStore};
  }
  createAppServer(options).listen(port,'127.0.0.1',()=>console.log(`AdStudio disponível em http://localhost:${port}`));
}
