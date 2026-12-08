import {randomBytes} from 'node:crypto';
import {AdsError} from '../google-ads/client.mjs';
import {dateRange} from './admanager.mjs';
import {today} from './fx.mjs';
import {daysBetween} from './warehouse.mjs';

const datasets=new Set(['roi','placements','push','whatsapp']);
export function createManualImports(db,{catalog,execute,isBusy=()=>false,clock=()=>Date.now()}){
 db.exec(`CREATE TABLE IF NOT EXISTS roi_manual_imports(id TEXT PRIMARY KEY,created TEXT NOT NULL,finished TEXT,status TEXT NOT NULL,actor TEXT NOT NULL,selection TEXT NOT NULL,tasks TEXT NOT NULL,parent TEXT);`);
 for(const row of db.prepare("SELECT id,tasks FROM roi_manual_imports WHERE status='running'").all()){
  const tasks=JSON.parse(row.tasks).map(t=>['queued','running'].includes(t.status)?{...t,status:'interrupted',error:'Importação interrompida pelo reinício. Repita as pendências manualmente.'}:t);
  db.prepare("UPDATE roi_manual_imports SET status='partial',finished=?,tasks=? WHERE id=?").run(new Date(clock()).toISOString(),JSON.stringify(tasks),row.id);
 }
 let active=null,stopped=false,pending=null;
 const stamp=()=>new Date(clock()).toISOString();
 function get(id){if(typeof id!=='string'||!id)throw new AdsError('Importação inválida.',{status:400});const row=db.prepare('SELECT * FROM roi_manual_imports WHERE id=?').get(id);if(!row)throw new AdsError('Importação não encontrada.',{status:404});const tasks=JSON.parse(row.tasks);return {...row,selection:JSON.parse(row.selection),tasks,completed:tasks.filter(t=>!['queued','running'].includes(t.status)).length,failed:tasks.filter(t=>['error','interrupted'].includes(t.status)).length};}
 const history=()=>db.prepare('SELECT id FROM roi_manual_imports ORDER BY created DESC,rowid DESC LIMIT 20').all().map(r=>{const {tasks,...job}=get(r.id);return {...job,total:tasks.length};});
 function preview(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new AdsError('Informe as fontes e o período da importação.',{status:400});
  dateRange(input.start,input.end);if(input.end>today())throw new AdsError('A data final não pode estar no futuro.',{status:400});
  const data=catalog(),selection={start:input.start,end:input.end};
  for(const [key,available]of [['accounts',data.accounts],['networks',data.networks]]){const values=input[key];if(!Array.isArray(values)||values.length>120||new Set(values).size!==values.length||values.some(v=>typeof v!=='string'||!(key==='accounts'?/^\d{10}$/:/^\d{1,20}$/).test(v)||!available.some(a=>a.id===v)))throw new AdsError('Selecione fontes disponíveis.',{status:400});selection[key]=[...values];}
  if(!selection.accounts.length&&!selection.networks.length)throw new AdsError('Selecione pelo menos uma conta Google Ads ou rede GAM.',{status:400});
  if(!Array.isArray(input.datasets)||!input.datasets.length||new Set(input.datasets).size!==input.datasets.length||input.datasets.some(d=>!datasets.has(d)))throw new AdsError('Selecione os relatórios que deseja importar.',{status:400});selection.datasets=[...input.datasets];
  const days=daysBetween(input.start,input.end),tasks=[];
  for(let i=0;i<days.length;i+=7){const start=days[i],end=days[Math.min(i+6,days.length-1)];
   for(const account of data.accounts.filter(a=>selection.accounts.includes(a.id)))for(const dataset of selection.datasets.filter(d=>['roi','placements'].includes(d)))tasks.push({kind:dataset==='roi'?'ads-roi':'ads-placements',source:account.id,name:account.name||account.id,start,end,status:'queued'});
   for(const network of data.networks.filter(n=>selection.networks.includes(n.id)))for(const dataset of selection.datasets)tasks.push({kind:'gam-'+dataset,source:network.id,name:network.name||network.id,start,end,status:'queued'});
  }
  if(!tasks.length)throw new AdsError('As fontes selecionadas não fornecem os relatórios marcados.',{status:400});
  tasks.push({kind:'fx',source:'BRL',name:'Cotação diária',start:input.start,end:input.end,status:'queued'});
  if(tasks.length>5000)throw new AdsError('Selecione menos fontes ou um período menor por importação.',{status:400});
  return {selection,tasks};
 }
 function persist(id,tasks,status='running',finished=null){db.prepare('UPDATE roi_manual_imports SET tasks=?,status=?,finished=? WHERE id=?').run(JSON.stringify(tasks),status,finished,id);}
 async function run(id,tasks){try{
  for(const task of tasks){if(stopped||active?.cancel){for(const t of tasks)if(t.status==='queued')t.status='cancelled';break;}task.status='running';task.started=stamp();persist(id,tasks);
   try{await execute(task);task.status='done';task.error=null;}catch(error){task.status='error';task.error=error instanceof AdsError?error.message:'Não foi possível importar este lote. Dados anteriores preservados.';}
   task.finished=stamp();persist(id,tasks);
  }
  persist(id,tasks,tasks.some(t=>t.status==='cancelled')?'cancelled':tasks.some(t=>t.status==='error')?'partial':'done',stamp());
 }finally{active=null;}}
 function start(input,actor='administrator',parent=null){
  if(stopped)throw new AdsError('Serviço em encerramento.',{status:503});if(active||isBusy())throw new AdsError('Há outra coleta em andamento. Aguarde sua conclusão.',{status:409});
  let selection,tasks;if(parent){const prior=get(parent);selection=prior.selection;tasks=prior.tasks.filter(t=>['error','interrupted'].includes(t.status)).map(({kind,source,name,start,end})=>({kind,source,name,start,end,status:'queued'}));if(!tasks.length)throw new AdsError('Esta importação não tem lotes com falha.',{status:400});}else({selection,tasks}=preview(input));
  const id=randomBytes(16).toString('hex');db.prepare('INSERT INTO roi_manual_imports VALUES (?,?,NULL,?,?,?,?,?)').run(id,stamp(),'running',actor,JSON.stringify(selection),JSON.stringify(tasks),parent);active={id,cancel:false};pending=run(id,tasks);void pending;return get(id);
 }
 return {preview,start,get,history,activeJobs:()=>active?1:0,cancel(id){if(active?.id!==id)throw new AdsError('Esta importação não está em andamento.',{status:409});active.cancel=true;return {message:'Cancelamento solicitado. O lote atual terminará antes de parar.'};},wait:()=>pending,stop(){stopped=true;}};
}
