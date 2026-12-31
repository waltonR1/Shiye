import {importConversation} from './import-capture.mjs'
import {indexCapture,mergeDelta,health} from './increment.mjs'
import {verifiedBytes} from './attachments.mjs'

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
  check(r.conversationId===id&&(item.full?r.version===3:r.version===4&&r.kind==='archive-delta-v1'),'会话或格式异常')
  return r
}
// Ignore only capture diagnostics. Never ignore message, DOM, file or selection changes.
function content(r){
  const {collectorVersion,startedAt,exportedAt,trace,completion,compaction,...body}=r
  return [completion?.state,body]
}
export async function equivalent(dir,raw){
  const full=raw.version===3
  const items=(await inventory(dir)).filter(i=>i.full===full)
  if(!items.length)return
  const signature=await digest(encode(JSON.stringify(content(raw))))
  for(const item of items){
    try{
      const prior=await read(item,dir.name)
      if(signature===await digest(encode(JSON.stringify(content(prior)))))return item.handle.getFile()
      // A repeat with fewer resources must not displace the richer independent copy.
      if(full&&same(prior.network.orderedIds,raw.network.orderedIds)&&
         same(prior.network.visibleIds,raw.network.visibleIds)&&same(prior.pages,raw.pages)){
        covers(raw,prior,rowIndex(prior))
        const previous=await rebuild(prior)
        const current=await rebuild(raw)
        const richer=['saved','images','branches','icons'].some(k=>previous.health[k]>current.health[k])
        if(richer&&current.point.key===previous.point.key)return item.handle.getFile()
      }
    }catch{/* Never reuse an unreadable file. */}
  }
}
export async function rebuild(raw){
  const data=importConversation(raw)
  await indexCapture(raw,data)
  check(data.point,'分页、消息或控件未通过校验')
  for(const m of data.messages)for(const f of m.files||[])if(f.status==='saved')await verifiedBytes(f)
  data.health=health(raw,data)
  return data
}
const maps=['images','siteIcons','branchImages','snapshots','assets','slots','missing']
const counts=['pending','rendered','unavailable','iconsSaved','iconsFound','extraSaved','extraFound','queries','found','saved','failures']
const arrays=['networkOnly','missingSnapshots','missingControls','placeholders','files','attachments']
const rows=r=>r.version===3?r.pages.flatMap(p=>p.messages):r.records
const rowIndex=r=>new Map(rows(r).map(m=>[m.id,m]))
// Keep every original network record. Only the cursor linking the two batches changes.
function extend(base,d){
  const first=d.records[0].id,last=d.records.at(-1).id
  const previous=base.pages.find(p=>!p.before)
  const page={id:base.conversationId,conversation_id:base.conversationId,title:d.title||previous.title,
    current_node:last,before:null,messages:d.records,
    page_info:{start_cursor:first,end_cursor:last,has_previous_page:true,has_next_page:false}}
  const out={...base,exportedAt:d.exportedAt,completion:{state:[base,d].every(r=>r.completion.state==='coverage-only')?'coverage-only':'partial'},
    pages:[page,...base.pages.map(p=>p!==previous?p:{...p,before:first,page_info:{...p.page_info,has_next_page:true}})]}
  for(const k of maps){
    const a=base[k]||{},b=d[k]||{}
    for(const key of Object.keys(b))check(!Object.hasOwn(a,key)||same(a[key],b[key]))
    out[k]={...a,...b}
  }
  for(const k of counts)out[k]=(base[k]||0)+(d[k]||0)
  for(const k of arrays)out[k]=[...(base[k]||[]),...(d[k]||[])]
  const h=archiveHistory(base.conversationId)
  out.pages.forEach(h.add)
  out.network=h.check()
  check(out.network.complete,'合并分页不连续')
  return out
}
function covers(old,next,index){
  const ids=old.network.orderedIds,at=next.network.orderedIds.indexOf(ids[0])
  check(at>=0&&same(ids,next.network.orderedIds.slice(at,at+ids.length)))
  for(const row of rows(old))check(same(row,index.get(row.id)),'存在不同原文或分支')
  for(const k of maps)for(const [id,value] of Object.entries(old[k]||{})){
    const other=next[k]?.[id]
    if(['images','branchImages','siteIcons'].includes(k)){
      for(const [i,img] of value.entries()){
        const newer=other?.[i]
        check(newer&&(!img.data||img.data===newer.data),'存在独有图片或图标')
        for(const key of ['label','host','refs','source','query','alt','width','height'])check(same(img[key],newer[key]))
      }
    }else if(k==='snapshots'){
      check(other&&['text','dom','controls','styles','positions'].every(p=>same(value[p],other[p])),'存在不同快照或选态')
    }else if(k!=='missing')check(same(value,other),'存在不同资源引用')
  }
  for(const file of old.files||[]){
    const f=next.files?.find(x=>x.messageId===file.messageId&&x.name===file.name&&x.fileId===file.fileId)
    check(f&&(same(f,file)||f.status==='saved'&&(file.status!=='saved'||f.sha256===file.sha256&&f.bytes===file.bytes)),'存在独有附件版本')
  }
  for(const ref of old.attachments||[])check(next.attachments?.some(x=>same(x,ref)),'存在独有附件引用')
}
async function plan(dir,items,combine){
  const full=[],deltas=[]
  for(const item of items){
    const r=await read(item,dir.name)
    const entry={...item,n:r.network.orderedIds.length,t:Date.parse(r.exportedAt)||0,base:r.baseKey,next:r.nextKey}
    if(item.full)full.push(entry)
    else deltas.push(entry)
  }
  check(full.length,'缺少全量包')
  full.sort((a,b)=>b.n-a.n||b.t-a.t)
  const head=full[0]
  let raw=await read(head,dir.name),data=await rebuild(raw)
  const index=rowIndex(raw),discard=[]
  const visible=new Set(raw.network.visibleIds)
  for(const item of full.slice(1)){
    const old=await read(item,dir.name)
    const previous=await rebuild(old)
    check(same(old.network.visibleIds,raw.network.visibleIds.slice(0,old.network.visibleIds.length)))
    check(previous.projectId===data.projectId&&previous.title===data.title&&same(previous.point.records,data.point.records.slice(0,item.n)))
    covers(old,raw,index)
    discard.push(item)
  }
  // Retire an already incorporated prefix only if both boundary keys can be reproduced.
  const pending=[]
  for(const item of deltas){
    const d=await read(item,dir.name)
    const pos=data.point.records.findIndex(([id])=>id===d.records[0]?.id)
    if(pos<0){pending.push(item);continue}
    covers(d,raw,index)
    const prefix=raw.network.orderedIds.slice(0,pos)
    const point=await archiveCheckpoint.build(dir.name,prefix.map(id=>index.get(id)),prefix.filter(id=>visible.has(id)))
    check(point.key===d.baseKey&&same(d.network.visibleIds,d.network.orderedIds.filter(id=>visible.has(id))))
    const part=await mergeDelta({...data,point,messages:[]},d)
    check(part.point.key===d.nextKey&&same(part.point.records,data.point.records.slice(0,pos+item.n)))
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
    data=await mergeDelta(data,d)
    chain.push(item)
    if(combine)raw=extend(raw,d)
  }
  if(combine&&chain.length){
    raw.compaction={version:1,inputs:[head,...chain].map(i=>i.name)}
    const verified=await rebuild(raw)
    check(verified.projectId===data.projectId&&verified.point.key===data.point.key&&verified.title===data.title&&same(verified.messages,data.messages),'合并结果与逐包恢复不一致')
    const text=JSON.stringify(raw),bytes=encode(text)
    const name='capture-'+await digest(bytes)+'.json'
    return {discard:[...discard,...chain.reverse(),head],text,name,size:bytes.length,key:data.point.key}
  }
  return {discard,size:0,key:data.point.key}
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
export async function organize(dir,{apply=false,automatic=false,dedup=true,compact=true,point,preview}={}){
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
