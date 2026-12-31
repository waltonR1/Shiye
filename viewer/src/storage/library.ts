import {messageText} from '../render/markdown.mjs'

type RecordEntry={id:string,data:any,revision?:string}
type SearchRow={id:string,role:string,text:string,alternate?:boolean}
let connection:ReturnType<typeof openStore>|undefined
export function libraryStore(){return connection??=openStore().catch(e=>{connection=undefined;throw e})}
function request<T>(r:IDBRequest<T>):Promise<T>{
 return new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)})
}
function finished(tx:IDBTransaction):Promise<void>{
 return new Promise((ok,fail)=>{tx.oncomplete=()=>ok();tx.onabort=()=>fail(tx.error||Error('会话已在其他窗口更新'))})
}
const range=(id:string,a=0,b=Number.MAX_SAFE_INTEGER)=>IDBKeyRange.bound([id,a],[id,b])
async function openStore(){
 const opening=indexedDB.open('offline-conversations',2)
 opening.onupgradeneeded=()=>{
  const db=opening.result
  if(!db.objectStoreNames.contains('conversations'))db.createObjectStore('conversations',{keyPath:'id'})
  for(const name of ['catalog','turns','search','info'])db.createObjectStore(name)
 }
 opening.onblocked=()=>window.dispatchEvent(new Event('archive-blocked'))
 const db=await request(opening)
 db.onversionchange=()=>{db.close();connection=undefined}
 const store=(name:string)=>db.transaction(name).objectStore(name)
 const read=()=>request(store('catalog').getAll())
 const summary=(id:string)=>request(store('catalog').get(id))
 const pendingSearch=new Map<string,Promise<SearchRow[]>>()
 function search(id:string){
  const pending=pendingSearch.get(id)
  if(pending)return pending
  const result=readSearch(id).finally(()=>pendingSearch.delete(id))
  pendingSearch.set(id,result)
  return result
 }
 const readSearch=async(id:string):Promise<SearchRow[]>=>{
  const head=await summary(id)
  if(!head||head.searchVersion===3||head.searchVersion===2&&!head.data.branches?.length)return request(store('search').get(id))
  // Lazily refresh old snapshot-only indexes. Keep original turns and revisions intact.
  const rows:SearchRow[]=[]
  for(let i=0;i<head.ids.length;i+=12){
   const part=await load(id,i,Math.min(i+12,head.ids.length),head.revision)
   for(const m of part.data.messages)rows.push({id:m.id,role:m.role,text:messageText(m)})
  }
  if(head.data.branches?.length>1)for(const m of (await info(id))?.hidden||[])rows.push({id:m.id,role:m.role,text:messageText(m),alternate:true})
  const tx=db.transaction(['catalog','search'],'readwrite'),done=finished(tx)
  const catalog=tx.objectStore('catalog'),r=catalog.get(id)
  r.onsuccess=()=>{
   if(r.result?.revision!==head.revision){tx.abort();return}
   tx.objectStore('search').put(rows,id)
   catalog.put({...r.result,searchVersion:3},id)
  }
  await done
  return rows
 }
 const info=(id:string)=>request(store('info').get(id))
 async function load(id:string,start=0,end=Number.MAX_SAFE_INTEGER,revision?:string):Promise<RecordEntry>{
  const tx=db.transaction(['catalog','turns','info'])
  const [head,messages,meta]=await Promise.all([
   request(tx.objectStore('catalog').get(id)),request(tx.objectStore('turns').getAll(range(id,start,end-1))),
   end===Number.MAX_SAFE_INTEGER?request(tx.objectStore('info').get(id)):undefined
  ])
  if(!head||(revision&&revision!==head.revision))throw Error('会话已变更，请重新打开')
  if(messages.length!==Math.min(head.ids.length,end)-start||messages.some((m,i)=>m.id!==head.ids[start+i]))throw Error('会话记录缺失，请从归档目录恢复')
  return {...head,data:{...head.data,...meta,messages}}
 }
 async function save(entry:RecordEntry,expected?:string,migration=false){
  const {id,data}=entry
  const {messages,...meta}=data
  const ids=messages.map((m:any)=>m.id)
  if(!ids.length||new Set(ids).size!==ids.length)throw Error('消息 ID 缺失或重复')
  const head={id,ids,searchVersion:3,revision:crypto.randomUUID(),data:{id,title:data.title,branches:data.branches,platform:data.platform??"chatgpt",sourceId:data.sourceId??id,modelVersion:data.modelVersion,schemaVersion:data.schemaVersion,
    messages:[],projectId:data.projectId,point:data.point?{key:data.point.key}:undefined,health:data.health}}
  const rows=[...messages,...data.hidden||[]].map((m:any,i:number)=>({id:m.id,role:m.role,text:messageText(m),alternate:i>=messages.length}))
  const tx=db.transaction(['catalog','turns','search','info','conversations'],'readwrite')
  const done=finished(tx)
  const catalog=tx.objectStore('catalog')
  const r=catalog.get(id)
  r.onsuccess=()=>{
   if(migration&&r.result)return
   if(!migration&&r.result?.revision!==expected){tx.abort();return}
   const turns=tx.objectStore('turns')
   turns.delete(range(id))
   messages.forEach((m:any,i:number)=>turns.put(m,[id,i]))
   tx.objectStore('info').put(meta,id)
   tx.objectStore('search').put(rows,id)
   catalog.put(head,id)
   if(migration)tx.objectStore('conversations').delete(id)
  }
  await done
  return head
 }
 async function remove(id:string,revision:string){
  const tx=db.transaction(['catalog','turns','search','info'],'readwrite')
  const done=finished(tx)
  const r=tx.objectStore('catalog').get(id)
  r.onsuccess=()=>{
   if(!r.result||r.result.revision!==revision){tx.abort();return}
   for(const n of ['catalog','search','info'])tx.objectStore(n).delete(id)
   tx.objectStore('turns').delete(range(id))
  }
  await done
 }
 // Old records are retired only in the same transaction that stores all new rows.
 const failed:string[]=[]
 for(const id of await request(store('conversations').getAllKeys())){
  try{
   const old=await request(store('conversations').get(id))
   if(old)await save(old,undefined,true)
  }catch{failed.push(String(id))}
 }
 return {read,load,summary,search,info,save,remove,failed}
}