import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {createAdManager} from '../apps/roi/admanager.mjs';
import {restCampaignRevenue} from '../apps/roi/admanager-revenue-rest.mjs';

test('REST preserves placement criteria and the order of paired custom dimensions',async()=>{
 const resource='networks/1234/reports/77',day='2026-12-19';
 const content='utm_content=24234641474_202027390506_guiadin.com';
 for(const custom of [false,true]){
  const report=await restCampaignRevenue({network:'1234',key:'10',resource,start:day,end:day,
   mode:custom?'CUSTOM_DIMENSION':'CUSTOM_CRITERIA',additionalKeys:custom?['11']:[],
   criterionPrefix:null,progress:()=>{},request:async(path,options)=>{
    if(path===resource){
     const definition=options.body.reportDefinition;
     assert.deepEqual(definition.dimensions.slice(2),custom?['CUSTOM_DIMENSION_0_VALUE','CUSTOM_DIMENSION_1_VALUE']:['KEY_VALUES_NAME']);
     assert.deepEqual(definition.customDimensionKeyIds,custom?['10','11']:undefined);
     return {};
    }
    if(path===resource+':run')return {done:true,response:{reportResult:resource+'/results/1'}};
    assert.equal(path,resource+'/results/1:fetchRows');
    const values=[day,'example.com',...(custom?['broadcast','ps_aiweb']:[content])];
    return {rows:[{dimensionValues:values.map(stringValue=>({stringValue})),
     metricValueGroups:[{primaryValues:[{intValue:'4'},{doubleValue:1.75},{intValue:'2'},{doubleValue:1},{doubleValue:1},{intValue:'3'},{intValue:'5'}]}]}]};
   }});
  const [row]=report.rows;
  assert.equal(row['Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE'],1750000);
  if(custom){
   assert.equal(row['Dimension.TOP_LEVEL_DIMENSION_KEY[10]_VALUE'],'broadcast');
   assert.equal(row['Dimension.TOP_LEVEL_DIMENSION_KEY[11]_VALUE'],'ps_aiweb');
  }else assert.equal(row['Dimension.CUSTOM_CRITERIA'],content);
 }
});

test('GAM custom dimension requests follow the SOAP schema order through report download',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'roi-report-')),file=join(directory,'credential.json');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 await writeFile(file,JSON.stringify({type:'service_account',client_email:'test@example.iam.gserviceaccount.com',
  private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://oauth2.googleapis.com/token'}));
 let downloadStatus=200;
 let jobs=0;
 const csv='Dimension.DATE,Dimension.DOMAIN\n2026-11-17,example.com\n';
 const fetcher=async(url,options)=>{
  if(String(url)==='https://oauth2.googleapis.com/token')return Response.json({access_token:'mock',expires_in:3600});
  if(String(url)==='https://storage.googleapis.com/roi-test/report'){
   if(downloadStatus===403)return new Response('<Error><Code>AccessDenied</Code><Details>Request has expired. Private URL parameters here.</Details></Error>',{status:403});
   return new Response(csv);
  }
  const prefix='https://admanager.googleapis.com/v1/networks/1234/reports';
  if(String(url)===prefix){
   assert.deepEqual(JSON.parse(options.body).reportDefinition.dimensions,['DATE','TOP_PRIVATE_DOMAIN','KEY_VALUES_NAME']);
   return Response.json({name:'networks/1234/reports/44'});
  }
  const operation='networks/1234/operations/reports/runs/55';
  if(String(url)===prefix+'/44:run')return Response.json({name:operation});
  if(String(url)==='https://admanager.googleapis.com/v1/'+operation)return Response.json({done:true,response:{reportResult:'networks/1234/reports/44/results/1'}});
  if(String(url)===prefix+'/44/results/1:fetchRows?pageSize=10000')return Response.json({rows:[{
   dimensionValues:[{intValue:'20261117'},{stringValue:'example.com'},{stringValue:'utm_campaign=123'}],
   metricValueGroups:[{primaryValues:[{intValue:'100'},{doubleValue:3.01},{intValue:'10'},
    {doubleValue:30.1},{doubleValue:0.301},{intValue:'200'},{intValue:'400'}]}]
  }]});
  const method=options.headers.SOAPAction;
  let value;
  if(method==='runReportJob'){
   jobs++;
   const xml=options.body;
   if(xml.includes('<dimensions>CUSTOM_DIMENSION</dimensions>')){
    assert.match(xml,/<customDimensionKeyIds>1<\/customDimensionKeyIds><customDimensionKeyIds>2<\/customDimensionKeyIds><startDate>/);
    assert.ok(xml.indexOf('<customDimensionKeyIds>')<xml.indexOf('<dateRangeType>'));
   }
   value='<id>55</id>';
  }else if(method==='getReportJobStatus')value='COMPLETED';
  else if(method==='getReportDownloadUrlWithOptions')value='https://storage.googleapis.com/roi-test/report';
  else throw Error('Unexpected SOAP request');
  return new Response(`<Envelope><Body><${method}Response><rval>${value}</rval></${method}Response></Body></Envelope>`);
 };
 try{
  const client=createAdManager({env:{GOOGLE_AD_MANAGER_CREDENTIALS_FILE:file},fetcher,wait:async()=>{}});
  const report=await client.report('1234',{start:'2026-11-17',end:'2026-11-17',key:'1',additionalKeys:['2']});
  assert.equal(report.report_id,'55');
  assert.equal(report.rows[0]['Dimension.DOMAIN'],'example.com');
  downloadStatus=403;
  await assert.rejects(client.report('1234',{start:'2026-11-17',end:'2026-11-17',key:'1',additionalKeys:['2']}),{
   message:'Falha ao baixar relatório do Ad Manager (HTTP 403 em storage.googleapis.com · AccessDenied · link expirado).'
  });
  let resource;
  const recovered=await client.report('1234',{start:'2026-11-17',end:'2026-11-17',key:'1',mode:'CUSTOM_CRITERIA',restRecovery:{saveResource:value=>{resource=value;}}});
  assert.equal(resource,'networks/1234/reports/44');
  assert.equal(recovered.rows[0]['Dimension.CUSTOM_CRITERIA'],'utm_campaign=123');
  assert.equal(recovered.rows[0]['Column.AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE'],3010000);
  assert.equal(recovered.rows[0]['Column.AD_EXCHANGE_COST_PER_CLICK'],301000);
  assert.equal(jobs,3);
 }finally{
  assert.ok(resolve(directory).startsWith(resolve(tmpdir())+sep));
  await rm(directory,{recursive:true,force:true});
 }
});
