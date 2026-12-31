if(typeof importScripts==='function')importScripts('platforms.js','local.js','outbox.js');
async function handleTab(tab,action,expected){
  if(typeof tab.id!=='number') return;
  try {
    const address=new URL(tab.url||'about:blank');
    if(address.origin==='http://127.0.0.1:4175'&&address.pathname==='/'){
      const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
        if(document.title!=='离线对话查看器'||!document.querySelector('.local-list'))return null;
        const entries=Object.keys(localStorage).filter(k=>/^archive\.(active$|v2\/|demo\.v1\/|press\.v1\/)/.test(k))
          .sort().map(k=>[k,localStorage.getItem(k)]);
        return {entries,time:Date.now()};
      }});
      if(result)await archiveSetting('legacy',result);
    }
    const target=shiyePlatforms.resolve(address.href)
    if(action==='capture'&&(!target||expected!==target.id))throw Error('tab changed')
    if(action==='view'||!target){
      await openViewer(true);
      await chrome.runtime.sendMessage({type:'archive-migrate'}).catch(()=>{});
      return;
    }
    const nonce=crypto.randomUUID()
    if(target.adapter.id==='deepseek')await archiveSetting('ds-click/'+tab.id,{id:target.id,nonce,at:Date.now()})
    await chrome.scripting.executeScript({target:{tabId:tab.id},func:target.adapter.start,args:[target.sourceId,nonce]});
    await chrome.action.setBadgeText({tabId:tab.id,text:''});
    await chrome.action.setTitle({tabId:tab.id,title:'拾页 · 采集或查看已保存会话'});
  } catch {
    await chrome.action.setBadgeText({tabId:tab.id,text:'!' });
    await chrome.action.setTitle({tabId:tab.id,title:'请先打开已登录的受支持对话，再点击扩展'});
    throw Error("operation failed")
  }
}

// Extension-private storage. Only the local viewer can advance a checkpoint.
async function checkpoint(id,point){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('archive-index',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('points');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('points',point||point===null?'readwrite':'readonly');
      const store=tx.objectStore('points'),read=store.get(id);
      read.onsuccess=()=>{
        if(point===null)store.delete(id);
        if(point&&read.result?.key!==point.key)store.put(point,id);
      };
      tx.oncomplete=()=>resolve(point||point===null?{ok:true}:{point:read.result});
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close()}
}

