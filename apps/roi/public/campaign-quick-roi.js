import {cpaIndicator} from './campaign-bidding.js';
export function campaignQuickROI({api,money,pct,onOpen,showBudget,recentUI,readOnly=false}){
 const card=document.createElement('div');
 card.id='campaign-quick-roi';
 card.className='recent-changes-card campaign-quick-roi';
 card.setAttribute('popover','manual');
 card.setAttribute('role','dialog');
 card.setAttribute('aria-labelledby','campaign-quick-roi-title');
 card.innerHTML='<div class="recent-changes-heading"><h2 id="campaign-quick-roi-title">ROI dos últimos 7 dias</h2><button type="button" aria-label="Fechar prévia de ROI">×</button></div><p class="recent-changes-name"></p><div class="quick-roi-campaign-id"><span>ID: <span class="quick-roi-id-value"></span></span><button type="button" class="quick-roi-copy-id" aria-label="Copiar ID da campanha" title="Copiar ID da campanha">⧉</button><span class="quick-roi-budget">Orçamento <span data-budget-slot></span></span><span class="quick-roi-copy-status" role="status" aria-live="polite"></span></div><p class="quick-roi-message" role="status"></p><div class="quick-roi-table" hidden><table aria-label="ROI diário da campanha"><thead><tr><th scope="col" aria-sort="ascending">Data ↑</th><th scope="col">Custo</th><th scope="col">Receita</th><th scope="col">Lucro</th><th scope="col">ROI %</th><th scope="col" title="eCPM GAM bruto em reais">eCPM</th><th scope="col" title="Taxa de correspondência programática GAM">PMR</th><th scope="col" title="Taxa de conversão Google Ads">Conversão</th><th scope="col" title="Custo por conversão Google Ads">Custo/Conv</th></tr></thead><tbody></tbody></table></div>';
 document.body.append(card);
 const name=card.querySelector('.recent-changes-name'),message=card.querySelector('.quick-roi-message'),table=card.querySelector('.quick-roi-table'),body=card.querySelector('tbody');
 const campaignId=card.querySelector('.quick-roi-id-value'),copyButton=card.querySelector('.quick-roi-copy-id'),copyStatus=card.querySelector('.quick-roi-copy-status');
 copyButton.onclick=async()=>{
  const id=campaignId.textContent,request=version;if(!id)return;
  try{await navigator.clipboard.writeText(id);if(request===version)copyStatus.textContent='ID copiado';}
  catch{if(request!==version)return;const range=document.createRange();range.selectNodeContents(campaignId);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);copyStatus.textContent='Selecione e copie o ID manualmente.';}
 };
 let trigger=null,pinned=false,closeTimer,restoreFocus=false,version=0;
 function close(focus=false){
  clearTimeout(closeTimer);
  if(!trigger)return;
  const old=trigger;
  recentUI?.close();
  trigger=null;pinned=false;version++;
  old.setAttribute('aria-expanded','false');
  card.hidePopover();
  if(focus&&old.isConnected){restoreFocus=true;old.focus();restoreFocus=false;}
 }
 function position(){
  if(!trigger)return;
  const anchor=trigger.getBoundingClientRect(),width=card.offsetWidth,height=card.offsetHeight;
  if(!trigger.isConnected||anchor.bottom<0||anchor.top>innerHeight||anchor.right<0||anchor.left>innerWidth){close();return;}
  card.style.left=Math.max(8,Math.min(anchor.left,innerWidth-width-8))+'px';
  const below=anchor.bottom+6;
  card.style.top=Math.max(8,Math.min(below+height<=innerHeight-8?below:anchor.top-height-6,innerHeight-height-8))+'px';
 }
 function leave(){
  clearTimeout(closeTimer);
  closeTimer=setTimeout(()=>{if(!pinned&&!recentUI?.isOpen()&&!card.contains(document.activeElement))close();},250);
 }
 async function open(button,pin=false){
  clearTimeout(closeTimer);
  if(trigger===button){pinned=pinned||pin;return;}
  close();
  onOpen();
  trigger=button;pinned=pin;
  const request=++version,{quickRoiAccount:account,quickRoiCampaign:campaign,quickRoiName,quickRoiSite:site}=button.dataset;
  button.setAttribute('aria-expanded','true');
  name.textContent=quickRoiName;campaignId.textContent=campaign;copyStatus.textContent='';
  try{const badge=cpaIndicator(JSON.parse(button.dataset.quickRoiBidding||'null'),{valueOnly:true,account,campaign,readOnly});if(badge)name.insertAdjacentHTML('beforeend',badge);}catch{/* Missing or invalid bidding metadata leaves the badge hidden. */}
  showBudget(card.querySelector('[data-budget-slot]'),account,campaign);
  message.textContent='Carregando ROI…';
  table.hidden=true;body.replaceChildren();
  card.showPopover();position();
  try{
   const [roi,changes]=await Promise.allSettled([api('/campaign-quick-roi?'+new URLSearchParams({account,campaign,site})),api('/campaign-changes?'+new URLSearchParams({account,campaign}))]);
   if(roi.status==='rejected')throw roi.reason;
   const {days}=roi.value,changeData=changes.status==='fulfilled'?changes.value:null;
   if(request!==version)return;
   days.sort((a,b)=>a.date.localeCompare(b.date));
   for(const day of days){
    const row=body.insertRow();
    for(const [key,value] of Object.entries({date:day.date.split('-').reverse().slice(0,2).join('/'),cost:money(day.cost),revenue:money(day.revenue),profit:money(day.profit),roi:pct(day.roi),ecpm:money(day.ecpm),pmr:pct(day.pmr),conversion_rate:pct(day.conversion_rate),cost_per_conversion:money(day.cost_per_conversion)})){
     const cell=row.insertCell();
     cell.textContent=value;
     if(key==='date'&&changeData?.items.some(item=>item.date===day.date)){
      const button=document.createElement('button');button.type='button';button.className='campaign-info-button daily-change-button';button.textContent='i';
      Object.assign(button.dataset,{recentAccount:account,recentCampaign:campaign,recentDate:day.date,recentName:quickRoiName});
      button.setAttribute('aria-label','Alterações em '+day.date.split('-').reverse().join('/'));button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','recent-changes-card');cell.append(button);
     }
     if((key==='profit'||key==='roi')&&day[key]!=null)cell.className=day[key]<0?'negative':'positive';
    }
   }
   table.hidden=!days.length;
   message.textContent=days.length?(changeData?'':'Não foi possível carregar as alterações da campanha.'):'Sem dados da campanha nos últimos 7 dias.';
   if(changeData){recentUI?.seed({account,campaign,...changeData});recentUI?.bind();}
  }catch(error){
   if(request!==version)return;
   message.textContent=error.message;
  }
  position();
 }
 card.onpointerenter=()=>clearTimeout(closeTimer);
 card.onpointerleave=leave;
 card.onfocusout=event=>{if(!card.contains(event.relatedTarget)&&event.relatedTarget!==trigger)leave();};
 card.querySelector('button').onclick=()=>close(true);
 document.addEventListener('pointerdown',event=>{if(trigger&&!card.contains(event.target)&&!recentUI?.contains(event.target)&&!trigger.contains(event.target))close();});
 document.addEventListener('keydown',event=>{if(trigger&&event.key==='Escape'&&!event.defaultPrevented&&!recentUI?.isOpen()){event.preventDefault();close(true);}});
 document.addEventListener('scroll',position,true);
 addEventListener('resize',position);
 return {close,bind(root){
  root.querySelectorAll('[data-quick-roi-account]').forEach(button=>{
   button.onpointerenter=event=>{if(event.pointerType!=='touch')void open(button);};
   button.onpointerleave=leave;
   button.onfocus=()=>{if(!restoreFocus)void open(button);};
   button.onblur=leave;
   button.onclick=()=>{if(trigger===button&&pinned)close();else void open(button,true);};
  });
 }};
}
