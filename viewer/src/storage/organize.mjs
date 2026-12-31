import {registry,inspectArchive,loadArchive} from '../archive/archive-model.mjs'
import {combine as mergeBranches,findBase,messageTree} from '../archive/branches.mts'
import {verifiedBytes} from '../archive/attachments.mjs'

const fullName=/^capture-[a-f0-9]{64}\.json$/
const deltaName=/^delta-[a-f0-9]{64}\.json$/
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const sum=items=>items.reduce((s,i)=>s+i.size,0)
const encode=s=>new TextEncoder().encode(s)
async function digest(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
}
function check(ok,message='存在不同版本，已保留'){
  if(!ok)throw Error(message)
}
async function inventory(dir){
  const items=[]
  for await(const handle of dir.values()){
    const name=handle.name
    if(handle.kind!=='file'||!(fullName.test(name)||deltaName.test(name)))continue
    const file=await handle.getFile()
    items.push({handle,name,size:file.size,full:fullName.test(name)})
  }
  return items.sort((a,b)=>a.name.localeCompare(b.name))
}
async function checkedFile(item){
  const file=await item.handle.getFile()
  check(file.size&&file.size===item.size&&file.name===item.name&&
    file.name.includes(await digest(await file.arrayBuffer())),'文件校验失败或已变化')
  return file
}
async function read(item,id){
  const file=await checkedFile(item)
  const r=JSON.parse(await file.text())
  const meta=inspectArchive(r)
  check(meta.id===id&&meta.type===(item.full?'full':'delta'),'会话或格式异常')
  return r
}
// Ignore only capture diagnostics. Never ignore message, DOM, file or selection changes.
function maintenance(raw){
  const m=registry.adapter(inspectArchive(raw).platform).maintenance
  check(m,'此平台暂不支持归档整理')
  return m
}
export async function equivalent(dir,raw){
  const full=inspectArchive(raw).type==='full'
  const hooks=registry.adapter(inspectArchive(raw).platform).maintenance
  if(!hooks)return
  const {content,canReplace}=hooks
  const items=(await inventory(dir)).filter(i=>i.full===full)
  if(!items.length)return
  const signature=await digest(encode(JSON.stringify(content(raw))))
  for(const item of items){
    try{
      const prior=await read(item,dir.name)
      if(signature===await digest(encode(JSON.stringify(content(prior)))))return item.handle.getFile()
      // A repeat with fewer resources must not displace the richer independent copy.
      if(full&&canReplace?.(raw,prior)){
        const previous=await rebuild(prior)
        const current=await rebuild(raw)
        const richer=['saved','images','branches','icons'].some(k=>previous.health[k]>current.health[k])
        if((richer||(previous.branches?.length||1)>(current.branches?.length||1))&&
          previous.title===current.title&&previous.projectId===current.projectId&&
          !previous.health.versionGaps&&current.point.key===previous.point.key)return item.handle.getFile()
      }
    }catch{/* Never reuse an unreadable file. */}
  }
}
export async function rebuild(raw){
  const data=await loadArchive(raw)
  check(data.point,'分页、消息或控件未通过校验')
  if(data.branches?.length>1)messageTree(data)
  for(const m of [...data.messages,...data.hidden||[]])for(const f of m.files||[])if(f.status==='saved')await verifiedBytes(f)
  return data
}
async function plan(dir,items,combine){
  const full=[],deltas=[]
  for(const item of items){
    const r=await read(item,dir.name)
    const meta=inspectArchive(r)
    const versions=r.versionHistory?.groups?.reduce((n,g)=>n+g.versions.length,0)||0
    const entry={...item,versions,n:meta.orderedIds.length,t:Date.parse(meta.exportedAt)||0,base:meta.baseKey,next:meta.nextKey}
    if(item.full)full.push(entry)
    else deltas.push(entry)
  }
  check(full.length,'缺少全量包')
  full.sort((a,b)=>b.n-a.n||b.versions-a.versions||b.t-a.t)
  const head=full[0]
  let raw=await read(head,dir.name),data=await rebuild(raw)
  check(!data.health.versionGaps,'历史版本未核对')
  const {rowIndex,covers,prefixPoint,content,extend}=maintenance(raw)
  const index=rowIndex(raw),discard=[]
  for(const item of full.slice(1)){
    const old=await read(item,dir.name)
    const previous=await rebuild(old)
    check(same(inspectArchive(old).visibleIds,inspectArchive(raw).visibleIds.slice(0,previous.messages.length)))
    check(previous.projectId===data.projectId&&previous.title===data.title&&same(previous.point.records,data.point.records.slice(0,item.n)))
    covers(old,raw,index)
    discard.push(item)
  }
  // Retire an already incorporated prefix only if both boundary keys can be reproduced.
  const pending=[]
  for(const item of deltas){
    const d=await read(item,dir.name)
    const pos=data.point.records.findIndex(([id])=>id===inspectArchive(d).orderedIds[0])
    if(pos<0){pending.push(item);continue}
    covers(d,raw,index)
    const point=await prefixPoint(raw,d,pos,index)
    const prefixIds=new Set(point.records.map(([id])=>id))
    const part=await loadArchive(d,{...data,point,records:data.records.slice(0,pos),messages:data.messages.filter(m=>prefixIds.has(m.id))})
    check(part.point.key===item.next&&same(part.point.records,data.point.records.slice(0,pos+item.n)))
    discard.push(item)
  }
  const chain=[]
  while(pending.length){
    const hits=pending.filter(x=>x.base===data.point.key)
    check(hits.length,'缺少前序增量或历史分支不同')
    const item=hits.sort((a,b)=>b.t-a.t)[0],d=await read(item,dir.name)
    for(const other of hits){
      pending.splice(pending.indexOf(other),1)
      if(other===item)continue
      check(same(content(d),content(await read(other,dir.name))),'增量分支或资源冲突')
      discard.push(other)
    }
    const previous=data
    data=await loadArchive(d,findBase(previous,item.base))
    if(previous.branches?.length>1||data.branches?.length>1)data=mergeBranches(previous,data)
    chain.push(item)
    if(combine)raw=extend(raw,d)
  }
  if(combine&&chain.length){
    raw.compaction={version:1,inputs:[head,...chain].map(i=>i.name)}
    const verified=await rebuild(raw)
    check(same(verified.hidden||[],data.hidden||[])&&same(verified.paths||[],data.paths||[])&&
      same(verified.branches||[],data.branches||[]),'合并后的分支与逐包恢复不一致')
    check(verified.projectId===data.projectId&&verified.point.key===data.point.key&&verified.title===data.title&&same(verified.records,data.records)&&same(verified.messages,data.messages),'合并结果与逐包恢复不一致')
    const text=JSON.stringify(raw),bytes=encode(text)
    const name='capture-'+await digest(bytes)+'.json'
    return {discard:[...discard,...chain.reverse(),head],text,name,size:bytes.length,key:data.point.key,branches:data.branches}
  }
  return {discard,size:0,key:data.point.key,branches:data.branches}
}

