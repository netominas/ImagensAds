import {defaultBranding,logoPlacement} from './branding-core.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const base='/apps/criativos/api/data/';
const selectors=prefix=>`<label for="${prefix}-site">Site cadastrado</label><select id="${prefix}-site"></select><label for="${prefix}-logo">Versão da logo</label><select id="${prefix}-logo"></select><div class="brand-mini"><img id="${prefix}-preview" alt="Prévia da logo selecionada" hidden></div>`;
export function mountBrands(){
 document.head.insertAdjacentHTML('beforeend','<link rel="stylesheet" href="/apps/criativos/brands.css">');
 document.querySelector('nav').insertAdjacentHTML('beforeend','<button class="nav-item" data-page="brands"><span>◇</span> Marcas e logos</button>');
 document.querySelector('main').insertAdjacentHTML('beforeend',`<section id="page-brands" class="page" hidden><div class="page-heading"><div><div class="eyebrow">IDENTIDADE PARA SEUS CRIATIVOS</div><h1>Marcas e logos</h1><p>Cadastre seus sites e escolha a logo que deseja aplicar em cada imagem.</p></div></div><form id="brand-form" class="panel brand-form"><h2 id="brand-form-title">Cadastrar site</h2><div class="two-columns"><label>Nome do site<input id="brand-name" required maxlength="100" placeholder="Ex.: Meu Portal"></label><label>Domínio do site<input id="brand-site" required maxlength="300" placeholder="meuportal.com.br"></label></div><div class="brand-actions"><button id="brand-save" class="button primary">Salvar site</button><button id="brand-cancel" type="button" class="button light" hidden>Cancelar edição</button></div></form><p class="hint">Envie logos em PNG transparente, JPG ou WebP de até 5 MB. Cadastre versões claras e escuras para escolher conforme o fundo da imagem.</p><p id="brands-status" role="status"></p><div id="brand-list" class="brand-grid"></div></section>`);
 document.querySelector('.generate-footer').insertAdjacentHTML('beforebegin',`<fieldset id="generation-branding"><legend><span class="step">04</span> Identidade do site <span class="optional">opcional</span></legend><label class="checkbox-label"><input id="gen-brand-enabled" type="checkbox"> Adicionar logo ao criativo</label><div id="gen-brand-options" hidden>${selectors('gen-brand')}<p class="hint">A logo será aplicada após a geração, mantendo o original disponível. Você pode ajustar a posição no editor.</p></div><button id="manage-brands" type="button" class="text-button">Cadastrar sites e logos ↗</button><p id="gen-brand-note" class="hint" role="status"></p></fieldset>`);
 $('reset-crop').insertAdjacentHTML('afterend',`<section class="brand-crop"><h3>Logo do site</h3><label class="checkbox-label"><input id="crop-brand-enabled" type="checkbox"> Usar logo nesta imagem</label><div id="crop-brand-options" hidden>${selectors('crop-brand')}<label for="crop-brand-position">Posição da logo</label><select id="crop-brand-position"><option value="0,0">Superior esquerdo</option><option value="1,0">Superior direito</option><option value="0,1">Inferior esquerdo</option><option value="1,1">Inferior direito</option><option value="0.5,0.5">Centro</option></select><label for="crop-brand-size">Tamanho <span id="crop-brand-size-label"></span></label><input id="crop-brand-size" type="range" min="8" max="50" step="1" value="24"><label for="crop-brand-margin">Margem <span id="crop-brand-margin-label"></span></label><input id="crop-brand-margin" type="range" min="0" max="15" step="0.5" value="3.5"><label for="crop-brand-background">Fundo de apoio</label><select id="crop-brand-background"><option value="none">Sem fundo</option><option value="white">Branco</option><option value="black">Escuro</option></select></div><p id="crop-brand-note" class="hint" role="status"></p><button id="save-image-branding" type="button" class="button light">Salvar logo nesta imagem</button></section>`);
}
export async function initBrands({api,toast,page,onChange,onSave}){
 let brands=[],editing=null,available=false,cropLogo=null,cropLogoId=null,cropError='',loading=0;
 const guard=fn=>async(...args)=>{try{await fn(...args);}catch(e){toast(e.message);}};
 const findLogo=id=>brands.flatMap(b=>b.logos).find(l=>l.id===id);
 function fill(prefix,brandId,logoId){
  const site=$(prefix+'-site'),select=$(prefix+'-logo');
  const oldBrand=brandId||site.value,oldLogo=logoId||select.value;
  site.innerHTML=brands.map(b=>`<option value="${b.id}">${esc(b.name)} · ${esc(b.site)}</option>`).join('')||'<option value="">Cadastre um site</option>';
  if(brands.some(b=>b.id===oldBrand))site.value=oldBrand;
  const logos=brands.find(b=>b.id===site.value)?.logos||[];
  select.innerHTML=logos.map(l=>`<option value="${l.id}">${esc(l.name)}</option>`).join('')||'<option value="">Envie uma logo para este site</option>';
  if(logos.some(l=>l.id===oldLogo))select.value=oldLogo;
  const enabled=$(prefix+'-enabled').checked;site.disabled=!enabled;select.disabled=!enabled||!logos.length;
  $(prefix+'-options').hidden=!enabled;const img=$(prefix+'-preview');img.hidden=!enabled||!select.value;if(!img.hidden)img.src=base+'logos/'+select.value;
 }
 function generationChoice(){if(!$('gen-brand-enabled').checked)return null;const id=$('gen-brand-logo').value;if(!available||!findLogo(id))throw new Error('Cadastre um site com logo e selecione qual usar, ou desative a logo.');return {...defaultBranding,logoId:id};}
 function cropChoice(){if(!$('crop-brand-enabled').checked)return null;const id=$('crop-brand-logo').value;if(!findLogo(id))throw new Error('Selecione uma logo cadastrada ou desative a logo.');const [x,y]=$('crop-brand-position').value.split(',').map(Number);return {logoId:id,size:Number($('crop-brand-size').value)/100,margin:Number($('crop-brand-margin').value)/100,x,y,background:$('crop-brand-background').value};}
 function cropLabels(){$('crop-brand-size-label').textContent=$('crop-brand-size').value+'%';$('crop-brand-margin-label').textContent=$('crop-brand-margin').value+'%';}
 async function loadCropLogo(){
  const ticket=++loading;cropLogo=null;cropLogoId=null;cropError='';cropLabels();
  if(!$('crop-brand-enabled').checked){$('crop-brand-note').textContent='Logo desativada. O download usará apenas a imagem.';onChange();return;}
  const id=$('crop-brand-logo').value;
  if(!id){cropError='Selecione um site com uma logo cadastrada.';$('crop-brand-note').textContent=cropError;onChange();return;}
  $('crop-brand-note').textContent='Carregando logo…';onChange();
  const img=new Image();img.src=base+'logos/'+id;
  try{await img.decode();if(ticket!==loading)return;cropLogo=img;cropLogoId=id;$('crop-brand-note').textContent='A logo é aplicada por cima do recorte final.';}
  catch{if(ticket!==loading)return;cropError='Não foi possível carregar a logo. Selecione outra ou desative o uso da logo.';$('crop-brand-note').textContent=cropError;}
  onChange();
 }
 function paint(ctx,w,h){
  let choice;try{choice=cropChoice();}catch(e){return {ok:false,message:e.message};}if(!choice)return {ok:true};
  if(!cropLogo||cropLogoId!==choice.logoId)return {ok:false,message:cropError||'Aguarde o carregamento da logo.'};
  const r=logoPlacement(cropLogo.naturalWidth,cropLogo.naturalHeight,w,h,choice);
  if(choice.background!=='none'){ctx.fillStyle=choice.background==='white'?'#fff':'#111';ctx.fillRect(r.left,r.top,r.boxWidth,r.boxHeight);}
  ctx.drawImage(cropLogo,r.left+r.padding,r.top+r.padding,r.width,r.height);return {ok:true};
 }
 async function setCrop(item){
  const choice=item.branding;const row=choice&&findLogo(choice.logoId);$('crop-brand-enabled').checked=Boolean(choice);
  fill('crop-brand',row?.brandId,choice?.logoId);
  for(const key of ['size','margin'])$('crop-brand-'+key).value=(choice?.[key]??defaultBranding[key])*100;
  $('crop-brand-position').value=`${choice?.x??1},${choice?.y??1}`;$('crop-brand-background').value=choice?.background||'none';
  await loadCropLogo();
 }
 function resetForm(){editing=null;$('brand-form').reset();$('brand-form-title').textContent='Cadastrar site';$('brand-cancel').hidden=true;}
 function render(){
  $('brand-list').innerHTML=brands.map(b=>`<article class="panel brand-card"><div class="brand-title"><div><h2>${esc(b.name)}</h2><p>${esc(b.site)}</p></div><div><button class="text-button" data-brand-edit="${b.id}">Editar</button><button class="text-button" data-brand-delete="${b.id}">Excluir site</button></div></div><div class="logo-grid">${b.logos.map(l=>`<div class="logo-tile"><div class="logo-image"><img src="${base}logos/${l.id}" alt="${esc(l.name)}" loading="lazy"></div><strong>${esc(l.name)}</strong><small>${l.width} × ${l.height} px</small><div><a class="text-button" href="${base}logos/${l.id}?download=1">Baixar logo</a><button class="text-button" data-logo-delete="${l.id}">Excluir</button></div></div>`).join('')||'<p class="hint">Este site ainda não tem logos.</p>'}</div><label class="button light brand-upload">+ Enviar logo<input type="file" data-logo-upload="${b.id}" accept="image/png,image/jpeg,image/webp" hidden></label></article>`).join('')||'<div class="panel brand-empty"><h3>Comece cadastrando seu site.</h3><p>Depois, envie as logos para escolher na geração ou no editor.</p></div>';
  fill('gen-brand');fill('crop-brand');$('gen-brand-note').textContent=brands.some(b=>b.logos.length)?'Você escolhe se e qual logo usar em cada geração.':'Cadastre um site e envie sua logo em Marcas e logos.';
  document.querySelectorAll('[data-brand-edit]').forEach(b=>b.onclick=()=>{const item=brands.find(i=>i.id===b.dataset.brandEdit);editing=item.id;$('brand-name').value=item.name;$('brand-site').value=item.site;$('brand-form-title').textContent='Editar site';$('brand-cancel').hidden=false;$('brand-name').focus();});
  document.querySelectorAll('[data-brand-delete]').forEach(b=>b.onclick=guard(async()=>{if(!confirm('Excluir este site e suas logos? Logos usadas por imagens precisam ser removidas dessas imagens primeiro.'))return;await api('brands/'+b.dataset.brandDelete,'DELETE');if(editing===b.dataset.brandDelete)resetForm();await refresh();toast('Site excluído.');}));
  document.querySelectorAll('[data-logo-delete]').forEach(b=>b.onclick=guard(async()=>{if(!confirm('Excluir esta logo?'))return;await api('logos/'+b.dataset.logoDelete,'DELETE');await refresh();toast('Logo excluída.');}));
  document.querySelectorAll('[data-logo-upload]').forEach(input=>input.onchange=guard(async()=>{
   const file=input.files[0];if(!file)return;const brandId=input.dataset.logoUpload;
   try{if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)throw new Error('Envie PNG, JPG ou WebP de até 5 MB.');input.disabled=true;$('brands-status').textContent='Enviando logo…';
    const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(new Error('Não foi possível ler a logo.'));reader.readAsDataURL(file);});
    await api('logos','POST',{brandId,name:file.name.replace(/\.[^.]+$/,'').slice(0,100)||'Logo',mime:file.type,base64});await refresh();toast('Logo salva no servidor.');
   }finally{input.disabled=false;input.value='';$('brands-status').textContent='';}
  }));
 }
 async function refresh(){brands=await api('brands');available=true;render();}
 $('brand-form').onsubmit=guard(async e=>{e.preventDefault();$('brand-save').disabled=true;try{const result=await api(editing?'brands/'+editing:'brands',editing?'PUT':'POST',{name:$('brand-name').value.trim(),site:$('brand-site').value.trim()});resetForm();await refresh();$('gen-brand-site').value=result.id;fill('gen-brand');toast('Site salvo. Envie uma logo para começar.');}finally{$('brand-save').disabled=false;}});
 $('brand-cancel').onclick=resetForm;$('manage-brands').onclick=()=>page('brands');
 $('gen-brand-enabled').onchange=()=>fill('gen-brand');$('gen-brand-site').onchange=()=>fill('gen-brand');$('gen-brand-logo').onchange=()=>fill('gen-brand');
 for(const id of ['crop-brand-enabled','crop-brand-site','crop-brand-logo'])$(id).onchange=()=>{fill('crop-brand');void loadCropLogo();};
 for(const id of ['crop-brand-size','crop-brand-margin','crop-brand-position','crop-brand-background'])$(id).addEventListener('input',()=>{cropLabels();onChange();});
 $('save-image-branding').onclick=guard(async()=>{const choice=cropChoice();if(choice&&(!cropLogo||cropLogoId!==choice.logoId))throw new Error('Aguarde o carregamento da logo antes de salvar.');$('save-image-branding').disabled=true;try{await onSave(choice);toast('Logo salva nesta imagem. O arquivo original foi preservado.');}finally{$('save-image-branding').disabled=false;}});
 try{await refresh();}catch(e){$('brands-status').textContent='Não foi possível carregar as marcas. Recarregue a página para tentar novamente.';toast(e.message);}
 return {generationChoice,setCrop,paint,refresh};
}
