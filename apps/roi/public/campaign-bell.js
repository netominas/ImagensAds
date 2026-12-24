import {evidenceText} from './health.js';

export function campaignBell(api){
 const button=document.getElementById('campaign-bell'),count=document.getElementById('campaign-unread');
 const dialog=document.getElementById('campaign-alert-dialog'),list=document.getElementById('campaign-alert-list');
 const status=document.getElementById('campaign-alert-status'),more=document.getElementById('campaign-alert-more');
 let offset=0,request=0;
 const date=v=>v.split('-').reverse().join('/');
 async function refresh(append=false){
  const version=++request,page=append?offset:0;
  try{
   const data=await api(dialog.open?'/health-alerts?offset='+page:'/health-alerts?count=1');
   if(version!==request)return;
   count.hidden=!data.unread;count.textContent=data.unread;
   button.setAttribute('aria-label','Alertas de campanhas · '+data.unread+' não lidos');
   if(!dialog.open)return;
   if(!append)list.replaceChildren();
   for(const item of data.items){
    const link=document.createElement('a');
    link.href='/apps/roi/?'+new URLSearchParams({account:item.account,campaign:item.campaign,site:item.site,start:item.start,end:item.end});
    const title=document.createElement('strong'),campaign=document.createElement('span'),detail=document.createElement('small');
    title.textContent=item.finding.title+' · '+(item.resolved?'Resolvido':item.was_read?'Lido':'Novo');
    campaign.textContent=item.name+' · '+item.site;
    detail.textContent=date(item.start)+' a '+date(item.end)+'\n'+evidenceText(item.finding);
    link.append(title,campaign,detail);
    link.onclick=async event=>{
     if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
     event.preventDefault();
     try{await api('/health-alerts/read',{id:item.id});location.assign(link.href);}
     catch(error){status.textContent=error.message;}
    };
    list.append(link);
   }
   offset=page+data.items.length;more.hidden=offset>=data.total;
   status.textContent=data.total?'':'Nenhum alerta de campanha.';
  }catch(error){if(version===request&&dialog.open)status.textContent=error.message;}
 }
 button.onclick=()=>{dialog.showModal();status.textContent='Consultando alertas…';void refresh();};
 more.onclick=()=>void refresh(true);
 void refresh();
 setInterval(()=>{if(!document.hidden&&!dialog.open)void refresh();},60000);
}