// A crash before close may leave a zero-byte file. Only reclaim our own placeholder.
async function recoverWrite(dir){
  const key='compacting/'+dir.name
  const journal=await archiveSetting(key)
  if(!journal||!fullName.test(journal.name)||!await dir.isSameEntry(journal.dir))return
  let handle
  try{handle=await dir.getFileHandle(journal.name)}catch(e){if(e.name!=='NotFoundError')throw e}
  if(handle&&!(await handle.getFile()).size)await dir.removeEntry(journal.name)
  await archiveSetting(key,null)
}
async function writeFull(dir,p){
  const key='compacting/'+dir.name
  check(!(await inventory(dir)).some(i=>i.name===p.name),'目标已存在，请重新检查')
  await archiveSetting(key,{dir,name:p.name})
  const handle=await dir.getFileHandle(p.name,{create:true})
  check(!(await handle.getFile()).size)
  const stream=await handle.createWritable()
  try{await stream.write(p.text);await stream.close()}catch(e){await stream.abort().catch(()=>{});throw e}
  const raw=await read({handle,name:p.name,size:p.size,full:true},dir.name)
  check((await rebuild(raw)).point.key===p.key,'回读校验失败')
  await archiveSetting(key,null)
}
export async function organize(dir,{apply=false,automatic=false,dedup=true,compact=true,point,branches,preview}={}){
  const result={id:dir.name,count:0,deltas:0,size:0,reclaim:0,remove:0,merged:false,issue:'',token:''}
  try{
    if(apply)await recoverWrite(dir)
    const items=await inventory(dir)
    if(!apply){
      const journal=await archiveSetting('compacting/'+dir.name)
      const pos=items.findIndex(i=>i.size===0&&i.name===journal?.name)
      if(pos>=0&&await dir.isSameEntry(journal.dir))items.splice(pos,1)
    }
    const full=items.filter(i=>i.full),deltas=items.filter(i=>!i.full)
    result.count=items.length;result.deltas=deltas.length;result.size=sum(items)
    result.token=await digest(encode(JSON.stringify(items.map(x=>[x.name,x.size]))))
    if(preview)check(preview===result.token,'目录已变化，请重新检查')
    const combine=compact&&(!automatic||deltas.length>=20||sum(deltas)*2>=sum(full))
    if(!items.length||automatic&&!combine&&(!dedup||full.length<2))return result
    if(automatic&&!dedup&&full.length!==1)return result
    const p=await plan(dir,items,combine)
    if(automatic&&!dedup&&(!p.name||p.discard.length!==deltas.length+1))return result
    if(automatic)check(p.key===point,'当前库与磁盘进度不同')
    if(automatic&&branches?.length>1)check(branches.every(id=>p.branches?.includes(id)),'磁盘未覆盖当前库的全部分支')
    result.remove=p.discard.length;result.merged=!!p.name
    result.reclaim=Math.max(0,sum(p.discard)-p.size)
    if(!apply||!result.remove)return result
    if(p.name)await writeFull(dir,p)
    // No source is removed until a complete independently restorable target exists.
    const now=await inventory(dir)
    check(now.length===items.length+Number(!!p.name),'目录发生变化')
    if(p.name){
      const replacement=now.find(x=>x.name===p.name)
      check(replacement&&replacement.size===p.size,'新全量包已变化')
      await checkedFile(replacement)
    }
    for(const item of items){
      const fresh=now.find(x=>x.name===item.name)
      check(fresh&&fresh.size===item.size,'文件发生变化')
      await checkedFile(fresh)
    }
    for(const item of p.discard){
      await checkedFile(item)
      await dir.removeEntry(item.name)
    }
  }catch(e){
    result.issue=e?.message||'未完成整理'
    result.remove=0;result.reclaim=0
  }
  return result
}
