import {createHash,randomBytes} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {today} from './fx.mjs';
import {shiftDay} from './warehouse.mjs';
import {healthDefaults,validateHealthRules,effectiveHealthRules,healthLeaf} from './health-rules.mjs';
import {generateHealth} from './health-provider.mjs';
import {textModels} from '../criativos/public/copy-core.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const defaults=()=>({revision:0,provider:'openai',models:{openai:textModels.openai,claude:''},excludeRecentDays:1,maxCampaigns:500,maxOutputTokens:6000,instructions:'',rules:healthDefaults(),overrides:[]});
export function createCampaignHealth(storage,{context,report,changes,generate=generateHealth,day=today,clock=()=>new Date()}={}){
 const db=storage.db;let active=false,stopped=false;
 db.exec(`CREATE TABLE IF NOT EXISTS roi_health_config(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS roi_health_runs(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,status TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,input TEXT NOT NULL,result TEXT,progress TEXT NOT NULL,error TEXT,created TEXT NOT NULL,finished TEXT);
 CREATE INDEX IF NOT EXISTS roi_health_fingerprint ON roi_health_runs(fingerprint,created);`);
 db.prepare("UPDATE roi_health_runs SET status='error',error='Análise interrompida pelo reinício. Resultados concluídos foram preservados. Uma nova tentativa deve ser manual.',finished=? WHERE status='running'").run(clock().toISOString());
 const settings=()=>{const row=db.prepare('SELECT data FROM roi_health_config WHERE id=1').get();return row?JSON.parse(row.data):defaults();};
 async function configuration(){const c=settings(),keys=await storage.keys();return {...c,configured:{openai:Boolean(keys['roi-health-openai']||keys.openai),claude:Boolean(keys['roi-health-claude'])}};}
 async function save(body){
  const current=settings();if(body.revision!==current.revision)throw new AdsError('As configurações mudaram. Recarregue antes de salvar.',{status:409});
  if(!['openai','claude'].includes(body.provider)||!body.models||Object.keys(body.models).some(k=>!['openai','claude'].includes(k))||['openai','claude'].some(k=>typeof body.models[k]!=='string'||body.models[k].length>100||body.models[k]&&!/^[a-zA-Z0-9._-]+$/.test(body.models[k]))||!Number.isInteger(body.excludeRecentDays)||body.excludeRecentDays<1||body.excludeRecentDays>7||!Number.isInteger(body.maxCampaigns)||body.maxCampaigns<1||body.maxCampaigns>2000||!Number.isInteger(body.maxOutputTokens)||body.maxOutputTokens<1000||body.maxOutputTokens>16000||typeof body.instructions!=='string'||body.instructions.length>4000||!Array.isArray(body.overrides)||body.overrides.length>100)throw new AdsError('Confira modelo, limites e configurações da análise.',{status:400});
  const accounts=context().catalog.accounts,seen=new Set(),overrides=body.overrides.map(o=>{if(!accounts.some(a=>a.id===o.account)||typeof o.site!=='string'||o.site.length>253||o.site&&!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(o.site)||seen.has(o.account+'|'+o.site))throw new AdsError('Confira as exceções por conta e site.',{status:400});seen.add(o.account+'|'+o.site);return {account:o.account,site:o.site,rules:validateHealthRules(o.rules)};});
  const next={provider:body.provider,models:{openai:body.models.openai,claude:body.models.claude},excludeRecentDays:body.excludeRecentDays,maxCampaigns:body.maxCampaigns,maxOutputTokens:body.maxOutputTokens,instructions:body.instructions,rules:validateHealthRules(body.rules),overrides,revision:current.revision+1};
  if(body.keys){if(typeof body.keys!=='object'||Array.isArray(body.keys)||Object.entries(body.keys).some(([k,v])=>!['openai','claude'].includes(k)||typeof v!=='string'||v&&(v.length<10||v.length>1024||/[\r\n]/.test(v))))throw new AdsError('Confira a chave de API.',{status:400});const keys=await storage.keys();if(settings().revision!==current.revision)throw new AdsError('Configuração alterada em outra sessão.',{status:409});for(const [provider,key]of Object.entries(body.keys)){if(key)keys['roi-health-'+provider]=key;else delete keys['roi-health-'+provider];}await storage.saveKeys(keys);}
  db.prepare('INSERT OR REPLACE INTO roi_health_config VALUES(1,?)').run(JSON.stringify(next));return configuration();
 }
 function prepare(body={},forBell=false){
  const c=settings(),ctx=context(),end=body.end||shiftDay(day(),-c.excludeRecentDays);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(end)||Number.isNaN(Date.parse(end+'T12:00:00Z'))||new Date(end+'T12:00:00Z').toISOString().slice(0,10)!==end||end>shiftDay(day(),-c.excludeRecentDays)||end<shiftDay(day(),-365))throw new AdsError('Escolha uma data final válida, respeitando os dias recentes excluídos.',{status:400});
  const account=body.account||'',site=body.site||'';if(account&&!ctx.scope.accounts.includes(account)||typeof site!=='string'||site.length>253)throw new AdsError('Conta ou site indisponível nas fontes selecionadas.',{status:400});
  if(!ctx.scope.accounts.length||!ctx.scope.networks.length)throw new AdsError('Configure as contas e redes nas fontes do ROI.',{status:409});
  const lookback=Math.max(14,c.rules.lossDays,...c.overrides.map(o=>o.rules.lossDays)),historyStart=shiftDay(end,-lookback+1),start=shiftDay(end,-6),baselineStart=shiftDay(end,-13);
  const result=report({...ctx.scope,start:historyStart,end}),rows=[];
  for(const row of result.rows){if(account&&row.account!==account||site&&(row.site||'Sem site identificado')!==site)continue;
   const hasActivity=(row.cost_original||[]).some(f=>f.date>=start&&f.date<=end&&f.amount>0)||(row.revenue_original||[]).some(f=>f.date>=start&&f.date<=end&&f.amount>0);if(!hasActivity)continue;
   const rules=effectiveHealthRules(c,row.account,row.site),stale=result.sources.some(s=>(s.kind==='gam'||s.id===row.account)&&s.stale),leaf=healthLeaf(row,result,historyStart,end,rules,stale);
   if(forBell){rows.push({account:row.account,campaign:row.campaign,site:row.site||'Sem site identificado',name:row.name,rules,evaluable:leaf.evaluable,findings:leaf.findings});continue;}
   const history=changes(row.account,row.campaign).filter(change=>change.date>=baselineStart&&change.date<=end).slice(0,10).map(({date,type,description})=>({date,type,description:String(description||'').slice(0,1500)}));
   rows.push({id:hash([row.account,row.campaign,row.site]).slice(0,24),account:row.account,account_name:row.account_name||ctx.catalog.accounts.find(a=>a.id===row.account)?.name||row.account,campaign:row.campaign,name:row.name,site:row.site||'Sem site identificado',campaign_type:row.campaign_type||null,...leaf,rules,changes:history});
  }
  if(forBell)return {rows,start,end};
  if(rows.length>c.maxCampaigns)throw new AdsError('O escopo contém '+rows.length+' campanhas/sites. Reduza o filtro ou aumente o limite nas configurações.',{status:400});
  rows.sort((a,b)=>({loss:0,attention:1,scale:2,insufficient:3,healthy:4}[a.status]-{loss:0,attention:1,scale:2,insufficient:3,healthy:4}[b.status])||(b.current.cost||0)-(a.current.cost||0));
  const summaries=field=>{const groups=new Map();for(const row of rows){const key=row[field];if(!groups.has(key))groups.set(key,{key,campaign_sites:0,comparable:0,cost:0,revenue:0,alerts:0});const g=groups.get(key);g.campaign_sites++;if(row.status!=='insufficient'){g.comparable++;g.cost+=row.current.cost;g.revenue+=row.current.revenue;}if(['loss','attention'].includes(row.status))g.alerts++;}return [...groups.values()].map(g=>({...g,cost:g.comparable?g.cost:null,revenue:g.comparable?g.revenue:null,profit:g.comparable?g.revenue-g.cost:null,roi:g.cost>0?(g.revenue-g.cost)/g.cost:null}));};
  const candidates=rows.filter(r=>r.status!=='insufficient'&&r.findings.length),snapshot={scope:{account,site,start,end,baseline_start:baselineStart,baseline_end:shiftDay(start,-1),history_start:historyStart},provider:c.provider,model:c.models[c.provider],rules_revision:c.revision,data_revision:ctx.revision,currency:'BRL',deductions:result.deductions,warnings:result.warnings,rows,accounts:summaries('account'),sites:summaries('site'),ai_campaigns:candidates.length,estimated_requests:Math.ceil(candidates.length/10),generated_at:clock().toISOString()};
  snapshot.fingerprint=hash({...snapshot,generated_at:undefined});return snapshot;
 }
 function get(id){if(!/^[a-f0-9]{32}$/.test(id||''))throw new AdsError('Análise inválida.',{status:400});const row=db.prepare('SELECT id,status,provider,model,result,progress,error,created,finished FROM roi_health_runs WHERE id=?').get(id);if(!row)throw new AdsError('Análise não encontrada.',{status:404});return {...row,result:row.result?JSON.parse(row.result):null};}
 const history=()=>db.prepare('SELECT id,status,provider,model,progress,error,created,finished FROM roi_health_runs ORDER BY rowid DESC LIMIT 30').all();
 async function launch(body){
  if(stopped)throw new AdsError('Serviço em encerramento.',{status:503});
  const snapshot=prepare(body);if(body.fingerprint!==snapshot.fingerprint)throw new AdsError('Os dados ou as regras mudaram. Atualize a prévia antes de gerar.',{status:409});
  const prior=db.prepare('SELECT id,status FROM roi_health_runs WHERE fingerprint=? ORDER BY rowid DESC LIMIT 1').get(snapshot.fingerprint);
  if(prior&&['done','running'].includes(prior.status))return get(prior.id);
  if(prior&&body.retry!==prior.id)throw new AdsError('A tentativa anterior falhou. Use Tentar novamente para autorizar uma nova geração.',{status:409});
  if(active)throw new AdsError('Há uma análise de saúde em andamento.',{status:409});active=true;
  let apiKey;const c=settings();try{if(snapshot.ai_campaigns){const keys=await storage.keys();apiKey=keys['roi-health-'+c.provider]||(c.provider==='openai'?keys.openai:null);if(!apiKey||!snapshot.model)throw new AdsError('Configure chave e modelo do provedor antes de gerar a análise.',{status:400});}}catch(error){active=false;throw error;}
  const id=randomBytes(16).toString('hex'),result=structuredClone(snapshot);result.usage={requests:0,input_tokens:0,output_tokens:0};
  db.prepare("INSERT INTO roi_health_runs VALUES(?,?,'running',?,?,?,?,?,NULL,?,NULL)").run(id,snapshot.fingerprint,c.provider,snapshot.model,JSON.stringify(snapshot),JSON.stringify(result),'Preparando análise manual…',clock().toISOString());
  const targets=result.rows.filter(r=>r.status!=='insufficient'&&r.findings.length);
  void (async()=>{try{
   for(let offset=0;offset<targets.length;offset+=10){if(stopped)throw Error('Stopped');const batch=targets.slice(offset,offset+10);db.prepare('UPDATE roi_health_runs SET progress=? WHERE id=?').run('Analisando '+(offset+1)+'–'+Math.min(offset+10,targets.length)+' de '+targets.length+' campanhas/sites',id);
    const output=await generate({provider:c.provider,model:snapshot.model,apiKey,maxOutputTokens:c.maxOutputTokens,input:{scope:result.scope,deductions:result.deductions,business_instructions:c.instructions,items:batch}});
    if(!Array.isArray(output.items)||output.items.length!==batch.length||new Set(output.items.map(i=>i.id)).size!==batch.length||output.items.some(item=>!batch.some(r=>r.id===item.id)))throw Error('Invalid items');
    for(const row of batch)row.ai=output.items.find(item=>item.id===row.id);
    result.usage.requests++;result.usage.input_tokens+=output.usage?.input_tokens||0;result.usage.output_tokens+=output.usage?.output_tokens||0;
    db.prepare('UPDATE roi_health_runs SET result=? WHERE id=?').run(JSON.stringify(result),id);
   }
   db.prepare("UPDATE roi_health_runs SET status='done',progress='Concluído',result=?,finished=? WHERE id=?").run(JSON.stringify(result),clock().toISOString(),id);
  }catch{db.prepare("UPDATE roi_health_runs SET status='error',error='A IA não concluiu a análise. Confira chave, modelo e saldo. Lotes concluídos foram preservados. Não houve nova tentativa automática; tentar novamente pode consumir créditos.',finished=? WHERE id=?").run(clock().toISOString(),id);}finally{active=false;}})();
  return get(id);
 }
 return {settings,configuration,save,prepare,get,history,launch,activeJobs:()=>Number(active),stop(){stopped=true;}};
}
