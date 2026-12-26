import {randomBytes} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {today} from './fx.mjs';

export const changeTypes=[
 ['budget_increase','Aumento de orçamento'],['budget_decrease','Redução de orçamento'],
 ['cpa_activation','Ativação de CPA desejado'],['cpa_increase','Aumento de CPA'],['cpa_decrease','Redução de CPA'],
 ['roas','Alteração de ROAS'],['pricing','Regra de preço'],['landing_page','Alteração de landing page'],
 ['creative','Alteração de criativos'],['targeting','Alteração de segmentação'],['status','Status da campanha'],['general','Geral'],['other','Outra alteração']
].map(([value,label])=>({value,label}));

export function createCampaignChanges(db){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_campaign_changes (
  id TEXT PRIMARY KEY,account TEXT NOT NULL,campaign TEXT NOT NULL,date TEXT NOT NULL,type TEXT NOT NULL,
  description TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,deleted_at TEXT);
 CREATE INDEX IF NOT EXISTS roi_campaign_changes_scope ON roi_campaign_changes(account,campaign,date);`);
 const columns=new Set(db.prepare('PRAGMA table_info(roi_campaign_changes)').all().map(c=>c.name));if(!columns.has('source'))db.exec("ALTER TABLE roi_campaign_changes ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'");if(!columns.has('budget_operation'))db.exec('ALTER TABLE roi_campaign_changes ADD COLUMN budget_operation TEXT');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS roi_campaign_changes_operation ON roi_campaign_changes(budget_operation,account,campaign) WHERE budget_operation IS NOT NULL');
 if(!columns.has('cpa_operation'))db.exec('ALTER TABLE roi_campaign_changes ADD COLUMN cpa_operation TEXT');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS roi_campaign_changes_cpa_operation ON roi_campaign_changes(cpa_operation,account,campaign) WHERE cpa_operation IS NOT NULL');
 const invalid=message=>{throw new AdsError(message,{status:400});};
 function scope(account,campaign){if(typeof account!=='string'||typeof campaign!=='string'||!/^\d{10}$/.test(account)||!/^\d{1,20}$/.test(campaign))invalid('Conta ou campanha inválida.');return {account,campaign};}
 function list(account,campaign){scope(account,campaign);return db.prepare('SELECT id,account,campaign,date,type,description,created,updated,source,budget_operation FROM roi_campaign_changes WHERE account=? AND campaign=? AND deleted_at IS NULL ORDER BY date DESC,created DESC,id').all(account,campaign);}
 function recent(account,campaign,start,end){scope(account,campaign);return db.prepare('SELECT id,date,type,description,source FROM roi_campaign_changes WHERE account=? AND campaign=? AND deleted_at IS NULL AND date BETWEEN ? AND ? ORDER BY date DESC,created DESC,id').all(account,campaign,start,end);}
 function save(body){
  const {account,campaign}=scope(body.account,body.campaign),description=typeof body.description==='string'?body.description.trim():'';
  if(!changeTypes.some(t=>t.value===body.type))invalid('Selecione um tipo de alteração.');
  if(typeof body.date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(body.date)||!Number.isFinite(Date.parse(body.date+'T12:00:00Z'))||new Date(body.date+'T12:00:00Z').toISOString().slice(0,10)!==body.date)invalid('Informe uma data válida entre 2000 e 2099.');
  if(!description||description.length>4000)invalid('Preencha a descrição com até 4.000 caracteres.');
  const id=body.id??randomBytes(16).toString('hex');if(typeof id!=='string'||! /^[a-f0-9]{32}$/.test(id))invalid('Registro inválido.');
  const existing=db.prepare('SELECT account,campaign,deleted_at,source FROM roi_campaign_changes WHERE id=?').get(id),stamp=new Date().toISOString();
  if(existing){if(['google_ads','pricing_rule'].includes(existing.source))throw new AdsError('O registro automático é preservado para auditoria.',{status:403});if(existing.account!==account||existing.campaign!==campaign||existing.deleted_at)throw new AdsError('Registro não encontrado nesta campanha.',{status:404});db.prepare('UPDATE roi_campaign_changes SET date=?,type=?,description=?,updated=? WHERE id=?').run(body.date,body.type,description,stamp,id);}
  else db.prepare('INSERT INTO roi_campaign_changes(id,account,campaign,date,type,description,created,updated,deleted_at) VALUES (?,?,?,?,?,?,?,?,NULL)').run(id,account,campaign,body.date,body.type,description,stamp,stamp);
  return {id,items:list(account,campaign)};
 }
 function remove(body){const {account,campaign}=scope(body.account,body.campaign);if(typeof body.id!=='string'||!/^[a-f0-9]{32}$/.test(body.id))invalid('Registro inválido.');const row=db.prepare('SELECT source FROM roi_campaign_changes WHERE id=? AND account=? AND campaign=?').get(body.id,account,campaign);if(['google_ads','pricing_rule'].includes(row?.source))throw new AdsError('O registro automático é preservado para auditoria.',{status:403});const stamp=new Date().toISOString();const result=db.prepare('UPDATE roi_campaign_changes SET deleted_at=?,updated=? WHERE id=? AND account=? AND campaign=? AND deleted_at IS NULL').run(stamp,stamp,body.id,account,campaign);if(!result.changes)throw new AdsError('Registro não encontrado nesta campanha.',{status:404});return {items:list(account,campaign)};}
 return {scope,list,recent,save,remove};
}

export function createCampaignPricing(db,changes){
 db.exec('CREATE TABLE IF NOT EXISTS roi_campaign_pricing(account TEXT NOT NULL,campaign TEXT NOT NULL,rules TEXT NOT NULL,revision INTEGER NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(account,campaign))');
 const blocks={content:'Content',interstitial:'Interstitial',reward:'Reward'};
 function read(account,campaign){changes.scope(account,campaign);const row=db.prepare('SELECT rules,revision,updated FROM roi_campaign_pricing WHERE account=? AND campaign=?').get(account,campaign);return {account,campaign,rules:row?JSON.parse(row.rules):{content:null,interstitial:null,reward:null},revision:row?.revision||0,updated:row?.updated||null};}
 const describe=r=>r?new Intl.NumberFormat('pt-BR',{style:'currency',currency:r.currency,maximumFractionDigits:6}).format(r.minimum)+(r.pmr==null?' · sem meta de PMR':' · PMR desejado: '+new Intl.NumberFormat('pt-BR',{maximumFractionDigits:4}).format(r.pmr)+'%'):'Não informada';
 function save(body){
  changes.scope(body.account,body.campaign);const rules={};
  if(!body.rules||typeof body.rules!=='object'||Array.isArray(body.rules)||Object.keys(body.rules).some(k=>!Object.hasOwn(blocks,k)))throw new AdsError('Informe as regras de Content, Interstitial e Reward.',{status:400});
  for(const key of Object.keys(blocks)){
   const rule=body.rules[key];if(rule===null){rules[key]=null;continue;}
   if(!rule||!['BRL','USD','EUR'].includes(rule.currency)||typeof rule.minimum!=='number'||!Number.isFinite(rule.minimum)||rule.minimum<0||rule.minimum>1e9||rule.pmr!==null&&(typeof rule.pmr!=='number'||!Number.isFinite(rule.pmr)||rule.pmr<0||rule.pmr>100))throw new AdsError('Informe preço mínimo válido, moeda e PMR entre 0 e 100% (opcional) para '+blocks[key]+'.',{status:400});
   rules[key]={minimum:rule.minimum,currency:rule.currency,pmr:rule.pmr};
  }
  if(!Number.isInteger(body.revision)||body.revision<0)throw new AdsError('Recarregue a regra de preço antes de salvar.',{status:400});
  db.exec('BEGIN IMMEDIATE');try{
   const previous=read(body.account,body.campaign);
   if(body.revision!==previous.revision)throw new AdsError('A regra foi alterada em outra sessão. Recarregue o bloco antes de salvar.',{status:409});
   const changed=Object.keys(blocks).filter(k=>JSON.stringify(previous.rules[k])!==JSON.stringify(rules[k]));
   if(!changed.length){db.exec('COMMIT');return {...previous,changed:false};}
   const stamp=new Date().toISOString();
   db.prepare('INSERT INTO roi_campaign_pricing VALUES (?,?,?,?,?) ON CONFLICT(account,campaign) DO UPDATE SET rules=excluded.rules,revision=excluded.revision,updated=excluded.updated').run(body.account,body.campaign,JSON.stringify(rules),previous.revision+1,stamp);
   db.prepare('INSERT INTO roi_campaign_changes(id,account,campaign,date,type,description,created,updated,source) VALUES (?,?,?,?,?,?,?,?,?)').run(randomBytes(16).toString('hex'),body.account,body.campaign,today(),'pricing',changed.map(k=>blocks[k]+': '+describe(previous.rules[k])+' → '+describe(rules[k])).join('\n'),stamp,stamp,'pricing_rule');
   db.exec('COMMIT');return {...read(body.account,body.campaign),changed:true};
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {read,save};
}
