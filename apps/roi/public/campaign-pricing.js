export function campaignPricingPanel({api,readOnly=false,onSaved=()=>{}}){
 const $=id=>document.getElementById(id),panel=$('campaign-pricing'),form=$('pricing-form'),fields=$('pricing-fields');
 const blocks={content:'Content',interstitial:'Interstitial',reward:'Reward'};
 $('pricing-blocks').innerHTML=Object.entries(blocks).map(([key,label])=>`<div class="pricing-block"><h3>${label}</h3><label>Preço mínimo<input id="pricing-${key}-minimum" type="number" min="0" max="1000000000" step="any" inputmode="decimal" placeholder="Não informado" aria-label="Preço mínimo ${label}"></label><label>Moeda<select id="pricing-${key}-currency" aria-label="Moeda ${label}"><option value="BRL">BRL · R$</option><option value="USD">USD · US$</option><option value="EUR">EUR · €</option></select></label><label>PMR desejado (%)<input id="pricing-${key}-pmr" type="number" min="0" max="100" step="any" inputmode="decimal" placeholder="Opcional" aria-label="PMR desejado ${label}"></label></div>`).join('');
 $('pricing-save').hidden=readOnly;
 let context=null,key='',version=0,revision=null,busy=false;
 function message(text,error=false){$('pricing-message').textContent=text;$('pricing-message').classList.toggle('negative',error);}
 function lock(value){busy=value;fields.disabled=value||revision===null;$('pricing-save').disabled=value||revision===null||readOnly;$('pricing-reload').disabled=value;for(const input of $('pricing-blocks').querySelectorAll('input,select'))input.disabled=readOnly;}
 function fill(data){revision=data.revision;for(const name of Object.keys(blocks)){const rule=data.rules[name];$('pricing-'+name+'-minimum').value=rule?.minimum??'';$('pricing-'+name+'-pmr').value=rule?.pmr??'';$('pricing-'+name+'-currency').value=rule?.currency||'BRL';}$('pricing-updated').textContent=data.updated?'Última alteração: '+new Date(data.updated).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Nenhuma regra de preço informada.';}
 async function load(){
  if(!context||busy)return;const current=version;lock(true);message('Carregando regras…');
  try{const data=await api('/campaign-pricing?'+new URLSearchParams(context));if(current!==version)return;fill(data);message('');}
  catch(error){if(current===version)message(error.message,true);}
  finally{if(current===version){lock(false);$('pricing-reload').disabled=false;}}
 }
 $('pricing-reload').onclick=()=>void load();
 form.onsubmit=async event=>{
  event.preventDefault();if(readOnly||busy||!context||revision===null||!form.reportValidity())return;
  const rules={};for(const name of Object.keys(blocks)){
   const price=$('pricing-'+name+'-minimum').value,pmr=$('pricing-'+name+'-pmr').value;
   if(price===''&&pmr!==''){message('Informe o preço mínimo do bloco '+blocks[name]+' antes da meta de PMR.',true);$('pricing-'+name+'-minimum').focus();return;}
   rules[name]=price===''?null:{minimum:Number(price),currency:$('pricing-'+name+'-currency').value,pmr:pmr===''?null:Number(pmr)};
  }
  const current=version,scope={...context};lock(true);message('Salvando…');
  try{const data=await api('/campaign-pricing',{...scope,rules,revision});if(current!==version)return;fill(data);message(data.changed?'Regras salvas e registradas no histórico.':'Nenhuma mudança nas regras.');if(data.changed)await onSaved();}
  catch(error){if(current===version)message(error.message,true);}
  finally{if(current===version)lock(false);}
 };
 return {show(scope){panel.hidden=!scope;const next=scope?scope.account+':'+scope.campaign:'';if(next===key)return;key=next;context=scope;version++;revision=null;busy=false;form.reset();$('pricing-updated').textContent='';message('');fields.disabled=true;if(scope)void load();}};
}