// A one-shot ticket binds resource reads to the top-level document that started capture.
const dsJobs=new Map()
async function dsFile({fileId,path,image,size}){
  if(typeof path!=='string'||path.length>8192||!/^\/(?:api\/)?file\?/.test(path))return {status:'path'}
  const u=new URL('https://files.deepseeksvc.com/api'+path.replace(/^\/api\//,'/'))
  const sameFile=value=>typeof value==='string'&&value.length>0&&(value===fileId||/^file-[a-f0-9-]{36}$/i.test(fileId)&&value===fileId.slice(5))
  if(u.pathname!=='/api/file'||u.searchParams.getAll('file_id').length!==1||
     !sameFile(u.searchParams.get('file_id')))return {status:'mismatch'}
  if(!u.searchParams.has('state')||u.hash)return {status:'path'}
  const limit=20*1024*1024
  if(!image&&size>limit)return {status:'oversize'}
  for(const mode of image?['r','p']:['r']){
    u.searchParams.set('ty',mode)
    const r=await fetch(u.href,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)})
    if(!r.ok||!r.body){
      if(mode==='r'&&image&&[400,404,415,422].includes(r.status))continue
      return {status:[404,410].includes(r.status)?'expired':[401,403].includes(r.status)?'denied':'failed'}
    }
    const reader=r.body.getReader()
    let binary=''
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      if(binary.length+value.length>limit){await reader.cancel();return {status:'oversize'}}
      for(let i=0;i<value.length;i+=16384)binary+=String.fromCharCode(...value.subarray(i,i+16384))
    }
    if(!binary.length||mode==='r'&&size>0&&binary.length!==size){
      if(image&&mode==='r')continue
      return {status:'corrupt'}
    }
    if(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|Bearer\s+[\w.~-]{24,}|(?:accessToken|sessionToken|refresh_token|__Secure-next-auth\.session-token)[^\w]{1,20}[\w.-]{24,}/i.test(binary))return {status:'protected'}
    const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0))
    let mime=''
    if(image){
      mime=binary.startsWith('\x89PNG\r\n\x1a\n')?'image/png':binary.startsWith('\xff\xd8\xff')?'image/jpeg':
        /^GIF8[79]a/.test(binary)?'image/gif':/^RIFF[\s\S]{4}WEBP/.test(binary)?'image/webp':
        binary.slice(4,12)==='ftypavif'?'image/avif':''
      if(!mime){if(mode==='r')continue;return {status:'failed'}}
    }
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
    return {status:'saved',bytes:btoa(binary),size:bytes.length,sha256,mime,preview:mode==='p'}
  }
  return {status:'failed'}
}
const imageTypes=new Set(['image/png','image/jpeg','image/webp','image/gif','image/avif']);
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message?.type==='shiye-menu'&&sender.url===chrome.runtime.getURL('menu.html')&&sender.id===chrome.runtime.id){
    if(!['capture','view'].includes(message.action))return
    chrome.tabs.get(message.tabId).then(tab=>{
      if(!tab.active)throw Error('inactive')
      return handleTab(tab,message.action,message.expected)
    }).then(()=>reply({ok:true}),()=>reply({ok:false}))
    return true
  }
  if(sender.frameId===0&&sender.tab&&message?.type==='archive-forget'&&sender.url===viewerUrl()&&shiyePlatforms.validKey(message.id)){
    checkpoint(message.id,null).then(reply,()=>reply({ok:false}));
    return true;
  }
  if(sender.frameId===0&&sender.tab&&message?.type==='archive-commit'&&sender.url===viewerUrl()){
    const p=message.point,valid=s=>typeof s==='string'&&/^[\w-]{1,128}$/.test(s);
    if(!shiyePlatforms.validKey(p?.id)||!Array.isArray(p.records)||!p.records.length||p.records.length>100000||
       !Array.isArray(p.tail)||!p.tail.length||p.tail.length>2||!p.tail.every(valid)||
       !p.records.every(r=>Array.isArray(r)&&r.length===2&&valid(r[0])&&/^[0-9a-f]{64}$/.test(r[1]))||
       !/^[0-9a-f]{64}$/.test(p.key))return;
    const extra=p.id.startsWith('deepseek.')&&/^[0-9a-f]{64}$/.test(p.titleHash)?{titleHash:p.titleHash}:{}
    checkpoint(p.id,{id:p.id,records:p.records,tail:p.tail,key:p.key,...extra}).then(reply,()=>reply({ok:false}));
    return true;
  }
  if(message?.type==='ds-file'&&sender.origin==='https://chat.deepseek.com'&&shiyePlatforms.accepts(sender,message.id)){
    const job=dsJobs.get(sender.documentId)
    if(!job||job.id!==message.id||job.until<Date.now())return
    dsFile(message).then(reply,()=>reply({status:'failed'}))
    return true
  }
  if(message?.type==='ds-click'&&shiyePlatforms.accepts(sender,message.id)&&sender.origin==='https://chat.deepseek.com'){
    const k='ds-click/'+sender.tab.id
    archiveSetting(k).then(async ticket=>{
      const ok=!!ticket&&ticket.id===message.id&&ticket.nonce===message.nonce&&Date.now()-ticket.at<90000
      if(ok){
          await archiveSetting(k,null)
          dsJobs.set(sender.documentId,{id:message.id,until:Date.now()+300000})
          setTimeout(()=>dsJobs.delete(sender.documentId),300000)
        }
      reply(ok)
    }).catch(()=>reply(false))
    return true
  }
  if(message?.type==='archive-point'&&shiyePlatforms.accepts(sender,message.id)){
    checkpoint(message.id).then(reply,()=>reply({}));
    return true;
  }
  // Pace active collection jobs when Chrome batches page timers.
  // No tab activation, injection or navigation is performed by this request.
  if(message?.type==='archive-step'&&shiyePlatforms.accepts(sender,message.id)){
    setTimeout(()=>reply({ok:true}),180);
    return true;
  }
  if(message?.type==='archive-is-active'&&sender.origin==='https://chatgpt.com'&&sender.frameId===0&&typeof sender.tab?.id==='number'){
    chrome.tabs.query({windowId:sender.tab.windowId,active:true})
      .then(([t])=>reply({active:t?.id===sender.tab.id}),()=>reply({active:false}));
    return true;
  }
  if(message?.type==='archive-visible-icons'){
    const {tab,origin,frameId}=sender,{boxes,width,height}=message;
    if(origin!=='https://chatgpt.com'||frameId!==0||typeof tab?.id!=='number'||!Array.isArray(boxes)||!boxes.length||boxes.length>24||
       ![width,height].every(n=>Number.isFinite(n)&&n>100)||
       !boxes.every(b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]>=0&&b[1]>=0&&b[2]>=6&&b[3]>=6&&b[2]<=40&&b[3]<=40&&b[0]+b[2]<=width&&b[1]+b[3]<=height))return;
    (async()=>{
      const active=async()=>{
        const [a]=await chrome.tabs.query({windowId:tab.windowId,active:true});
        return a?.id===tab.id&&a.url===tab.url&&a.url?.startsWith('https://chatgpt.com/');
      };
      if(!await active())return {error:'inactive'};
      const png=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
      if(!await active())return {error:'inactive'};
      const bitmap=await createImageBitmap(await (await fetch(png)).blob());
      try{
        const sx=bitmap.width/width,sy=bitmap.height/height;
        if(Math.abs(sx-sy)>.02)return {error:'viewport'};
        const icons=[];
        for(const [x,y,w,h] of boxes){
          const canvas=new OffscreenCanvas(Math.round(w*sx),Math.round(h*sy));
          const ctx=canvas.getContext('2d');
          ctx.drawImage(bitmap,x*sx,y*sy,w*sx,h*sy,0,0,canvas.width,canvas.height);
          const pixels=new Uint32Array(ctx.getImageData(0,0,canvas.width,canvas.height).data.buffer);
          if(pixels.every(v=>v===pixels[0])){icons.push(null);continue}
          const bytes=new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
          icons.push('data:image/png;base64,'+btoa(String.fromCharCode(...bytes)));
        }
        return {icons};
      }finally{bitmap.close()}
    })().then(reply,e=>reply({error:/MAX_CAPTURE/.test(e.message)?'quota':/permission|activeTab/i.test(e.message)?'permission':'capture'}));
    return true;
  }
  if(message?.type!=='capture-visible-image'||typeof sender.tab?.id!=='number'||sender.origin!=='https://chatgpt.com') return;
  let url;
  try {url=new URL(message.url);} catch {return;}
  if(url.origin!=='https://images.openai.com'||url.username||url.password) return;
  (async()=>{
    const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
    const type=response.headers.get('content-type')?.split(';')[0];
    if(!response.ok||!imageTypes.has(type)||!response.body) throw Error('图片服务器返回 '+response.status+' 或不支持的格式');
    const reader=response.body.getReader();
    const maximum=8*1024*1024;
    let length=0;
    const chunks=[];
    try {
      while(true) {
        const {value,done}=await reader.read();
        if(done) break;
        length+=value.length;
        if(length>maximum) throw Error('图片超过单张归档上限');
        chunks.push(value);
      }
    } finally {await reader.cancel().catch(()=>{});}
    const bytes=new Uint8Array(length);
    let offset=0;
    for(const chunk of chunks) {bytes.set(chunk,offset);offset+=chunk.length;}
    let binary='';
    for(let index=0;index<bytes.length;index+=16384) {
      binary+=String.fromCharCode(...bytes.subarray(index,index+16384));
    }
    return 'data:'+type+';base64,'+btoa(binary);
  })().then(data=>reply({data}),error=>reply({error:error.message}));
  return true;
});
