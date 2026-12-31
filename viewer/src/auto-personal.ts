import {ref} from 'vue'
import {applyPersonal,checksum,inspectBackup,remember,snapshot} from './personal'

declare function archiveSetting(key:string,value?:unknown):Promise<any>
type State=Record<string,string>
type Copy={name:string,revision:number,sha256:string,data:State}
const slots=['shiye-state-a.json','shiye-state-b.json']
const marker='personal-directory-v1'
export const stateStatus=ref('')
export const conflict=ref(false)
export const stateProblem=ref(false)
let timer:number|undefined,ready=false,serial=0,firstChange=0
let choice:{dir:FileSystemDirectoryHandle,hash:string}|undefined
function message(text:string,problem=false){
 stateStatus.value=text
 stateProblem.value=problem
}
const fail=(text:string):never=>{throw new Error(text)}
async function parse(file:File):Promise<Copy>{
 if(file.size>32*1024*1024)fail('个人备份超出大小限制')
 const text=await file.text()
 const data=await inspectBackup(new File([text],file.name))
 const {revision,sha256,proof}=JSON.parse(text)
 if(!Number.isSafeInteger(revision)||revision<1||proof!==await checksum([revision,sha256]))fail('个人备份版本校验失败')
 return {name:file.name,revision,sha256,data}
}
async function latest(dir:FileSystemDirectoryHandle){
 const copies:Copy[]=[]
 let damaged=0
 for(const name of slots){
  let handle
  try{handle=await dir.getFileHandle(name)}
  catch(e){if((e as DOMException).name==='NotFoundError')continue;throw e}
  const file=await handle.getFile()
  try{copies.push(await parse(file))}catch(e){
   if(e instanceof DOMException)throw e
   damaged++
  }
 }
 if(!copies.length&&damaged)fail('个人备份无法校验，已停止覆盖。请检查目录中的 shiye-state 文件。')
 copies.sort((a,b)=>b.revision-a.revision)
 if(copies.length===2&&copies[0].revision===copies[1].revision&&copies[0].sha256!==copies[1].sha256)fail('发现两个不同的同版本备份，已暂停写入。')
 return {copy:copies[0] as Copy|undefined,damaged}
}
async function write(dir:FileSystemDirectoryHandle,prior:Copy|undefined,data:State,sha256:string){
 const revision=(prior?.revision||0)+1
 const name=prior?.name===slots[0]?slots[1]:slots[0]
 const blob=new File([JSON.stringify({format:'shiye-local-v1',time:new Date().toISOString(),
   data,sha256,revision,proof:await checksum([revision,sha256])})],name)
 await parse(blob)
 const handle=await dir.getFileHandle(name,{create:true})
 const writer=await handle.createWritable()
 try{await writer.write(blob);await writer.close()}catch(e){await writer.abort().catch(()=>{});throw e}
 const saved=await parse(await handle.getFile())
 if(saved.sha256!==sha256||saved.revision!==revision)fail('个人备份回读不一致，上一份备份仍保留。')
}
function meaningful(data:State){
 return Object.keys(data).some(k=>k!=='archive.theme'||data[k]!=='system')
}
// Compare against the last acknowledged state, never against wall-clock time.
async function sync(action:'start'|'save'|'local'|'folder'){
 const dir:FileSystemDirectoryHandle=await archiveSetting('directory')
 if(!dir){message('选择目录后自动保存个人修改');return false}
 if(await (dir as any).queryPermission({mode:'readwrite'})!=='granted'){
  message('个人修改保留在浏览器，重新授权后补存。',true);return false
 }
 const {copy,damaged}=await latest(dir)
 const last=await archiveSetting(marker)
 const baseline=last?.dir&&await dir.isSameEntry(last.dir)?last.hash:undefined
 const data=snapshot(),hash=await checksum(data)
 const chosen=action==='local'||action==='folder'
 if(chosen&&(!choice||!await dir.isSameEntry(choice.dir)||choice.hash!==copy?.sha256))
  fail('目录或备份已变化，请重新检查。')
 let restored=false,accepted=hash
 const rememberHash=async(value:string)=>{await archiveSetting(marker,{dir,hash:value})}
 if(copy&&copy.sha256!==hash){
  const empty=!meaningful(data)
  const remoteChanged=copy.sha256!==baseline
  if(action==='folder'||action==='start'&&(empty||!damaged&&remoteChanged&&baseline===hash)){
   if(JSON.stringify(snapshot())!==JSON.stringify(data))fail('本地修改已变化，请重试恢复。')
   applyPersonal(copy.data)
   accepted=copy.sha256
   restored=true
  }else if(!chosen&&(remoteChanged||empty)){
   choice={dir,hash:copy.sha256}
   conflict.value=true
   message('浏览器和目录中的个人修改不同，请在「本地数据」选择保留哪一份。',true)
   return false
  }
 }
 if(!restored&&copy?.sha256!==hash&&(meaningful(data)||action==='local')){
  await write(dir,copy,data,hash)
 }
 if(accepted!==baseline||restored)await rememberHash(accepted)
 conflict.value=false
 choice=undefined
 if(damaged&&copy&&accepted===copy.sha256)message('一份个人备份损坏，已使用另一份有效备份。',true)
 else message(restored?'已从目录恢复个人修改':copy||meaningful(data)?'个人修改已保存到目录':'个人修改自动保存已开启')
 return restored
}
async function run(action:Parameters<typeof sync>[0]){
 try{return await navigator.locks.request('shiye-personal',()=>sync(action))}
 catch(e){
  message('个人修改未同步 · '+(e instanceof Error?e.message:'请检查目录权限和可用空间'),true)
  return false
 }
}
export async function startPersonal(){
 ready=false
 firstChange=0
 clearTimeout(timer)
 conflict.value=false
 choice=undefined
 const restored=await run('start')
 ready=true
 return restored
}
export async function flushPersonal(){
 clearTimeout(timer)
 if(!ready||conflict.value)return
 firstChange=0
 const ticket=serial
 await run('save')
 if(ticket!==serial&&ready&&!conflict.value)schedule()
}
function schedule(){
 if(!ready||conflict.value)return
 serial++
 clearTimeout(timer)
 if(!stateProblem.value)message('个人修改待保存…')
 firstChange||=Date.now()
 timer=window.setTimeout(flushPersonal,Math.max(0,Math.min(420,firstChange+2000-Date.now())))
}
export async function saveNow(){
 remember()
 await flushPersonal()
}
export function watchPersonal(){
 const flush=()=>{if(document.hidden){remember();void flushPersonal()}}
 window.addEventListener('shiye-personal-change',schedule)
 document.addEventListener('visibilitychange',flush)
 return ()=>{
  clearTimeout(timer)
  window.removeEventListener('shiye-personal-change',schedule)
  document.removeEventListener('visibilitychange',flush)
 }
}
export async function resolvePersonal(useFolder:boolean){
 if(!conflict.value||!confirm(useFolder?'用目录中的个人修改替换浏览器里的修改？':'用浏览器里的个人修改更新目录？'))return
 if(await run(useFolder?'folder':'local'))location.reload()
}
