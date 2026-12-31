import {parseDocument,DomUtils} from 'htmlparser2'

// Read only the archived projection. Never consult the live DOM or local choices.
export function blockText(node){
  if(!node)return ''
  if(typeof node.html==='string'){
    const doc=parseDocument(node.html)
    const walk=n=>{
      if(n.type==='text')return n.data
      if(['script','style'].includes(n.name)||n.attribs?.class==='md-code-actions')return ''
      const inner=(n.children||[]).map(walk).join('')
      if(n.name==='pre')return '\n'+DomUtils.textContent(n)+'\n'
      if(n.name==='td'||n.name==='th')return inner+'\t'
      return /^(?:p|h[1-6]|li|tr|br|div)$/.test(n.name)?inner+'\n':inner
    }
    return walk(doc)
  }
  if(node.component)return blockText(node.component)
  if(node.unresolved||node.type==='unresolved')return '〔动态内容未恢复〕'
  if(node.type==='text')return node.value
  return (node.children||[]).map(blockText).join('\n')||node.attrs?.label||''
}

// Page snapshots may stop at a component while the server message continues.
const compact=s=>s.replace(/[\s\u200b\u200e\u200f]/g,'')
function missingChoiceTail(m,body){
 if(!body||!m.blocks?.length||m.projection?.fallback)return ''
 const text=compact(body)
 function absent(n){
  if(!n)return false
  if(n._localChoice!=null){
   const label=compact(blockText(n))
   return label.length>0&&!text.includes(label)
  }
  return n.children?.some(absent)
 }
 if(!m.blocks.some(b=>absent(b.component)))return ''
 const parts=m.blocks.map(blockText)
 // Align a unique suffix in the snapshot and projection, or retain both sources.
 const projected=compact(parts.join(""))
 let start=0
 for(let i=0;i<parts.length;i++){
  const end=compact(parts[i]).slice(-28)
  for(let n=end.length;n>=5;n--){
   const tail=end.slice(-n)
   if(text.endsWith(tail)&&text.indexOf(tail)===text.length-n&&projected.indexOf(tail)===projected.lastIndexOf(tail)){start=i+1;break}
  }
  if(start)break
 }
 if(m.blocks.slice(0,start).some(b=>absent(b.component)))start=0
 return '\n\n> 归档注：页面快照未覆盖全部选项。以下为原始消息转换的'+(start?'后续内容。':'完整内容，可能与上文重复。')+'\n\n'+parts.slice(start).join('\n\n').trim()
}

export function filename(title){
  let base=String(title).replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'_').slice(0,100).trim().replace(/[. ]+$/,'')||'对话'
  if(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base))base='_'+base
  return base+'.md'
}

export function markdown(data,extra=new Map()){
  const messages=data.messages.filter(m=>m.role==='user'||(m.role==='assistant'&&
    (data.schemaVersion===3||m.type==='text')&&(!m.channel||m.channel==='final')))
  const ids=new Set(messages.map(m=>m.id))
  if(!messages.length||ids.size!==messages.length||messages.some(m=>!m.id))throw Error('消息为空或 ID 异常，无法导出。')
  const lines=['# '+data.title,'','> 会话 ID：'+data.id+' · '+messages.length+' 条可见消息',
    '> 用户消息保留原文，助手消息优先采用采集时的页面文字。推荐、预选和确认按钮不代表用户回答。未包含本地修改、图片和附件本体。','']
  let fallback=0
  messages.forEach((m,i)=>{
    const user=m.role==='user'
    const time=typeof m.time==='number'?new Date(m.time*1000):null
    lines.push('---','','## '+String(i+1).padStart(3,'0')+' · '+(user?'用户':'助手'),'','消息 ID：'+m.id)
    if(time&&Number.isFinite(+time))lines.push('','时间：'+time.toISOString())
    lines.push('')
    let body=''
    if(user){
      const parts=m.details?.content?.parts
      body=Array.isArray(parts)?parts.map(p=>typeof p==='string'?p:'[归档注：非文本资源，详见原始包]').join('\n'):m.source
    }else{
      body=m.deepseek?m.source:m.networkOnly?(m.blocks?.map(blockText).join('\n\n').trim()||m.source):m.snapshotText||extra.get(m.id)||m.fallbackText
      const supplement=missingChoiceTail(m,body)
      if(supplement){body+=supplement;fallback++}
      if(!body?.trim()){
        fallback++
        lines.push('> 归档注：无可用页面快照文字，以下为归档内容转换，动态组件可能不完整。','')
        body=m.blocks?.map(blockText).join('\n\n').trim()||m.source
      }
      if(m.interruption)lines.push('> 归档注：原回复生成中断，仅保留已返回的内容。','')
      else if(m.projection?.fallback)lines.push('> 归档注：组件内容中断或解析失败，请核对原始记录。','')
    }
    if(m.deepseek){
      if(m.deepseek.thought)lines.push('### 思考过程','',m.deepseek.thought,'','### 回复','')
      if(m.deepseek.sources.length)body+='\n\n### 搜索来源\n\n'+m.deepseek.sources.map(x=>[x.index!=null?'['+x.index+']':'-',x.title,x.url,x.snippet].filter(Boolean).join(' ')).join('\n\n')
      if(m.deepseek.unsupported.length)lines.push('> 未完整还原 · '+m.deepseek.unsupported.join('、'),'')
    }
    for(const cite of m.fileCites||[]){
      if(!cite.links)lines.push('> 文件引用 · '+[cite.name,cite.range].filter(Boolean).join(' · ').replace(/[\r\n]/g,' '),'')
    }
    const files=new Set([...(m.details?.attachments||[]),...(m.files||[])].map(f=>f.name).filter(Boolean))
    if(files.size)lines.push('> 附件引用：'+[...files].join('、'),'')
    lines.push(body?.trim()?body:files.size?'[仅附件]':'[未获得可读文字]','')
  })
  return {text:lines.join('\n'),count:messages.length,fallback}
}
export function messageText(m){
 if(m.role!=='user'&&(m.role!=='assistant'||m.channel&&m.channel!=='final'))return ''
 const body=m.role==='user'?m.source:m.snapshotText||m.fallbackText||m.blocks?.map(blockText).join('\n')||m.source
 const tail=m.role==='assistant'?missingChoiceTail(m,m.snapshotText):''
 return [(body||'')+tail,m.deepseek?.thought,...(m.deepseek?.sources||[]).map(s=>s.title+' '+s.snippet),...(m.files||[]).map(f=>f.name)].filter(Boolean).join('\n').replace(/\s+/g,' ')
}
