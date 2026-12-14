export function quickCampaignChange({api,readOnly=false,onSaved=()=>{},onOpen=()=>{}}){
 const $=id=>document.getElementById(id),dialog=$('quick-change-dialog'),form=$('quick-change-form');
 let context=null,trigger=null,saving=false;
 const message=(text,error=false)=>{$('quick-change-message').textContent=text;$('quick-change-message').classList.toggle('negative',error);};
 function lock(value){saving=value;for(const control of form.elements)control.disabled=value;$('quick-change-close').disabled=value;}
 function close(){if(!saving)dialog.close();}
 function open(button){
  if(readOnly||saving||dialog.open)return;
  onOpen();trigger=button;context={account:button.dataset.noteAccount,campaign:button.dataset.noteCampaign,id:crypto.randomUUID().replaceAll('-','')};
  form.reset();$('quick-change-name').textContent=button.dataset.noteName;
  $('quick-change-date').value=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  message('');dialog.showModal();$('quick-change-description').focus();
 }
 $('quick-change-close').onclick=close;$('quick-change-cancel').onclick=close;
 dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
 dialog.addEventListener('close',()=>{context=null;const old=trigger;trigger=null;if(old?.isConnected)old.focus();});
 form.onsubmit=async event=>{
  event.preventDefault();if(readOnly||saving||!context||!form.reportValidity())return;
  const body={...context,type:'general',date:$('quick-change-date').value,description:$('quick-change-description').value};
  lock(true);message('Salvando…');
  try{await api('/campaign-changes',body);onSaved(body);lock(false);dialog.close();}
  catch(error){message(error.message,true);}
  finally{lock(false);}
 };
 return {bind(root){if(readOnly)return;root.querySelectorAll('[data-note-account]').forEach(button=>button.onclick=()=>open(button));}};
}

export function campaignChangePanel({api,onSaved=()=>{},onLoaded=()=>{}}){
 const $=id=>document.getElementById(id),panel=$('campaign-changes'),form=$('change-form');
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const newId=()=>crypto.randomUUID().replaceAll('-','');
 let context=null,key='',items=[],types=[],recordId=newId(),version=0,saving=false;
 function message(text,error=false){$('change-message').textContent=text;$('change-message').classList.toggle('negative',error);}
 function busy(value){saving=value;for(const control of form.elements)control.disabled=value;$('changes-list').querySelectorAll('button').forEach(b=>b.disabled=value);$('change-retry').disabled=value;}
 function reset(){form.reset();recordId=newId();$('change-date').value=today();$('change-save').textContent='Salvar registro';$('change-editor-title').textContent='Adicionar alteração';$('change-cancel').hidden=true;}
 function render(){
  $('changes-count').textContent=items.length;
  $('changes-list').innerHTML=items.length?items.map(item=>`<article class="change-entry"><div class="change-entry-top"><div><time datetime="${esc(item.date)}">${esc(item.date.split('-').reverse().join('/'))}</time><strong>${esc(types.find(t=>t.value===item.type)?.label||item.type)}</strong></div><div class="change-actions">${['google_ads','pricing_rule'].includes(item.source)?'<span class="change-origin">'+(item.source==='google_ads'?'Google Ads · pelo painel':'Regra de preço · pelo painel')+'</span>':`<button type="button" class="text-link" data-change-edit="${esc(item.id)}">Editar</button>`}</div></div><p>${esc(item.description)}</p></article>`).join(''):'<p class="changes-empty">Nenhuma alteração registrada nesta campanha.</p>';
  $('changes-list').querySelectorAll('[data-change-edit]').forEach(button=>button.onclick=()=>{const item=items.find(i=>i.id===button.dataset.changeEdit);if(!item||saving)return;recordId=item.id;$('change-type').value=item.type;$('change-date').value=item.date;$('change-description').value=item.description;$('change-save').textContent='Salvar edição';$('change-editor-title').textContent='Editar registro';$('change-cancel').hidden=false;$('change-editor').open=true;message('');$('change-type').focus();});
 }
 async function load(){
  const current=++version,scope={...context};message('Carregando histórico…');$('change-retry').hidden=true;busy(true);
  try{const data=await api('/campaign-changes?'+new URLSearchParams(scope));if(current!==version)return;items=data.items;types=data.types;$('change-type').innerHTML='<option value="">Selecione o tipo</option>'+types.map(t=>`<option value="${esc(t.value)}">${esc(t.label)}</option>`).join('');render();reset();message('');onLoaded({...scope,items,types});}
  catch(error){if(current===version){message(error.message,true);$('change-retry').hidden=false;}}
  finally{if(current===version)busy(false);}
 }
 $('change-retry').onclick=()=>void load();
 $('change-cancel').onclick=()=>{reset();$('change-editor').open=false;message('');};
 form.onsubmit=async event=>{
  event.preventDefault();if(saving||!context||!form.reportValidity())return;
  const current=version,body={...context,id:recordId,type:$('change-type').value,date:$('change-date').value,description:$('change-description').value};busy(true);message('Salvando…');
  try{const data=await api('/campaign-changes',body);if(current!==version)return;items=data.items;render();reset();$('change-editor').open=false;message('Registro salvo.');onSaved();onLoaded({...context,items,types});}
  catch(error){if(current===version)message(error.message,true);}
  finally{if(current===version)busy(false);}
 };
 return {refresh:()=>context?load():Promise.resolve(),show(scope){panel.hidden=!scope;const next=scope?scope.account+':'+scope.campaign:'';if(next===key)return;$('changes-disclosure').open=false;key=next;context=scope;version++;items=[];$('changes-list').textContent='';$('changes-count').textContent='0';$('change-editor').open=false;reset();message('');if(scope)void load();}};
}
