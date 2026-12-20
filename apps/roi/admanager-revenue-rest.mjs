import {AdsError} from '../google-ads/client.mjs';


const metrics={
 AD_EXCHANGE_IMPRESSIONS:'AD_EXCHANGE_LINE_ITEM_LEVEL_IMPRESSIONS',
 AD_EXCHANGE_REVENUE:'AD_EXCHANGE_LINE_ITEM_LEVEL_REVENUE',
 AD_EXCHANGE_CLICKS:'AD_EXCHANGE_LINE_ITEM_LEVEL_CLICKS',
 AD_EXCHANGE_AVERAGE_ECPM:'AD_EXCHANGE_LINE_ITEM_LEVEL_AVERAGE_ECPM',
 AD_EXCHANGE_CPC:'AD_EXCHANGE_COST_PER_CLICK',
 PROGRAMMATIC_RESPONSES_SERVED:'PROGRAMMATIC_RESPONSES_SERVED',
 PROGRAMMATIC_ELIGIBLE_AD_REQUESTS:'TOTAL_PROGRAMMATIC_ELIGIBLE_AD_REQUESTS'
};
const monetaryMetrics=new Set(['AD_EXCHANGE_REVENUE','AD_EXCHANGE_AVERAGE_ECPM','AD_EXCHANGE_CPC']);

export async function restCampaignRevenue({request,wait,network,start,end,key,mode='CUSTOM_CRITERIA',additionalKeys=[],criterionPrefix='utm_campaign=',resource,saveResource,progress}){
 const list=`networks/${network}/reports`;
 const reportPath=new RegExp(`^${list}/[0-9]+$`);
 const date=value=>{
  const [year,month,day]=value.split('-').map(Number);
  return {year,month,day};
 };
 const keys=[key,...additionalKeys];
 const custom=mode==='CUSTOM_DIMENSION';
 const dimensions=['DATE','TOP_PRIVATE_DOMAIN',...(custom?keys.map((_,i)=>'CUSTOM_DIMENSION_'+i+'_VALUE'):['KEY_VALUES_NAME'])];
 const reportDefinition={dimensions,...(custom?{customDimensionKeyIds:keys}:{}),metrics:Object.keys(metrics),reportType:'HISTORICAL',
  dateRange:{fixed:{startDate:date(start),endDate:date(end)}}};
 if(resource){
  if(!reportPath.test(resource))throw new AdsError('Identificador de relatório interativo inválido.');
  await request(resource,{method:'PATCH',query:{updateMask:'reportDefinition'},body:{name:resource,reportDefinition}});
 }else{
  const created=await request(list,{method:'POST',body:{displayName:'AK Workspace ROI - Receita GAM',visibility:'HIDDEN',reportDefinition}});
  resource=created.name;
  if(!reportPath.test(resource))throw new AdsError('Relatório interativo sem identificador válido.');
  saveResource(resource);
 }
 progress('Processando relatório interativo de receita…');
 let operation=await request(resource+':run',{method:'POST'});
 for(let attempt=0;!operation.done&&attempt<16;attempt++){
  if(!new RegExp(`^networks/${network}/operations/reports/runs/[a-zA-Z0-9_-]+$`).test(operation.name))throw new AdsError('Operação de relatório interativo inválida.');
  await wait(Math.min(5000*2**attempt,15000));
  operation=await request(operation.name);
 }
 if(!operation.done||operation.error)throw new AdsError('O GAM não concluiu o relatório interativo de receita.');
 const result=operation.response?.reportResult;
 if(typeof result!=='string'||!new RegExp(`^${resource}/results/[a-zA-Z0-9_-]+$`).test(result))throw new AdsError('Resultado de relatório interativo inválido.');

 const rows=[],seen=new Set();
 let pageToken;
 do{
  if(seen.has(pageToken)||seen.size>=100)throw new AdsError('Paginação incompleta no relatório interativo do GAM.');
  seen.add(pageToken);
  const page=await request(result+':fetchRows',{query:{pageSize:10000,...(pageToken?{pageToken}:{})}});
  for(const row of page.rows||[]){
   const [day,domain,criterion]=row.dimensionValues||[];
   const utm=criterion?.stringValue;
   if(!custom&&typeof utm!=='string')throw new AdsError('O relatório interativo não retornou os valores de UTM esperados.');
   if(!custom&&criterionPrefix&&!utm.startsWith(criterionPrefix))continue;
   const targeting={};
   if(custom){
    for(const [i,id] of keys.entries()){
     const cell=row.dimensionValues[i+2];
     if(!cell)throw new AdsError('Dimensão personalizada ausente no relatório do GAM.');
     targeting['Dimension.TOP_LEVEL_DIMENSION_KEY['+id+']_VALUE']=cell.stringValue??'';
    }
   }else targeting['Dimension.CUSTOM_CRITERIA']=utm;
   const dayText=String(day?.stringValue??day?.intValue??'').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
   const values=row.metricValueGroups?.[0]?.primaryValues;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(dayText)||dayText<start||dayText>end||typeof domain?.stringValue!=='string'||values?.length!==Object.keys(metrics).length)throw new AdsError('O relatório interativo retornou dados fora do formato esperado.');
   const fields=Object.entries(metrics).map(([metric,column],index)=>{
    const value=values[index];
    // Interactive reports return money as decimal currency. The existing CSV adapter expects micros.
    const amount=monetaryMetrics.has(metric)&&typeof value?.doubleValue==='number'
     ? Math.round(value.doubleValue*1e6)
     : value?.intValue??value?.doubleValue;
    return ['Column.'+column,amount];
   });
   if(fields.slice(0,2).some(([,value])=>value==null||!Number.isFinite(Number(value))))throw new AdsError('Receita ou impressões ausentes no relatório interativo do GAM.');
   rows.push({'Dimension.DATE':dayText,'Dimension.DOMAIN':domain.stringValue,...targeting,...Object.fromEntries(fields)});
  }
  pageToken=page.nextPageToken;
 }while(pageToken);
 return {rows,report_id:result,mode,key};
}
