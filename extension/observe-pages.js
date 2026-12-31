(()=>{
  const [id,time]=(sessionStorage.getItem('local-archive-once')||'').split('|');
  const here=()=>location.pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]===id;
  if(!id||!here()||!(Date.now()-Number(time)<60000))return;
  const original=window.fetch,originalSend=XMLHttpRequest.prototype.send;
  const inspectFile=observeFileResponse(original,here);
  let stopped=false,enabled=false,job,active=false,request,timer,blocked=false;
  const received=new Set(),inFlight=new Set();
  const clock=()=>Math.round(performance.timeOrigin+performance.now());
  const same=u=>u.origin===location.origin&&u.pathname.split('/').includes(id);
  const route=u=>same(u)&&u.pathname.endsWith('/'+id+'/messages')&&u.searchParams.has('before');
  const report=code=>window.dispatchEvent(new CustomEvent('archive-reader',{detail:code}));
  function cancel(){
    enabled=false;clearTimeout(timer);request?.abort();
  }
  function halt(code){
    blocked=true;job=null;cancel();report(code);
  }
  // Only follow the site's own successful same-conversation GET and server cursor.
  // Keep the native request context local. Never serialize URLs or headers.
  function queue(){
    clearTimeout(timer);
    if(!enabled||active||!job||blocked||stopped||!here())return;
    timer=setTimeout(advance,800);
  }
  async function advance(){
    if(!enabled||!job||active||blocked||stopped||!here())return;
    const {url,options}=job;
    const before=url.searchParams.get('before');
    if(received.has(before)||inFlight.has(before))return;
    active=true;
    const controller=request=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),15000);
    try{
      const started=clock();
      const r=await original.call(window,url.href,{...options,method:'GET',mode:'same-origin',redirect:'error',signal:controller.signal});
      const headers=clock();
      if(!r.ok){halt('http-'+r.status);return}
      const data=await r.json();
      if(enabled&&!stopped&&here()&&!send(url,data,started,headers,'reader',options))halt('invalid');
    }catch{if(enabled)halt('unavailable')}
    finally{clearTimeout(timeout);request=null;active=false;queue()}
  }
  function send(u,value,started,headers,source,options){
    if(!stopped&&here()&&same(u)&&u.pathname.endsWith('/'+id+'/versions')&&Array.isArray(value)){
      window.dispatchEvent(new CustomEvent('archive-versions',{detail:JSON.stringify({id,versions:value})}))
      return true
    }
    if(stopped||!here()||!same(u)||!Array.isArray(value?.messages)||!value.page_info||
       value.conversation_id&&value.conversation_id!==id)return false;
    const {messages,page_info,conversation_id,title,current_node,create_time,update_time}=value;
    const before=u.searchParams.get('before'),parsed=clock();
    // Resource Timing uses the browser's receive time even when page JS is delayed.
    const entry=performance.getEntriesByName(u.href,'resource').filter(e=>
      Math.round(performance.timeOrigin+e.startTime)>=started-3&&e.responseEnd>0).at(-1);
    const responseEnd=entry?Math.round(performance.timeOrigin+entry.responseEnd):null;
    const trace={started,headersAt:headers,responseEnd,parsed,source};
    const valid=messages.length&&messages[0]?.id===page_info.start_cursor&&messages.at(-1)?.id===page_info.end_cursor&&
      typeof page_info.has_previous_page==='boolean'&&typeof page_info.has_next_page==='boolean';
    if(source==='reader'&&(!valid||!page_info.has_next_page))return false;
    window.dispatchEvent(new CustomEvent('archive-page',{detail:JSON.stringify({
      id,before,messages,page_info,conversation_id,title,current_node,create_time,update_time,trace
    })}));
    if(!valid||blocked||received.has(before))return true;
    received.add(before);
    if(!page_info.has_previous_page){job=null;return true}
    const next=page_info.start_cursor;
    if(route(u)&&options&&page_info.has_next_page&&/^[\w-]{1,128}$/.test(next)&&!received.has(next)){
      const url=new URL(u.href);url.searchParams.set('before',next);
      job={url,options};queue();
    }
    return true;
  }
  function fetchHook(...args){
    const started=clock();
    let key,options,done;
    try{
      const [input,init]=args,req=input instanceof Request?input:null;
      const url=new URL(req?req.url:input,location.href);
      done=inspectFile.started(url.href);
      if(route(url)&&(init?.method||req?.method||'GET').toUpperCase()==='GET'){
        key=url.searchParams.get('before');inFlight.add(key);
        options={headers:new Headers(init?.headers??req?.headers),credentials:init?.credentials??req?.credentials??'same-origin'};
      }
    }catch{}
    return original.apply(this,args).then(r=>{
      done?.();
      const headers=clock();
      try{
        inspectFile(r);const u=new URL(r.url);
        if(key&&[401,403,429].includes(r.status))halt('http-'+r.status);
        if(r.ok&&same(u)){
          r.clone().json().then(v=>send(u,v,started,headers,'page',r.redirected?null:options))
            .catch(()=>{}).finally(()=>{if(key)inFlight.delete(key)});
        }else if(key)inFlight.delete(key);
      }catch{if(key)inFlight.delete(key)}
      return r;
    },e=>{done?.();if(key)inFlight.delete(key);throw e});
  }
  function xhrHook(...args){
    const started=clock();
    this.addEventListener('load',()=>{
      try{const u=new URL(this.responseURL);if(same(u))
        send(u,this.responseType==='json'?this.response:JSON.parse(this.responseText),started,null,'xhr');}catch{}
    },{once:true});
    return originalSend.apply(this,args);
  }
  window.fetch=fetchHook;
  XMLHttpRequest.prototype.send=xhrHook;
  window.addEventListener('archive-read-ahead',e=>{
    if(e.detail==='run'&&!blocked&&!stopped&&here()){enabled=true;queue()}
    else {cancel();if(e.detail==='stop')job=null;}
  });
  window.addEventListener('archive-stop',()=>{
    stopped=true;job=null;cancel();
    if(window.fetch===fetchHook)window.fetch=original;
    if(XMLHttpRequest.prototype.send===xhrHook)XMLHttpRequest.prototype.send=originalSend;
  },{once:true});
})();