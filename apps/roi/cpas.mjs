import {randomBytes,createHash} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {initialCpaStrategy} from './public/campaign-bidding.js';
import {today} from './fx.mjs';
const fail=(message,status=400)=>{throw new AdsError(message,{status});};
const stamp=()=>new Date().toISOString(),id=()=>randomBytes(16).toString('hex');
export function cpaAmount(current,mode,value){
 if(typeof value!=='string'||!/^\d+(?:[.,]\d{1,6})?$/.test(value))fail('Informe um valor positivo com até seis casas decimais.');
 const n=Number(value.replace(',','.'));if(!Number.isFinite(n)||n<=0)fail('Informe um valor positivo.');
 if(mode!=='amount')fail('Tipo de ajuste inválido.');
 const next=Math.round(n*1e6);
 if(!Number.isSafeInteger(next)||next<=0||next>1e12)fail('O novo CPA alvo deve ser positivo e até 1.000.000 na moeda da conta.');
 if(next===Number(current))fail('O novo CPA alvo é igual ao atual.');return String(next);
}
export function createCPAs(db,google,{accountFor}){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_cpa_operations(id TEXT PRIMARY KEY,account TEXT NOT NULL,resource TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL,finished TEXT,error TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS roi_cpa_operation_lock ON roi_cpa_operations(account,resource) WHERE status IN ('CHECKING','SENDING','UNKNOWN');`);
 db.exec(`CREATE TABLE IF NOT EXISTS roi_campaign_cpas(account TEXT NOT NULL,campaign TEXT NOT NULL,data TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(account,campaign));
`);
 db.prepare("UPDATE roi_cpa_operations SET status='FAILED',error='Conferência interrompida antes do envio.' WHERE status='CHECKING'").run();
 db.prepare("UPDATE roi_cpa_operations SET status='UNKNOWN',error='Envio interrompido. Confira o CPA alvo no Google Ads antes de tentar novamente.' WHERE status='SENDING'").run();
 const saveValues=data=>{const checked_at=stamp();for(const c of data.campaigns)db.prepare('INSERT OR REPLACE INTO roi_campaign_cpas VALUES (?,?,?,?)').run(data.account,c.id,JSON.stringify({type:data.next?(data.nextType??data.type):data.type,target_cpa:data.next||data.micros?Number(data.next??data.micros)/1e6:null,currency:data.currency,portfolio:data.shared,checked_at}),checked_at);};
 const listing=accounts=>db.prepare('SELECT account,campaign,data FROM roi_campaign_cpas').all().filter(r=>accounts.includes(r.account)).map(r=>({account:r.account,campaign:r.campaign,bidding:JSON.parse(r.data)}));
 const get=operation=>{if(typeof operation!=='string'||!/^[a-f0-9]{32}$/.test(operation))fail('Operação inválida.');const row=db.prepare('SELECT * FROM roi_cpa_operations WHERE id=?').get(operation);if(!row)fail('Operação não encontrada.',404);return {...row,data:JSON.parse(row.data)};};
 const activeJobs=()=>db.prepare("SELECT count(*) AS n FROM roi_cpa_operations WHERE status IN ('CHECKING','SENDING')").get().n;
 async function read(account,campaign){
  if(typeof campaign!=='string'||!/^\d{1,20}$/.test(campaign))fail('Campanha inválida.');const a=await accountFor(account);
  const rows=await google.search(a.id,`SELECT campaign.id, campaign.name, campaign.status, campaign.resource_name, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign.bidding_strategy, campaign.maximize_conversions.target_cpa_micros, campaign.target_cpa.target_cpa_micros, customer.currency_code FROM campaign WHERE campaign.id = ${campaign} AND campaign.status != 'REMOVED'`,a.mcc);
  const row=rows.find(r=>String(r.campaign?.id)===campaign),c=row?.campaign;if(!c)fail('Campanha indisponível.',404);
  const type=c.biddingStrategyType;if(!['MAXIMIZE_CONVERSIONS','TARGET_CPA'].includes(type))fail('Esta estratégia não possui CPA alvo editável.');
  const currency=row.customer?.currencyCode||a.currency;if(!/^[A-Z]{3}$/.test(currency||''))fail('Moeda da conta indisponível.',502);
  const shared=Boolean(c.biddingStrategy);let resource=c.resourceName,scheme=c,campaigns=[{id:campaign,name:c.name,status:c.status}];
  if(shared){
   resource=c.biddingStrategy;
   if(!new RegExp('^customers/'+a.id+'/biddingStrategies/\\d+$').test(resource))fail('Esta estratégia é compartilhada por outra conta ou MCC. Altere o CPA na conta proprietária pelo Google Ads.');
   const strategies=await google.search(a.id,`SELECT bidding_strategy.resource_name, bidding_strategy.type, bidding_strategy.maximize_conversions.target_cpa_micros, bidding_strategy.target_cpa.target_cpa_micros FROM bidding_strategy WHERE bidding_strategy.resource_name = '${resource}'`,a.mcc);
   scheme=strategies.find(r=>r.biddingStrategy?.resourceName===resource)?.biddingStrategy;
   if(!scheme||scheme.type!==type)fail('Não foi possível confirmar a estratégia compartilhada.',409);
   const members=await google.search(a.id,`SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.bidding_strategy = '${resource}' AND campaign.status != 'REMOVED'`,a.mcc);
   campaigns=members.map(r=>({id:String(r.campaign.id),name:r.campaign.name,status:r.campaign.status})).sort((x,y)=>x.id.localeCompare(y.id));
  }else if(resource!==`customers/${a.id}/campaigns/${campaign}`)fail('Recurso da campanha inválido.',502);
  if(!campaigns.some(c=>c.id===campaign)||campaigns.some(c=>!/^\d{1,20}$/.test(c.id)))fail('Não foi possível confirmar as campanhas vinculadas.',502);
  const raw=type==='TARGET_CPA'?scheme.targetCpa?.targetCpaMicros:scheme.maximizeConversions?.targetCpaMicros;
  const micros=raw==null||raw==='0'||raw===0?null:String(raw);
  const nextType=micros===null?initialCpaStrategy(c.advertisingChannelType,type,shared):type;
  if(!nextType||(micros!==null&&(!/^\d+$/.test(micros)||!Number.isSafeInteger(Number(micros))||Number(micros)<=0)))fail('Esta campanha não possui CPA alvo ativo.');
  const blocked=db.prepare("SELECT status FROM roi_cpa_operations WHERE account=? AND resource=? AND status IN ('CHECKING','SENDING','UNKNOWN')").get(a.id,resource);
  const data={account:a.id,campaign,name:c.name,currency,resource,type,nextType,micros,campaigns,shared,blocked:blocked?.status||null};saveValues(data);return data;
 }
 const operations=data=>[{[data.shared?'biddingStrategyOperation':'campaignOperation']:{update:{resourceName:data.resource,[(data.nextType??data.type)==='TARGET_CPA'?'targetCpa':'maximizeConversions']:{targetCpaMicros:data.next}},updateMask:((data.nextType??data.type)==='TARGET_CPA'?'target_cpa':'maximize_conversions')+'.target_cpa_micros'}}];
 function publicOperation(row){return {id:row.id,status:row.status,...row.data,error:row.error};}
 async function preview(body){
  const current=await read(body.account,body.campaign);if(current.blocked)fail('Há uma alteração em andamento ou com resultado incerto neste CPA alvo. Confira o Google Ads.',409);
  if(body.expected!==current.micros)fail('O CPA alvo mudou desde a abertura. Reabra o ajuste para usar o valor atual.',409);
  const data={...current,next:cpaAmount(current.micros,body.mode,body.value),mode:body.mode,value:body.value},a=await accountFor(current.account);
  try{await google.mutate(a.id,operations(data),{mcc:a.mcc,validateOnly:true});}catch{fail('O Google Ads não validou o CPA alvo. Confira o valor e as permissões da conta.',422);}
  const operation=id(),created=stamp();db.prepare("INSERT INTO roi_cpa_operations VALUES (?,?,?,'PREVIEW',?,?,NULL,NULL)").run(operation,current.account,current.resource,JSON.stringify(data),created);return publicOperation(get(operation));
 }
 async function apply(body){
  const original=get(body.id),a=await accountFor(original.account);if(original.status==='DONE')return publicOperation(original);if(original.status!=='PREVIEW')fail(original.error||'Esta operação já foi enviada. Consulte o resultado antes de repetir.',409);
  if(Date.now()-Date.parse(original.created)>10*60000)fail('A confirmação expirou. Reabra o ajuste para consultar o CPA alvo atual.',409);
  if(original.data.shared&&body.confirmShared!==true)fail('Confirme o CPA alvo compartilhado e todas as campanhas afetadas.');
  try{const locked=db.prepare("UPDATE roi_cpa_operations SET status='CHECKING' WHERE id=? AND status='PREVIEW'").run(original.id);if(!locked.changes)fail('Operação já em andamento.',409);}catch{fail('Já existe uma alteração em andamento ou pendente para este CPA alvo.',409);}
  const data=original.data;let current;
  try{current=await read(data.account,data.campaign);if(current.resource!==data.resource||current.micros!==data.micros||current.type!==data.type||current.nextType!==(data.nextType??data.type)||current.currency!==data.currency||JSON.stringify(current.campaigns)!==JSON.stringify(data.campaigns))fail('O CPA alvo ou as campanhas vinculadas mudaram. Reabra o ajuste para revisar.',409);}
  catch(error){db.prepare("UPDATE roi_cpa_operations SET status='FAILED',error=?,finished=? WHERE id=?").run('A conferência anterior ao envio falhou. Nenhuma alteração foi enviada.',stamp(),original.id);throw error;}
  db.prepare("UPDATE roi_cpa_operations SET status='SENDING' WHERE id=?").run(original.id);
  let response;try{response=await google.mutate(a.id,operations(data),{mcc:a.mcc,validateOnly:false});}
  catch(error){const definite=error instanceof AdsError&&error.definite;db.prepare('UPDATE roi_cpa_operations SET status=?,error=?,finished=? WHERE id=?').run(definite?'FAILED':'UNKNOWN',definite?'O Google Ads recusou a alteração.':'Resultado incerto. Confira o CPA alvo no Google Ads; o painel bloqueou novos envios para evitar repetição.',stamp(),original.id);throw new AdsError(get(original.id).error,{status:definite?422:409});}
  if(response?.mutateOperationResponses?.[0]?.[data.shared?'biddingStrategyResult':'campaignResult']?.resourceName!==data.resource){db.prepare("UPDATE roi_cpa_operations SET status='UNKNOWN',error='Resposta sem confirmação do CPA alvo. Confira o Google Ads antes de repetir.',finished=? WHERE id=?").run(stamp(),original.id);throw new AdsError(get(original.id).error,{status:409});}
  const format=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:data.currency,maximumFractionDigits:6}).format(Number(n)/1e6),description=data.micros===null?`CPA desejado ativado pelo painel: ${format(data.next)}.${data.nextType!==data.type?' Estratégia alterada de Maximizar conversões para CPA desejado.':''}${data.shared?' Estratégia compartilhada com '+data.campaigns.length+' campanhas.':''}`:`CPA alvo alterado pelo painel: ${format(data.micros)} → ${format(data.next)}.${data.shared?' Estratégia compartilhada com '+data.campaigns.length+' campanhas.':''}`;
  db.exec('BEGIN IMMEDIATE');try{
   for(const c of data.campaigns){const noteId=createHash('sha256').update(original.id+':'+c.id).digest('hex').slice(0,32);db.prepare('INSERT INTO roi_campaign_changes(id,account,campaign,date,type,description,created,updated,source,cpa_operation) VALUES (?,?,?,?,?,?,?,?,?,?)').run(noteId,data.account,c.id,today(),data.micros===null?'cpa_activation':Number(data.next)>Number(data.micros)?'cpa_increase':'cpa_decrease',description,stamp(),stamp(),'google_ads',original.id);}
   saveValues(data);db.prepare("UPDATE roi_cpa_operations SET status='DONE',finished=? WHERE id=?").run(stamp(),original.id);db.exec('COMMIT');
  }catch{db.exec('ROLLBACK');db.prepare("UPDATE roi_cpa_operations SET status='UNKNOWN',error='O Google confirmou a alteração, mas o histórico precisa de revisão. Não repita o envio.' WHERE id=?").run(original.id);fail(get(original.id).error,409);}
  return publicOperation(get(original.id));
 }
 return {read,listing,preview,apply,status:async operation=>{const row=get(operation);await accountFor(row.account);return publicOperation(row);},activeJobs};
}
