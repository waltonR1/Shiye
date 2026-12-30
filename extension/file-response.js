// Observe the site's own download action. Never export the request or its temporary URL.
function observeFileResponse(original,here){
  const active=new Map(),blobOwners=new Map(),uncertain=new Set();
  const unique=test=>{
    const items=[...active.values()].filter(test);
    return items.length===1?items[0]:null;
  };
  // The app can reuse an already prepared browser download without a new metadata request.
  const click=HTMLAnchorElement.prototype.click;
  function observeClick(...args){
    // One mounted message group at a time. Ignore delayed filename-only
    // results after a timeout and never reuse a blob across versions.
    const item=unique(a=>a.name===this.download);
    if(item&&here()&&this.href.startsWith('blob:'+location.origin+'/')&&
       !uncertain.has(item.name)&&(!blobOwners.has(this.href)||blobOwners.get(this.href)===item.id)){
      blobOwners.set(this.href,item.id);
      original.call(window,this.href).then(r=>inspect(r,item)).catch(()=>{});
    }
    return click.apply(this,args);
  }
  HTMLAnchorElement.prototype.click=observeClick;
  window.addEventListener('archive-stop',()=>{
    if(HTMLAnchorElement.prototype.click===observeClick)HTMLAnchorElement.prototype.click=click;
  },{once:true});
  window.addEventListener('archive-file-start',e=>{
    try{
      const a=JSON.parse(e.detail);
      if(here()&&a.key&&a.id)active.set(a.key,a);
    }catch{}
  });
  window.addEventListener('archive-file-end',e=>{
    const item=active.get(e.detail);
    if(item)uncertain.add(item.name);
    active.delete(e.detail);
  });
  window.addEventListener('archive-stop',()=>{active.clear();blobOwners.clear();uncertain.clear()});
  // Mark an in-flight native body fetch before its response arrives.
  // No request parameters leave the page.
  const inFlight=new Map();
  inspect.started=url=>{
    if(!active.size)return;
    inFlight.set(url,(inFlight.get(url)||0)+1);
    return ()=>{
      const count=inFlight.get(url);
      if(count>1)inFlight.set(url,count-1);
      else inFlight.delete(url);
    };
  };
  return inspect;
  async function inspect(r,blobItem){
    if(!active.size||!r.url)return;
    const url=new URL(r.url);
    const parts=url.pathname.split('/');
    const a=blobItem||unique(v=>v.url===url.href)||unique(v=>[v.id,v.library].some(k=>k&&parts.includes(k)));
    if(!a||!here()||!a.id)return;
    const send=(status,bytes)=>{
      if(active.get(a.key)!==a||!here())return;
      active.delete(a.key);
      window.dispatchEvent(new CustomEvent('archive-file-result',{detail:JSON.stringify({key:a.key,status,bytes,via:blobItem?'blob':'response'})}));
    };
    try{
      const download=a.url===url.href;
      if(!blobItem&&!download&&url.origin!==location.origin)return;
      // File viewers also request previews with the same ID. A failed preview
      // must not consume the pending download or mark an upload as expired.
      if(!r.ok&&a.expectedSize)return;
      if(!r.ok)return send([404,410].includes(r.status)?'expired':[401,403].includes(r.status)?'denied':'failed');
      const type=r.headers.get('content-type')||'';
      let body;
      if(download){
        if(a.reading)return;
        a.reading=true;
        body=r.clone();
      }else if(blobItem)body=r;
      else if(type.includes('application/json')&&!r.headers.has('content-disposition')){
        const result=await r.clone().json();
        if(!result.download_url)return;
        const u=new URL(result.download_url,location.origin);
        if(u.protocol!=='https:'||u.username||u.password||!(u.origin===location.origin||u.hostname.endsWith('.oaiusercontent.com')))return send('unconfirmed');
        // Prefer the site's own fetch. Only follow the approved URL if no
        // observable body arrived (e.g. the site used a native anchor).
        if(active.get(a.key)!==a||a.url)return;
        a.url=u.href;
        await new Promise(resolve=>setTimeout(resolve,350));
        for(let n=0;n<60&&inFlight.has(a.url)&&!a.reading&&active.get(a.key)===a;n++)
          await new Promise(resolve=>setTimeout(resolve,100));
        if(active.get(a.key)!==a||a.reading||!here())return;
        a.reading=true;
        body=await original.call(window,u.href,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000)});
      }else if(r.headers.has('content-disposition'))body=r.clone();
      else return;
      if(!body.ok&&a.expectedSize)return;
      if(!body.ok)return send([404,410].includes(body.status)?'expired':[401,403].includes(body.status)?'denied':'failed');
      const htmlUpload=a.expectedSize>0&&a.mime==='text/html'&&/\.html?$/i.test(a.name);
      if(!body.body||(!htmlUpload&&/text\/html/i.test(body.headers.get('content-type')||'')))return send('failed');
      const stream=body.body.getReader();
      let binary='';
      while(true){
        const {done,value}=await stream.read();if(done)break;
        if(binary.length+value.length>20*1024*1024){stream.cancel();return send('oversize')}
        for(let i=0;i<value.length;i+=16384)binary+=String.fromCharCode(...value.subarray(i,i+16384));
      }
      if(!binary||(!htmlUpload&&/^\s*(?:<!doctype html|<html)/i.test(binary))||(/\.zip$/i.test(a.name)&&!binary.startsWith('PK')))return send('failed');
      if(a.expectedSize&&binary.length!==a.expectedSize)return;
      // A user-uploaded saved webpage can contain an embedded authenticated session.
      if(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|Bearer\s+[\w.~-]{24,}|(?:accessToken|sessionToken|refresh_token|__Secure-next-auth\.session-token)[^\w]{1,20}[\w.-]{24,}/i.test(binary))return send('protected');
      send('saved',btoa(binary));
    }catch{if(!a.expectedSize)send('unconfirmed')}
  };
}
