import {verifiedBytes} from '../archive/attachments.mjs'

// Resolve references only inside the originating message. Never open a file URL,
// interpret archived commands or use a filename alone to select an attachment.
const line=n=>/^[1-9]\d*$/.test(String(n))&&Number.isSafeInteger(Number(n))?Number(n):null
const safeString=v=>typeof v==='string'?v:''
function sourceLines(state,records,answer,start,end){
 const payload=state?.file_action_payload||{}
 const pointer=payload.input_pointer||{}
 const hits=records.filter(r=>pointer.message_id&&r.id===pointer.message_id&&r.author?.role==='tool')
 const lines=new Map()
 const put=(n,text)=>{
  if(!n||start&&n<start||end&&n>end)return
  if(lines.has(n)&&lines.get(n)!==text)lines.set(n,null)
  else lines.set(n,text)
 }
 if(hits.length===1){
  const row=hits[0]
  const text=(row.content?.parts||[]).filter(x=>typeof x==='string').join('\n')
  const marker=text.match(/^Use ref_id "([^"]+)" to reference this file\./m)
  if(marker&&marker[1]!==state.refid)return []
  for(const m of text.slice(0,marker?.index).matchAll(/^\[L(\d+)\] ?([^\r\n]*)/gm))put(line(m[1]),m[2])
 }
 // A numbered extract can extend a truncated file result. Require a single
 // read-only grep target, a same-turn result and an unambiguous file identity.
 const turn=answer.metadata?.turn_id
 const name=state.file_name
 if(start&&end&&start<=end&&turn&&typeof name==='string'&&name&&hits.length===1&&hits[0].metadata?.turn_id===turn&&
    /^[^/\\\r\n]+$/.test(name)&&state.file_id){
  const versions=new Set()
  for(const m of records)if(m.metadata?.turn_id===turn){
   for(const v of Object.values(m.metadata?.model_dil_v2?.appData?.opGenui?.componentResults||{}))
    if(v?.state?.file_name===name)versions.add(v.state.file_id)
  }
  if(versions.size===1){
   const candidates=[]
   for(let i=1;i<records.length&&records[i]!==answer;i++){
    const result=records[i],call=records[i-1]
    if(call.author?.role!=='assistant'||call.recipient!=='container.exec'||call.content?.content_type!=='code'||
       result.author?.role!=='tool'||result.author.name!==call.recipient||result.content?.content_type!=='execution_output'||
       result.metadata?.aggregate_result?.status!=='success'||[call,result].some(r=>r.metadata?.turn_id!==turn))continue
    // Parse only the final numbered read, allowing directory/size listings before it.
    const commands=safeString(call.content.text).replace(/^bash -lc /,'').split(';').map(s=>s.trim())
    const grep=commands.pop()
    if(!commands.every(s=>/^(?:ls|wc -l) [\w./*-]+$/.test(s)))continue
    const target=grep.match(/^grep -n (?:'[^'\r\n]+'|"[^"\r\n]+"|[\w.-]+) \/mnt\/data\/([^\s;|&/]+)(?:\s*\|\s*tail -\d+)?$/)
    if(target?.[1]!==name)continue
    const rows=[...safeString(result.content.text).matchAll(/^(\d+):([^\r\n]*)/gm)]
    if(rows.length)candidates.push(rows)
   }
   if(candidates.length===1)for(const m of candidates[0])put(line(m[1]),m[2])
  }
 }
 return [...lines].filter(([,s])=>s!==null).sort(([a],[b])=>a-b).map(([number,text])=>({number,text}))
}

export function resolveFileCitation(answer,records,ref,attrs){
 const results=answer.metadata?.model_dil_v2?.appData?.opGenui?.componentResults
 const states=Object.values(results||{}).map(v=>v?.state).filter(s=>ref&&s?.refid===ref)
 const key=s=>[s.file_id,s.file_name,s.file_action_payload?.input_pointer?.message_id]
 const state=new Set(states.map(s=>JSON.stringify(key(s)))).size===1?states[0]:null
 const payload=state?.file_action_payload||{},p=payload.input_pointer||{}
 const names=new Set(states.map(s=>safeString(s.file_name)||safeString(s.file_action_payload?.file_name)).filter(Boolean))
 const name=(names.size===1?[...names][0]:'')||safeString(attrs.file_name)||ref||'未知文件'
 const start=line(attrs.line_range_start??p.line_range_start),end=line(attrs.line_range_end??p.line_range_end)
 const range=start&&end?(start===end?'第 '+start+' 行':'第 '+start+'–'+end+' 行'):start?'从第 '+start+' 行起':end?'至第 '+end+' 行':''
 const conflict=payload.file_id&&state?.file_id&&payload.file_id!==state.file_id||
  payload.file_name&&payload.file_name!==name||start&&end&&end<start||
  line(p.line_range_start)&&start!==line(p.line_range_start)||line(p.line_range_end)&&end!==line(p.line_range_end)
 const rows=state&&!conflict?sourceLines(state,records,answer,start,end):[]
 const excerpt=state&&!conflict&&!rows.length?(safeString(payload.snippet)||safeString(payload.text)):''
 const status=!state&&!names.size?'缺少引用元数据，请连接原归档目录后重新打开会话':rows.length?(start&&end&&end-start+1===rows.length?'引用范围已齐':'已归档片段，仅显示有记录的行'):excerpt?'已归档片段，行号未核实':'引用正文未归档或无法可靠匹配'
 return {ref,name,start,end,range,rows,excerpt,status,fileId:conflict?'':safeString(state?.file_id)}
}

export function resolveWebCitation(answer,marker,ref){
 const links=[],seen=new Set()
 const matches=(answer.metadata?.content_references||[]).filter(r=>r.type==='grouped_webpages'&&r.matched_text===marker)
 function add(site){
  try{
   const url=new URL(site.url)
   if(!['https:','http:'].includes(url.protocol)||url.username||url.password||seen.has(url.href))return
   seen.add(url.href)
   links.push({host:url.hostname,title:safeString(site.title)||url.hostname,url:url.href})
  }catch{/* Skip incomplete or non-web references. */}
 }
 for(const match of matches){
  for(const site of match.items||[]){
   add(site)
   for(const other of site.supporting_websites||[])add(other)
  }
  if(!links.length)for(const url of match.safe_urls||[])add({url})
 }
 const host=links[0]?.host||'网页引用'
 return {ref,links,name:host+(links.length>1?' +'+(links.length-1):''),rows:[],range:'',excerpt:'',
  status:links.length?'已归档 '+links.length+' 个来源，打开原网页需要联网':'来源未归档或无法可靠匹配'}
}

export async function withArchivedFile(cite,files){
 if(!cite.fileId||cite.start&&cite.end&&(cite.start>cite.end||cite.rows.length===cite.end-cite.start+1))return cite
 const matches=files.filter(f=>f.fileId===cite.fileId&&f.name===cite.name&&f.status==='saved')
 if(new Set(matches.map(f=>f.sha256)).size!==1)return cite
 try{
  const bytes=await verifiedBytes(matches[0])
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if(text.includes('\0'))return cite
  const lines=text.replace(/\r?\n$/,'').split(/\r?\n/)
  const start=cite.start||1,end=cite.end||lines.length
  if(start>end||end-start>5000||end>lines.length||cite.rows.some(r=>lines[r.number-1]!==r.text))return cite
  const rows=lines.slice(start-1,end).map((text,i)=>({number:start+i,text}))
  return {...cite,rows,status:cite.start||cite.end?'引用范围已齐 · 已校验附件':'已校验附件全文'}
 }catch{return cite}
}
