export function campaignBidding(row,currency,checkedAt){
 const c=row.campaign||{},portfolio=Boolean(c.biddingStrategy),scheme=portfolio?row.accessibleBiddingStrategy:c;
 const type=c.biddingStrategyType,raw=type==='MAXIMIZE_CONVERSIONS'?scheme?.maximizeConversions?.targetCpaMicros:type==='TARGET_CPA'?scheme?.targetCpa?.targetCpaMicros:null;
 const micros=Number(raw),target=Number.isSafeInteger(micros)&&micros>0?micros/1e6:null;
 return {type:type||null,target_cpa:target,currency,portfolio,checked_at:checkedAt};
}

export function latestCampaignBidding(rows){return rows.reduce((latest,row)=>row.bidding&&(!latest||row.bidding.checked_at>latest.checked_at)?row.bidding:latest,null);}

export function initialCpaStrategy(channel,type,portfolio){
 if(type!=='MAXIMIZE_CONVERSIONS')return null;
 if(channel==='SEARCH'||(channel==='PERFORMANCE_MAX'&&!portfolio))return 'MAXIMIZE_CONVERSIONS';
 if(!portfolio&&['DISPLAY','DEMAND_GEN'].includes(channel))return 'TARGET_CPA';
 return null;
}

export function campaignDetailCpa(bidding,channel,options){
 const active=cpaIndicator(bidding,{...options,valueOnly:true});
 if(active||options.readOnly||!initialCpaStrategy(channel,bidding?.type,bidding?.portfolio))return active;
 if(!/^\d{10}$/.test(options.account)||!/^\d{1,20}$/.test(options.campaign))return '';
 return `<button type="button" class="campaign-cpa-value" data-cpa-account="${options.account}" data-cpa-campaign="${options.campaign}" data-cpa-checked="" aria-haspopup="dialog" aria-controls="cpa-dialog">Definir CPA desejado</button>`;
}

export function cpaIndicator(bidding,{valueOnly=false,account,campaign,readOnly=false}={}){
 if(!['MAXIMIZE_CONVERSIONS','TARGET_CPA'].includes(bidding?.type)||!Number.isFinite(bidding.target_cpa)||bidding.target_cpa<=0||! /^[A-Z]{3}$/.test(bidding.currency||'')||!Number.isFinite(Date.parse(bidding.checked_at)))return '';
 const amount=new Intl.NumberFormat('pt-BR',{style:'currency',currency:bidding.currency,minimumFractionDigits:2,maximumFractionDigits:6}).format(bidding.target_cpa);
 const numericAmount=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:6}).format(bidding.target_cpa);
 const checked=new Date(bidding.checked_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
 const title=`CPA alvo: ${amount} · Meta da campanha${bidding.portfolio?' (portfólio)':''} · Consultado em ${checked}. Configuração observada na coleta; não representa o CPA realizado nem o histórico diário de lances.`;
 const esc=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const scope=/^\d{10}$/.test(account||'')&&/^\d{1,20}$/.test(campaign||'')?` data-cpa-account="${account}" data-cpa-campaign="${campaign}" data-cpa-checked="${esc(bidding.checked_at)}"`:'';
 const tag=scope&&!readOnly?'button':'span',attrs=scope&&!readOnly?' type="button" aria-haspopup="dialog" aria-controls="cpa-dialog"':'';
 if(scope)return `<${tag}${attrs}${scope} class="${valueOnly?'campaign-cpa-value':'campaign-cpa-indicator'}" title="${esc(title)}" aria-label="${esc(title+(readOnly?'':' Clique para alterar o CPA alvo.'))}">${valueOnly?'CPA: '+esc(amount):esc(numericAmount)}</${tag}>`;
 return valueOnly?`<span class="campaign-cpa-value" tabindex="0" title="${esc(title)}" aria-label="${esc(title)}">CPA: ${esc(amount)}</span>`:`<button type="button" class="campaign-cpa-indicator" title="${esc(title)}" aria-label="${esc(title)}">${esc(numericAmount)}</button>`;
}
