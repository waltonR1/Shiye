import {addVersions} from '../archive/versions.mjs'
import {updateMessage} from '../render/project-conversation.mjs'
import {importConversation,visibleMessage} from '../archive/import-capture.mjs'
import {indexCapture,mergeDelta,health} from '../storage/increment.mjs'
import {supplement} from '../archive/attachments.mjs'

function describe(r){
  let type
  if(r.kind==='archive-files-v1'&&Array.isArray(r.files))type='files'
  else if(r.kind==='archive-delta-v1'&&r.version===4&&Array.isArray(r.records))type='delta'
  else if(!r.kind&&r.version===3&&Array.isArray(r.pages))type='full'
  else if(!r.kind&&r.conversation?.id&&Array.isArray(r.messages))type='legacy'
  else throw Error('无法识别 ChatGPT 归档格式')
  const sourceId=type==='legacy'?r.conversation.id:r.conversationId
  const {orderedIds=[],visibleIds=[]}=r.network||{}
  if(!Array.isArray(orderedIds)||!Array.isArray(visibleIds))throw Error('消息索引格式不正确')
  return {sourceId,type,orderedIds,visibleIds,exportedAt:r.exportedAt,baseKey:r.baseKey,nextKey:r.nextKey,
    controlsMissing:!!r.missingControls?.length,recoverable:!r.missingSnapshots?.length&&(type==='delta'||type==='full'&&!!r.network?.complete)}
}
async function decode(r,meta,base){
  if(meta.type==='delta'){
    const data=await mergeDelta(base,r)
    if(data===base)return base
    delete data.paths
    delete data.branches
    return addVersions(data,r,r.records,base.health)
  }
  if(meta.type==='files')return supplement(base,r)
  const data=importConversation(meta.type==='legacy'?{...r,records:r.records||r.messages,messages:r.messages.filter(visibleMessage)}:r)
  if(meta.type==='full'){
    await indexCapture(r,data)
    data.health=health(r,data)
    addVersions(data,r,rows(r))
  }
  return data
}
function records(raw,meta){
  const legacy=meta.type==='legacy'
  const source=legacy?raw.records||raw.messages:rows(raw)
  const index=new Map(source.map(m=>[m.id,m]))
  const visible=new Set(legacy?raw.messages.filter(visibleMessage).map(m=>m.id):meta.visibleIds)
  const order=legacy||!meta.orderedIds.length?source.map(m=>m.id):meta.orderedIds
  return order.map(id=>{
    const m=index.get(id)
    if(!m)throw Error('消息索引缺少原始记录')
    return {id,role:m.author?.role,time:m.create_time,type:m.content?.content_type,
      parentId:m.metadata?.parent_id,visible:visible.has(id)}
  })
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function check(ok,message='存在不同版本，已保留'){
  if(!ok)throw Error(message)
}
function content(r){
  const {platform,archiveVersion,collectorVersion,startedAt,exportedAt,trace,completion,compaction,...body}=r
  return [completion?.state,body]
}
function canReplace(raw,prior){
  if(!same(prior.network.orderedIds,raw.network.orderedIds)||
     !same(prior.network.visibleIds,raw.network.visibleIds)||!same(prior.pages,raw.pages))return false
  covers(raw,prior,rowIndex(prior))
  return true
}
const maps=['images','siteIcons','branchImages','snapshots','assets','slots','missing']
const counts=['pending','rendered','unavailable','iconsSaved','iconsFound','extraSaved','extraFound','queries','found','saved','failures']
const arrays=['networkOnly','missingSnapshots','missingControls','placeholders','files','attachments']
const rows=r=>r.version===3?r.pages.flatMap(p=>p.messages):r.records
const rowIndex=r=>new Map(rows(r).map(m=>[m.id,m]))
// Keep every original network record. Only the cursor linking the two batches changes.
function extend(base,d){
  check(!d.versionHistory,'增量包含历史版本，保留独立文件')
  const first=d.records[0].id,last=d.records.at(-1).id
  const previous=base.pages.find(p=>!p.before)
  const page={id:base.conversationId,conversation_id:base.conversationId,title:d.title||previous.title,
    current_node:last,before:null,messages:d.records,
    page_info:{start_cursor:first,end_cursor:last,has_previous_page:true,has_next_page:false}}
  const out={...base,platform:'chatgpt',archiveVersion:1,exportedAt:d.exportedAt,completion:{state:[base,d].every(r=>r.completion.state==='coverage-only')?'coverage-only':'partial'},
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
// Compare whole raw paths under the same prompt. A resolved diagnostic is
// disposable only when the replacement actually captured that prompt.
function coversHistory(old,next){
  if(!old||same(old,next))return
  const valid=h=>h&&Array.isArray(h.groups)&&Array.isArray(h.issues)&&
    Object.keys(h).every(k=>k==='groups'||k==='issues')
  check(valid(old)&&valid(next)&&!next.issues.length,'历史版本未核对')
  const groups=new Map(next.groups.map(g=>[g.anchor,g]))
  check(groups.size===next.groups.length,'重复的历史版本入口')
  for(const issue of old.issues){
    check(Object.keys(issue).every(k=>k==='anchor'||k==='reason')&&
      groups.get(issue.anchor)?.versions?.length,'原版本入口尚未补齐')
  }
  for(const group of old.groups){
    const target=groups.get(group.anchor)
    const {versions,displayed,...meta}=group
    check(target&&versions.length&&Object.keys(meta).every(k=>same(meta[k],target[k]))&&
      (!displayed||displayed===target.displayed||versions.some(path=>path.some(m=>m.id===displayed)))&&
      versions.every(path=>target.versions.some(other=>same(path,other))),'存在独有或冲突的历史版本')
  }
}
function covers(old,next,index){
  coversHistory(old.versionHistory,next.versionHistory)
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
async function prefixPoint(raw,d,pos,index){
  const visible=new Set(raw.network.visibleIds)
  const prefix=raw.network.orderedIds.slice(0,pos)
  const point=await archiveCheckpoint.build(raw.conversationId,prefix.map(id=>index.get(id)),prefix.filter(id=>visible.has(id)))
  check(point.key===d.baseKey&&same(d.network.visibleIds,d.network.orderedIds.filter(id=>visible.has(id))))
  return point
}
function retainResources(old,next){
  for(const f of old.files||[]){
    if(f.status!=='saved')continue
    const ref=next.files.find((n)=>n.fileId===f.fileId&&n.name===f.name)
    if(!ref)next.files.push(f)
    else if(ref.status!=='saved')Object.assign(ref,f)
    else if(ref.sha256!==f.sha256)throw Error('同一附件版本内容不同，已保留原会话')
  }
  if(old.snapshotText&&!next.snapshotText)next.snapshotText=old.snapshotText
  if(old.media?.length&&!next.media?.length)next.media=old.media
  const a=old.interaction?.observed,b=next.interaction?.observed
  if(!a||!b)return
  let changed=false
  for(const set of a.images||[]){
    const target=b.images.find((g)=>g.key===set.key)
    if(!target){b.images.push(set);changed=true;continue}
    set.images.forEach((img,i)=>{
      if(img&&!target.images[i]){target.images[i]=img;if(target.unavailable)target.unavailable[i]=false;changed=true}
    })
  }
  for(const icon of a.icons||[])if(!b.icons.some((x)=>x.host===icon.host&&x.label===icon.label)){
    b.icons.push(icon);changed=true
  }
  if(changed&&next.role==='assistant'&&!next.projection?.fallback)Object.assign(next,updateMessage(next,{}))
}

export const chatgpt=Object.freeze({id:'chatgpt',name:'ChatGPT',retainResources,describe,decode,records,
  maintenance:{content,canReplace,rowIndex,covers,extend,prefixPoint}})
