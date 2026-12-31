// Observe only the same-session history GET during a one-shot capture.
// No new endpoint, request headers, stored tokens or background credentials.
(()=>{
  const [id,at,nonce]=(sessionStorage.getItem('shiye.deepseek.once')||'').split('|')
  const here=()=>id&&location.pathname.replace(/\/$/,'')==='/a/chat/s/'+id
  if(!here()||!nonce||!(Date.now()-Number(at)<90000))return
  let active=true,requested=false
  function route(url){
    if(!active||!here())return
    try{
      const u=new URL(url,location.origin)
      if(u.origin===location.origin&&!u.username&&!u.password&&u.pathname==='/api/v0/chat/history_messages'&&
         u.searchParams.getAll('chat_session_id').length===1&&u.searchParams.get('chat_session_id')===id)return u
    }catch{}
  }
  function full(url){
    const u=route(url)
    if(!u||requested)return
    u.searchParams.set('cache_version','0')
    u.searchParams.set('cache_reset_at','0')
    requested=true
    return u.href
  }
  function deliver(body,transport){
    const page=body?.data?.biz_data
    if(!active||!here()||page?.chat_session?.id!==id||!Array.isArray(page.chat_messages))return
    const {chat_session,chat_messages,has_more,cache_control}=page
    window.dispatchEvent(new CustomEvent('shiye-deepseek-history',{detail:JSON.stringify({nonce,chat_session,chat_messages,has_more,cache_control,transport})}))
  }
  const native=window.fetch,open=XMLHttpRequest.prototype.open
  function observe(input,init){
    const args=[...arguments]
    const req=input instanceof Request
    const method=init?.method||(req?input.method:'GET')
    if(method.toUpperCase()==='GET'){
      const url=full(req?input.url:input)
      if(url){try{args[0]=req?new Request(url,input):url}catch{requested=false}}
    }
    const result=native.apply(this,args)
    result.then(r=>{if(r.ok&&route(r.url))return r.clone().json().then(body=>deliver(body,'fetch'))}).catch(()=>{})
    return result
  }
  function watch(method,url){
    const args=[...arguments]
    if(method.toUpperCase()==='GET'&&route(url)){
      args[1]=full(url)||url
      this.addEventListener('load',()=>{
        if(this.status!==200||!route(this.responseURL))return
        try{deliver(this.responseType==='json'?this.response:JSON.parse(this.responseText),'xhr')}catch{}
      },{once:true})
    }
    return open.apply(this,args)
  }
  window.fetch=observe
  XMLHttpRequest.prototype.open=watch
  function stop(){
    active=false
    if(window.fetch===observe)window.fetch=native
    if(XMLHttpRequest.prototype.open===watch)XMLHttpRequest.prototype.open=open
    window.removeEventListener('shiye-deepseek-stop',stop)
  }
  window.addEventListener('shiye-deepseek-stop',stop)
  setTimeout(stop,180000)
})()
