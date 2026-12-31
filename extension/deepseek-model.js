// Shared by the collector and the offline adapter. No cookies, signed paths,
// request headers, account details or executable HTML enter the model.
globalThis.shiyeDeepSeek=(()=>{
  function check(value,message='DeepSeek 会话格式异常'){
    if(!value)throw Error(message)
  }
  function pick(obj,keys){
    const result={}
    for(const key of keys.split(' ')){
      const v=obj?.[key]
      if(v===null||['string','number','boolean'].includes(typeof v))result[key]=v
    }
    return result
  }
  function cleanUrl(value){
    try{
      const u=new URL(value)
      if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return
      for(const k of [...u.searchParams.keys()])if(/token|sign|secret|auth|password|credential|session|api.?key|^key$|^x-amz-/i.test(k))return
      u.hash=''
      return u.href
    }catch{return}
  }
  function reference(x){
    if(typeof x==='number')return x
    const out=pick(x,'id type index reference_index cite_index result_index search_index ref_id result_id search_result_id title site_name snippet published_at start end')
    if(x?.url)out.url=cleanUrl(x.url)
    if(Array.isArray(x?.query_indexes))out.query_indexes=x.query_indexes.filter(Number.isSafeInteger)
    if(Array.isArray(x?.urls))out.urls=x.urls.map(cleanUrl).filter(Boolean)

    return out
  }
  function fragment(f){
    const out=pick(f,'id type stage_id content elapsed_secs style status')
    if(f.result)out.result=reference(f.result)
    if(f.reference)out.reference=reference(f.reference)
    if(Array.isArray(f.references))out.references=f.references.map(reference)
    if(Array.isArray(f.files))out.files=f.files.map(x=>({
      ...pick(x,'id file_id file_name file_size is_image status width height'),
      ...(x.asset?{asset:pick(x.asset,'status bytes size sha256 mime preview')}:{})
    }))
    if(Array.isArray(f.results))out.results=f.results.map(x=>({
      ...(Array.isArray(x.query_indexes)?{query_indexes:x.query_indexes.filter(Number.isSafeInteger)}:{}),
      ...pick(x,'title snippet cite_index site_name published_at id index result_id ref_id'),url:cleanUrl(x.url)
    }))
    if(Array.isArray(f.queries))out.queries=f.queries.map(q=>typeof q==='string'?q:q?.query).filter(q=>typeof q==='string')
    return out
  }
  function row(m){
    const out=pick(m,'message_id parent_id role status inserted_at updated_at model has_pending_fragment thinking_enabled search_enabled conversation_mode content thinking_content')
    if(Array.isArray(m.references))out.references=m.references.map(reference)
    if(Array.isArray(m.fragments))out.fragments=m.fragments.map(fragment)
    return out
  }
  const session=s=>pick(s,'id title current_message_id inserted_at updated_at model_type')
  const mid=m=>String(m.message_id)
  const valid=v=>typeof v==='number'?Number.isSafeInteger(v)&&v>0:typeof v==='string'&&/^[\w-]{1,128}$/.test(v)
  const parent=m=>m.parent_id==null||m.parent_id===0?null:String(m.parent_id)
  function tree(s,rows){
    check(Array.isArray(rows)&&rows.length&&valid(s?.current_message_id),'没有取得当前会话的末条消息')
    const index=new Map(),done=new Set()
    for(const m of rows){
      check(valid(m.message_id)&&Object.hasOwn(m,'parent_id')&&!index.has(mid(m)),'消息编号重复或缺少父节点信息')
      check(['USER','ASSISTANT'].includes(m.role),'出现不支持的消息角色')
      check(!m.has_pending_fragment&&!['WIP','PENDING','STREAMING','GENERATING','RUNNING','PROCESSING'].includes(m.status),'回复仍在生成，请稍后重新采集')
      index.set(mid(m),m)
    }
    function walk(key){
      const path=[],seen=new Set()
      while(key!==null&&!done.has(key)){
        check(!seen.has(key),'消息关系存在循环')
        const m=index.get(key)
        check(m,'缺少较早的消息，请先加载历史')
        seen.add(key);path.push(key);key=parent(m)
      }
      for(const id of path)done.add(id)
      return path.reverse()
    }
    const visible=walk(String(s.current_message_id))
    for(const key of index.keys())walk(key)
    return {index,visible}
  }
  const hex=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('')
  async function checkpoint(id,rows,visible,base){
    const records=[...(base?.records||[]),...await Promise.all(rows.map(async m=>[mid(m),await hex(row(m))]))]
    const tail=[...(base?.tail||[]),...visible].slice(-2)
    return {id,records,tail,key:await hex([id,records,tail])}
  }
  async function pack(page,base){
    check(!page.cache_control||page.cache_control==='REPLACE','收到缓存差量，尚不能确认完整历史')
    check(!page.has_more,'历史尚未加载完整')
    const s=session(page.chat_session),rows=page.chat_messages.map(row)
    const {visible}=tree(s,rows)
    const id=shiyePlatforms.key('deepseek',s.id)
    const full={archiveVersion:1,platform:'deepseek',kind:'deepseek-full-v1',version:1,
      conversationId:id,session:s,messages:rows,exportedAt:new Date().toISOString()}
    const point=await checkpoint(id,rows,visible)
    if(!base||base.id!==id)return full
    if(base.key===point.key)return base.titleHash===await hex(s.title??'')?null:full
    const n=base.records.length,suffix=rows.slice(n)
    if(!suffix.length||!base.records.every(([key,h],i)=>point.records[i]?.[0]===key&&point.records[i][1]===h))return full
    // Only a linear continuation of the previously visible leaf is appendable.
    if(!suffix.every((m,i)=>parent(m)===(i?mid(suffix[i-1]):base.tail.at(-1)))||
       mid(suffix.at(-1))!==String(s.current_message_id))return full
    return {...full,kind:'deepseek-delta-v1',messages:suffix,baseKey:base.key,nextKey:point.key}
  }
  return {check,pick,cleanUrl,row,session,mid,parent,valid,tree,checkpoint,pack,hex}
})()
