import test from 'node:test';
import assert from 'node:assert/strict';
import {placementReport,adgroupRevenueReport} from '../apps/roi/placement-model.mjs';
import {placementGrid} from '../apps/roi/placement-grid.mjs';

const account='3523949327',campaign='24234641474',adgroup='202027390506',date='2026-12-06';
const scope={account,campaign,start:date,end:date,complete:true};
const cost=(placement,patch={})=>({account,campaign,adgroup,date,placement,type:'WEBSITE',cost:153.96,currency:'BRL',timezone:'America/Sao_Paulo',clicks:100,impressions:1000,...patch});
const revenue=(placement,patch={})=>({campaign,adgroup,date,utm:`${campaign}_${adgroup}_${placement}`.slice(0,40),revenue:190.64,currency:'BRL',network:'1',site:'cidadeinternet.com.br',timezone:'America/Sao_Paulo',impressions:1000,responses:500,eligible:1000,...patch});

test('cached truncated GAM content joins the complete Ads domain in group, placement and daily reports without changing facts',()=>{
 const ads=[cost('produzindodelicias.com')],revenues=[revenue('produzindodelicias.com')],before=JSON.stringify({ads,revenues});
 assert.equal(revenues[0].utm,'24234641474_202027390506_produzindodelic');
 const report=placementReport({...scope,ads,revenues});
 assert.equal(report.rows.length,1);const row=report.rows[0];
 assert.equal(row.placement,'produzindodelicias.com');assert.equal(row.gross_revenue,190.64);assert.ok(Math.abs(row.profit-36.68)<1e-9);assert.equal(row.status,'matched');
 const groups=adgroupRevenueReport({...scope,ads,revenues,groupTotals:ads,costComplete:true,gamComplete:true,placementComplete:true});
 assert.equal(groups.rows[0].placements[0].revenue,190.64);assert.equal(groups.rows[0].revenue,190.64);
 const grid=placementGrid({...scope,days:[{date,report}]});assert.equal(grid.rows[0].cells[0].revenue,190.64);
 assert.equal(JSON.stringify({ads,revenues}),before);
 const discounted=placementReport({...scope,ads,revenues,baseline:{deductions:{enabled:true,revenue_share_enabled:true,networks:{'1':5},tax_enabled:true,tax_percent:6,tax_base:'revenue'}}});
 assert.equal(discounted.rows[0].gross_revenue,190.64);assert.ok(Math.abs(discounted.rows[0].revenue-190.64*.95*.94)<1e-9);
 assert.equal(discounted.rows[0].placement_resolution,'truncated_unique');assert.deepEqual(discounted.rows[0].reported_placements,['produzindodelic']);
});

test('partial TLDs and subdomain prefixes join root placements, without duplicating cost or revenue',()=>{
 const ads=[cost('clickfinancas.com'),cost('guiadobeneficio.com.br')];
 const revenues=[revenue('clickfinancas.com'),revenue('br.guiadobeneficio.com.br'),revenue('www.guiadobeneficio.com.br')];
 const result=placementReport({...scope,ads,revenues});
 assert.equal(result.rows.length,2);assert.equal(result.rows.find(r=>r.placement==='clickfinancas.com').revenue,190.64);
 const row=result.rows.find(r=>r.placement==='guiadobeneficio.com.br');assert.equal(row.revenue,381.28);assert.equal(row.cost,153.96);
 assert.equal(result.coverage.tracked_revenue,571.92);
});

test('ambiguous truncated domains stay separate, including when a partial TLD happens to form a valid domain',()=>{
 for(const names of [['produzindodelicias.com','produzindodelicias.net'],['clickfinancas.com','clickfinancas.co']]){
  const result=placementReport({...scope,ads:names.map(p=>cost(p)),revenues:[revenue(names[0])]});
  assert.equal(result.rows.filter(r=>r.comparable).length,0);assert.equal(result.rows.filter(r=>r.revenue!=null).length,1);
  assert.equal(result.rows.find(r=>r.revenue!=null).cost,null);assert.equal(result.coverage.tracked_revenue,190.64);
 }
});

test('truncation matching respects campaign, account, date and ad group; short or untruncated prefixes cannot match',()=>{
 for(const patch of [{account:'other'},{campaign:'other'},{date:'2026-12-05'},{adgroup:'999'},{type:'YOUTUBE_CHANNEL'}]){
  const result=placementReport({...scope,ads:[cost('produzindodelicias.com',patch)],revenues:[revenue('produzindodelicias.com')]});
  assert.equal(result.rows.some(r=>r.comparable),false);
 }
 const result=placementReport({...scope,ads:[cost('produzindodelicias.com')],revenues:[revenue('produzindodelicias.com',{utm:`${campaign}_${adgroup}_produz`})]});assert.equal(result.rows.some(r=>r.comparable),false);
 const groups=placementReport({...scope,ads:[cost('produzindodelicias.com'),cost('produzindodelicias.net',{adgroup:'999'})],revenues:[revenue('produzindodelicias.com')]});
 assert.equal(groups.rows.find(r=>r.placement==='produzindodelicias.com').revenue,190.64);assert.equal(groups.rows.find(r=>r.placement==='produzindodelicias.net').revenue,null);
});

test('legacy campaign-placement UTMs remain supported when the 40-character prefix has one domain',()=>{
 const placement='averylongpublisherdomainexample.com',utm=`${campaign}_${placement}`.slice(0,40);
 const result=placementReport({...scope,ads:[cost(placement)],revenues:[revenue(placement,{utm})]});
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].placement,placement);assert.equal(result.rows[0].revenue,190.64);
});
