(()=>{
  const target=shiyePlatforms.resolve(location.href)
  const [source,at,nonce]=(sessionStorage.getItem('shiye.deepseek.once')||'').split('|')
  if(!target||target.adapter.id!=='deepseek'||source!==target.sourceId||!nonce||!(Date.now()-Number(at)<90000))return
  const id=target.id,ds=shiyeDeepSeek
  const here=()=>shiyePlatforms.resolve(location.href)?.id===id
  const send=(type,body={})=>chrome.runtime.sendMessage({type,id,...body})
  const ticket=send('ds-click',{nonce}).catch(()=>false)
  let running=false,closed=false,raw,last,timer
  const host=document.createElement('div'),shadow=host.attachShadow({mode:'closed'})
  host.id='shiye-deepseek'
  shadow.innerHTML='<style>:host{position:fixed;right:18px;bottom:24px;z-index:2147483646;display:block}section{font:14px/1.6 system-ui;color:#202124;background:white;border:1px solid #ddd;border-radius:16px;box-shadow:0 8px 28px #0002;width:285px;padding:16px}p{margin:8px 0 12px}button{border:1px solid #ddd;background:white;border-radius:8px;color:inherit;padding:6px 10px;margin-right:8px;cursor:pointer}button:disabled{opacity:.45}</style><section><strong>拾页 · DeepSeek</strong><p role="status">等待当前会话的历史响应…</p><button disabled>导出采集包</button><button>关闭</button></section>'
  const version=chrome.runtime.getManifest().version
  shadow.querySelector('strong').textContent+=' '+version
  const [download,close]=shadow.querySelectorAll('button')
  const show=text=>{shadow.querySelector('p').textContent=text}
  function stop(){
    clearTimeout(timer)
    window.removeEventListener('shiye-deepseek-history',receive)
    window.dispatchEvent(new Event('shiye-deepseek-stop'))
  }
  close.onclick=()=>{closed=true;stop();host.remove()}
  download.onclick=()=>{
    if(!raw)return
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(raw)],{type:'application/json'}))
    a.download='Shiye-DeepSeek-'+(raw.kind==='deepseek-review'?'review-':'')+Date.now()+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  async function transfer(pkg){
    const text=JSON.stringify(pkg),digest=await ds.hex(pkg),size=512*1024,count=Math.ceil(text.length/size)
    if(count>256)throw Error('会话过大，请手动导出')
    for(let index=0;index<count;index++){
      if(!here()||closed)throw Error('会话已切换')
      const ack=await send('archive-stage',{index,digest,part:text.slice(index*size,(index+1)*size)})
      if(!ack?.ok)throw Error('传输失败，请手动导出')
    }
    return send('archive-finish',{digest,count})
  }
  async function collect(page){
    const jobs=new Map(),list=[]
    for(const m of page.chat_messages)for(const f of m.fragments||[])for(const x of f.files||[]){
      list.push(x)
    }
    let n=0,done=0
    const progress=()=>show('正在读取附件和图片 · '+done+' / '+list.length)
    async function next(){
      while(n<list.length&&here()&&!closed){
        const x=list[n++],fileId=String(x.id??x.file_id??''),path=x.signed_path
        const key=JSON.stringify([fileId,x.file_size,!!x.is_image])
        if(!fileId||!path)x.asset={status:'missing'}
        else{
          if(!jobs.has(key))jobs.set(key,send('ds-file',{fileId,path:typeof path==='string'?path.replace(/^https:\/\/files\.deepseeksvc\.com\//,'/'):null,size:x.file_size,image:!!x.is_image})
            .catch(()=>null))
          x.asset=await jobs.get(key)||{status:'failed'}
        }
        done++
        progress()
      }
    }
    if(!list.length)return ''
    progress()
    await Promise.all([next(),next()])
    const saved=list.filter(x=>x.asset?.status==='saved').length
    return ' · 附件和图片 '+saved+'/'+list.length+'（含预览 '+list.filter(x=>x.asset?.preview).length+'）'
  }
  async function receive(event){
    if(!here()||running||closed||typeof event.detail!=='string')return
    let page
    try{page=JSON.parse(event.detail)}catch{return}
    if(page.nonce!==nonce||page.chat_session?.id!==source||!Array.isArray(page.chat_messages))return
    last=page
    if(!await ticket||running||closed||!here())return
    running=true
    clearTimeout(timer)
    try{
      const current=last
      download.disabled=true
      for(const m of current.chat_messages)for(const f of m.fragments||[])for(const x of f.files||[])delete x.asset
      raw={collectorVersion:version,kind:'deepseek-review',platform:'deepseek',archiveVersion:1,session:ds.session(current.chat_session),
        messages:current.chat_messages.map(ds.row),has_more:!!current.has_more,cache:typeof current.cache_control==='string'?current.cache_control:undefined}
      let summary=''
      if(!current.has_more&&(!current.cache_control||current.cache_control==='REPLACE')){
        summary=await collect(current)
        raw.messages=current.chat_messages.map(ds.row)
      }
      download.disabled=false
      download.textContent='导出待核对包'
      const base=(await send('archive-point'))?.point
      const pkg=await ds.pack(current,base)
      if(!here()||closed)return
      if(!pkg){stop();raw=await ds.pack(current);raw.collectorVersion=version;download.textContent='导出全量包';show('记录未变化，无需重复保存'+summary);return}
      raw=pkg
      raw.collectorVersion=version
      const count=ds.tree(pkg.session,current.chat_messages).visible.length
      const title=(pkg.baseKey?'增量 '+pkg.messages.length+' 条':'全量')+' · 当前分支 '+count+' 条 / 全树 '+current.chat_messages.length+' 条'+summary
      download.textContent='导出采集包'
      stop()
      show(title+' · 正在同步…')
      const r=await transfer(pkg)
      show(title+(r?.saved?(r.ok?' · 已保存并同步':' · 已落盘，未合并'):r?.pending?' · 已暂存，请在查看器授权目录':' · 请手动导出'))
    }catch(e){
      show((e.message||'采集失败')+'，未确认完成')
      if(last!==page&&!closed){running=false;return receive({detail:JSON.stringify(last)})}
      running=false
    }
  }
  window.addEventListener('shiye-deepseek-history',receive)
  ticket.then(ok=>{
    if(!ok||closed){stop();return}
    const mount=()=>{if(!closed&&here())document.documentElement.append(host)}
    if(document.documentElement)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true})
    setTimeout(()=>{if(sessionStorage.getItem('shiye.deepseek.once')?.endsWith(nonce))sessionStorage.removeItem('shiye.deepseek.once')},1000)
    if(!last)timer=setTimeout(()=>show('尚未收到匹配的历史响应，请检查会话是否已加载。未标为完成。'),20000)
  })
})()
