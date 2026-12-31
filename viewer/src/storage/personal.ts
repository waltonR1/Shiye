import {ref} from 'vue'
export type Project={id:string,name:string}
export type Layout={projects:Project[], assignments:Record<string,string>, names:Record<string,string>, folded:string[], hidden:string[], sources:Record<string,string>}
export function savePersonal(key:string,value?:string){
 if(localStorage.getItem(key)===(value??null))return
 if(value===undefined)localStorage.removeItem(key)
 else localStorage.setItem(key,value)
 window.dispatchEvent(new Event('shiye-personal-change'))
}
const key='archive.layout.v1'
const empty=():Layout=>({projects:[],assignments:{},names:{},folded:[],hidden:[],sources:{}})
const safeId=(s:unknown)=>typeof s==='string'&&/^(?:[a-z][a-z0-9-]{0,39}\.)?[\w-]{1,160}$/.test(s)&&!(s in Object.prototype)
const nameOk=(s:unknown)=>typeof s==='string'&&!!s.trim()&&s.length<=180
function valid(x:Layout){
 return x&&Array.isArray(x.projects)&&x.projects.every(p=>safeId(p.id)&&nameOk(p.name))&&
 new Set(x.projects.map(p=>p.id)).size===x.projects.length&&[x.folded,x.hidden].every(a=>Array.isArray(a)&&a.every(safeId))&&
 [x.names,x.assignments,x.sources].every(o=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(safeId))&&
 Object.values(x.names).every(nameOk)&&Object.values(x.assignments).every(v=>v===''||x.projects.some(p=>p.id===v))&&Object.values(x.sources).every(safeId)
}
function read(){
 try{const x=JSON.parse(localStorage.getItem(key)||'null');if(valid(x))return x as Layout}catch{}
 return empty()
}
export const layout=ref(read())
export function change(fn:(x:Layout)=>void){
 const x=read()
 fn(x)
 if(!valid(x))throw Error('项目设置无效，请检查名称和项目。')
 savePersonal(key,JSON.stringify(x))
 layout.value=x
}
export function rememberSources(sources:Record<string,string>,projects:Project[]=[]){
 const pairs=Object.entries(sources).filter(([id,project])=>safeId(id)&&/^g-p-[a-f0-9-]{10,80}$/i.test(project))
 if(!pairs.length)return
 change(x=>{
  for(const [id,p] of pairs){
   if(Object.hasOwn(x.assignments,id)&&!Object.hasOwn(x.sources,id))continue
   x.sources[id]=p
   const existing=x.projects.find(v=>v.id===p)
   if(existing?.name==='项目 '+p.slice(-6)){
    const label=projects.find(v=>v.id===p)?.name
    if(nameOk(label))existing.name=label!
   }
   if(!existing){
    const label=projects.find(v=>v.id===p)?.name
    x.projects.push({id:p,name:nameOk(label)?label!:'项目 '+p.slice(-6)})
   }
  }
 })
}
export const localTitle=(e:{id:string,data:{title:string}})=>layout.value.names[e.id]||e.data.title
const reading='archive.read.v1/'
let timer:number|undefined, current='', epoch=0
export function remember(){
 clearTimeout(timer)
 if(!current)return
 const turns=document.querySelectorAll<HTMLElement>('.turn')
 if(!turns.length)return
 let a=0,b=turns.length-1
 while(a<b){const mid=(a+b)>>1;if(turns[mid].getBoundingClientRect().bottom<74)a=mid+1;else b=mid}
 const el=turns[a]
 try{savePersonal(reading+current,JSON.stringify({id:el.id,top:el.getBoundingClientRect().top,y:scrollY}))}catch{}
}
function scroll(){clearTimeout(timer);timer=window.setTimeout(remember,180)}
export function track(){
 history.scrollRestoration='manual'
 window.addEventListener('scroll',scroll,{passive:true})
 window.addEventListener('pagehide',remember)
 return ()=>{window.removeEventListener('scroll',scroll);window.removeEventListener('pagehide',remember);clearTimeout(timer)}
}
export function pauseReading(){remember();current='';epoch++}
export function resume(id:string,restore=true){
 const version=++epoch
 current=id
 if(!restore)return
 let pos:{id:string,top:number,y:number}|undefined
 try{pos=JSON.parse(localStorage.getItem(reading+id)||'null')}catch{}
 const el=pos?.id&&document.getElementById(pos.id)
 const align=()=>window.scrollTo({top:el&&pos&&Number.isFinite(pos.top)?scrollY+el.getBoundingClientRect().top-pos.top:pos?.y||0,behavior:'instant'})
 align()
 const y=scrollY
 Promise.all([document.fonts.ready,...Array.from(document.images,i=>i.decode().catch(()=>{}))]).then(()=>{
  if(version===epoch&&Math.abs(y-scrollY)<2)align()
 })
}
const allowed=(k:string)=>k===key||k==='archive.theme'||k==='archive.active'||/^archive\.(?:v2|branch\.v1|press\.v1|demo\.v1|read\.v1)\/.+$/.test(k)
export const snapshot=()=>Object.fromEntries(Object.keys(localStorage).filter(allowed).sort().map(k=>[k,localStorage.getItem(k)!]))
export async function checksum(data:unknown){
 const bytes=new TextEncoder().encode(JSON.stringify(data))
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function backup(){
 remember()
 const data=snapshot()
 const blob=new Blob([JSON.stringify({format:'shiye-local-v1',time:new Date().toISOString(),data,sha256:await checksum(data)})],{type:'application/json'})
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download='拾页-本地修改-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
export async function inspectBackup(file:File){
 const fail=Error('无法恢复，请检查备份格式和文件完整性。')
 if(file.size>32*1024*1024)throw fail
 const x=JSON.parse(await file.text(),(k,v)=>{if(['__proto__','constructor','prototype'].includes(k))throw fail;return v})
 if(x?.format!=='shiye-local-v1'||!x.data||typeof x.data!=='object'||Array.isArray(x.data)||await checksum(x.data)!==x.sha256)throw fail
 for(const [k,v] of Object.entries(x.data)){
  if(!allowed(k)||typeof v!=='string')throw fail
  if(k.startsWith('archive.branch.v1/')){
   const choices=JSON.parse(v)
   if(!Array.isArray(choices)||!choices.every(e=>Array.isArray(e)&&e.length===2&&e.every(id=>typeof id==='string')))throw fail
  }
  if(k===key&&!valid(JSON.parse(v)))throw fail
  if(k.startsWith(reading)||k.startsWith('archive.demo.')){
   const value=JSON.parse(v,(k,v)=>{if(['__proto__','constructor','prototype'].includes(k))throw fail;return v})
   if(!value||typeof value!=='object'||Array.isArray(value))throw fail
   if(k.startsWith(reading)&&(!value.id?.startsWith('message-')||!Number.isFinite(value.top)||!Number.isFinite(value.y)))throw fail
  }
 }
 return x.data as Record<string,string>
}
export function applyPersonal(data:Record<string,string>){
 pauseReading()
 const old=snapshot()
 const write=(items:Record<string,string>)=>{
  Object.keys(snapshot()).forEach(k=>localStorage.removeItem(k))
  for(const [k,v] of Object.entries(items))localStorage.setItem(k,v)
 }
 try{write(data)}catch(e){write(old);current=old['archive.active']||'';throw e}
 layout.value=read()
}
export function replaceBackup(data:Record<string,string>){
 applyPersonal(data)
 location.reload()
}