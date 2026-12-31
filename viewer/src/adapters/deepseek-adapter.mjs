import {verifiedBytes} from '../archive/attachments.mjs'
import '../../../extension/deepseek-model.js'
import {renderMarkdown} from '../../../scripts/chat-render.mjs'
const {hex,check,cleanUrl,row,session,mid,parent,valid,tree,checkpoint}=globalThis.shiyeDeepSeek
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const str=v=>typeof v==='string'?v:''
function describe(r){
  const full=r.kind==='deepseek-full-v1'
  check(r.archiveVersion===1&&r.version===1&&(full||r.kind==='deepseek-delta-v1'),'不支持此 DeepSeek 采集包')
  check(r.session&&r.conversationId==='deepseek.'+r.session.id&&Array.isArray(r.messages)&&r.messages.length)
  const orderedIds=r.messages.map(mid)
  if(!full){
    check([r.baseKey,r.nextKey].every(k=>/^[a-f0-9]{64}$/.test(k))&&
      r.messages.every((m,i)=>valid(m.message_id)&&(!i||parent(m)===orderedIds[i-1]))&&
      String(r.session.current_message_id)===orderedIds.at(-1),'DeepSeek 增量边界异常')
  }
  const visibleIds=full?tree(r.session,r.messages).visible:orderedIds
  return {type:full?'full':'delta',sourceId:r.session.id,orderedIds,visibleIds,exportedAt:r.exportedAt,
    baseKey:r.baseKey,nextKey:r.nextKey,recoverable:true}
}
function records(r,meta){
  const shown=new Set(meta.visibleIds)
  return r.messages.map(m=>({id:mid(m),visible:shown.has(mid(m)),parentId:parent(m)??undefined,
    role:m.role.toLowerCase(),time:m.inserted_at,type:'text'}))
}
function collectSources(fragments){
  const sources=[],byUrl=new Map(),seen=new Map()
  function add(x){
    const url=cleanUrl(x.url)
    const key=JSON.stringify([url,x.title])
    if(url&&seen.has(key))return seen.get(key)
    const index=Number.isSafeInteger(x.cite_index)?x.cite_index:sources.length+1
    const item={index,title:str(x.title)||str(x.site_name)||url||'未命名来源',
      site:str(x.site_name),url,snippet:str(x.snippet)}
    if(url){seen.set(key,item);if(!byUrl.has(url))byUrl.set(url,item)}
    sources.push(item)
    return item
  }
  for(const f of fragments)if(['SEARCH','TOOL_SEARCH'].includes(f.type))for(const x of f.results||[])add(x)
  for(const f of fragments)if(f.type==='TOOL_OPEN'&&f.result&&!byUrl.has(f.result.url))add(f.result)
  return {sources,byUrl}
}
function markdown(text,sources){
  return renderMarkdown(text).split(/(<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>)/gi)
    .map((s,i)=>i%2?s:s.replace(/\[citation:(\d+)\]/gi,(_,n)=>{
      const pos=sources.findIndex(x=>x.index===Number(n))
      return pos<0?'<sup>['+n+']</sup>':'<button type="button" data-ds-ref="'+pos+'" aria-label="查看来源 '+n+'">'+n+'</button>'
    })).join('')
}
function resolveReferences(text,refs,tools,byUrl,unsupported){
  return text.replace(/(\x60+)[\s\S]*?\1|~~~[\s\S]*?~~~|(?:\[reference:\d+\])+/g,(group,code)=>{
    if(code||group.startsWith('~~~'))return group
    const indexes=new Set()
    for(const [,key] of group.matchAll(/\[reference:(\d+)\]/g)){
      const ref=refs?.[key],tool=tools.get(ref?.id)
      const urls=ref?.type==='TOOL_OPEN'&&tool?.type==='TOOL_OPEN'?[tool.result?.url]:ref?.urls
      if(!urls?.length||urls.some(u=>!byUrl.has(u))){
        if(!unsupported.includes('来源关联'))unsupported.push('来源关联')
        return group
      }
      for(const url of urls)indexes.add(byUrl.get(url).index)
    }
    return [...indexes].sort((a,b)=>a-b).map(n=>'[citation:'+n+']').join('')
  })
}
function message(m){
  const id=mid(m),role=m.role.toLowerCase(),parts=[],thoughts=[],files=[],unsupported=[]
  const fragments=m.fragments||[]
  const {sources,byUrl}=collectSources(fragments)
  const tools=new Map(fragments.map(f=>[f.id,f]))
  for(const f of fragments){
    const text=role==='assistant'?resolveReferences(str(f.content),f.references,tools,byUrl,unsupported):str(f.content)
    if(f.type==='THINK'){if(text)thoughts.push(text)}
    else if(f.type==='TOOL_OPEN')continue
    else if(f.type==='SEARCH'||f.type==='TOOL_SEARCH')continue
    else if(f.type==='FILE'){
      for(const x of f.files||[]){
        const a=x.asset||{},name=str(x.file_name)||'未命名附件'
        const ext=a.mime==='image/jpeg'?'jpg':str(a.mime).split('/')[1]
        if(a.status==='saved'){
          check(!a.preview||a.mime,'预览缺少图片类型')
          check(a.preview||!x.file_size||x.file_size===a.size,'文件与归档长度不符')
        }
        files.push({messageId:id,fileId:String(x.id??x.file_id??files.length),name,
          size:a.size??x.file_size,status:str(a.status)||'missing',bytes:a.bytes,sha256:a.sha256,
          mime:a.mime,preview:a.preview,downloadName:a.preview?name+'.preview.'+ext:name})
      }
    }else{
      if(!['REQUEST','RESPONSE','TEMPLATE_RESPONSE','TIP'].includes(f.type))unsupported.push(str(f.type)||'未知')
      if(text)parts.push(text)
    }
  }
  if(!parts.length&&str(m.content))parts.push(m.content)
  if(!thoughts.length&&str(m.thinking_content))thoughts.push(m.thinking_content)
  const source=parts.join('\n\n'),thought=thoughts.join('\n\n')
  return {id,role,time:m.inserted_at,type:'text',source,files,questions:[],
    blocks:role==='assistant'&&source?[{html:markdown(source,sources)}]:[],
    deepseek:{parent:parent(m),thought,thoughtHtml:thought?markdown(thought,sources):'',sources,unsupported},
    ...(m.status&&m.status!=='FINISHED'?{interruption:m.status}:{}),
    details:{content:{content_type:'text',parts:[source]}}}
}
async function decode(raw,meta,base){
  const delta=meta.type==='delta',rows=raw.messages.map(row),s=session(raw.session)
  const index=new Map(rows.map(m=>[mid(m),m]))
  check(rows.every(m=>['USER','ASSISTANT'].includes(m.role))&&index.size===rows.length)
  if(delta){
    check(base?.point?.id===meta.id,'缺少 DeepSeek 基础包')
    if(base.point.key!==meta.baseKey){
      const slice=await checkpoint(meta.id,rows,meta.visibleIds)
      const pos=base.point.records.findIndex(([id])=>id===mid(rows[0]))
      if(pos>=0&&same(base.point.records.slice(pos,pos+rows.length),slice.records))return base
      throw Error('缺少前序增量或分支已改变')
    }
    const prior=new Set(base.point.records.map(([id])=>id))
    check(parent(rows[0])===base.point.tail.at(-1)&&rows.every(m=>!prior.has(mid(m))),'增量未衔接上一条消息')
  }
  const point=await checkpoint(meta.id,rows,meta.visibleIds,delta?base.point:undefined)
  point.titleHash=await hex(s.title??'')
  if(delta)check(point.key===meta.nextKey,'DeepSeek 增量校验失败')
  const shown=new Set(meta.visibleIds)
  const messages=[...(delta?base.messages:[]),...meta.visibleIds.map(id=>message(index.get(id)))]
  const hidden=[...(delta?base.hidden||[]:[]),...rows.filter(m=>!shown.has(mid(m))).map(message)]
  const all=[...messages,...hidden],files=all.flatMap(m=>m.files)
  for(const m of all){
    if(delta&&!index.has(m.id))continue
    for(const file of m.files){
      if(file.status!=='saved')continue
      check(typeof file.bytes==='string'&&file.bytes.length<=28e6&&Number.isSafeInteger(file.size)&&file.size<=20*1024*1024,'DeepSeek 文件大小异常')
      await verifiedBytes(file)
      if(file.mime){
        check(['image/png','image/jpeg','image/gif','image/webp','image/avif'].includes(file.mime),'图片格式异常')
        ;(m.media??=[]).push({src:'data:'+file.mime+';base64,'+file.bytes,alt:file.name})
      }
    }
  }
  const parents=new Set(all.map(m=>m.deepseek.parent))
  const current=messages.at(-1).id
  const branches=[current,...all.filter(m=>!parents.has(m.id)&&m.id!==current).map(m=>m.id)]
  const missing=all.filter(m=>m.deepseek.unsupported.length||(!m.source&&!m.files.length)).length
  const saved=files.filter(f=>f.status==='saved').length
  const health={date:meta.exportedAt,images:all.reduce((n,m)=>n+(m.media?.length||0),0),icons:0,branches:branches.length-1,
    unavailable:0,failed:files.length-saved,missing,fileCount:files.length,saved,
    warning:!!(saved<files.length||missing||files.some(f=>f.preview)||all.some(m=>m.interruption)),otherRecords:hidden.length}
  return {id:meta.id,title:str(s.title)||'DeepSeek',messages,hidden,branches,point,health}
}
export function branchMessages(data,leaf){
  check(data.branches?.includes(leaf),'找不到分支')
  const all=new Map([...data.messages,...data.hidden||[]].map(m=>[m.id,m]))
  const path=[]
  while(leaf!=null){
    const m=all.get(leaf)
    check(m&&path.length<all.size,'分支不完整')
    path.push(m)
    leaf=m.deepseek.parent
  }
  return path.reverse()
}
export function checkReplacement(previous,next){
  const all=new Map([...next.messages,...next.hidden||[]].map(m=>[m.id,m]))
  for(const m of [...previous.messages,...previous.hidden||[]]){
    const n=all.get(m.id)
    check(n&&n.role===m.role&&n.source===m.source&&n.deepseek.thought===m.deepseek.thought&&
      (m.deepseek.parent===undefined||m.deepseek.parent===n.deepseek.parent),'历史消息或分支不匹配，已保留原会话')
    for(const file of m.files){
      const f=n.files.find(v=>v.fileId===file.fileId&&v.name===file.name)
      check(f&&(file.status!=='saved'||f.status==='saved'&&(f.sha256===file.sha256||file.preview&&!f.preview)),'历史附件缺失或发生变化，已保留原会话')
    }
  }
  check(previous.records?.every(r=>all.has(r.id))??true,'历史分支缺失，已保留原会话')
}
function content(r){
  const {exportedAt,collectorVersion,compaction,...payload}=r
  return payload
}
function covers(old,next,index){
  check(old.session.title===next.session.title&&old.messages.every(m=>same(m,index.get(mid(m)))),'DeepSeek 存在不同原文或历史分支')
}
function extend(base,d){
  return {...base,session:d.session,messages:[...base.messages,...d.messages],exportedAt:d.exportedAt}
}
async function prefixPoint(r,d,pos){
  const rows=r.messages.slice(0,pos)
  const leaf=parent(d.messages[0])
  const {visible}=tree({current_message_id:leaf},rows)
  const point=await checkpoint(r.conversationId,rows,visible)
  check(point.key===d.baseKey,'DeepSeek 历史前缀不一致')
  return point
}
export const deepseek={id:'deepseek',name:'DeepSeek',describe,decode,records,
  maintenance:{content,covers,extend,prefixPoint,rowIndex:r=>new Map(r.messages.map(m=>[mid(m),m]))}}
