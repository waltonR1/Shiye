if(typeof importScripts==='function')importScripts('local.js','outbox.js');
chrome.action.onClicked.addListener(async tab=>{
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
    if(address.origin!=='https://chatgpt.com'||! /\/c\/[\w-]+\/?$/.test(address.pathname)){
      await openViewer(true);
      await chrome.runtime.sendMessage({type:'archive-migrate'}).catch(()=>{});
      return;
    }
    await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
      const id=location.pathname.match(/\/c\/([\w-]+)\/?$/)?.[1];
      const panel=document.getElementById('local-archive-capture-panel');
      if(!id||panel&&panel.dataset.finished!=='true') return;
      if(document.querySelector('[data-testid=stop-button]')||document.querySelector('#prompt-textarea')?.textContent.trim()){
        alert('请先保留草稿并等待回复完成，再开始采集。');return;
      }
      sessionStorage.setItem('local-archive-once',id+'|'+Date.now());
      location.reload();
    }});
    await chrome.action.setBadgeText({tabId:tab.id,text:''});
    await chrome.action.setTitle({tabId:tab.id,title:'开始或查看本地采集'});
  } catch {
    await chrome.action.setBadgeText({tabId:tab.id,text:'!' });
    await chrome.action.setTitle({tabId:tab.id,title:'请先打开已登录的 ChatGPT 对话，再点击扩展'});
  }
});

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
        if(point&&(!read.result||read.result.records.length<=point.records.length)&&read.result?.key!==point.key)store.put(point,id);
      };
      tx.oncomplete=()=>resolve(point||point===null?{ok:true}:{point:read.result});
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close()}
}
const imageTypes=new Set(['image/png','image/jpeg','image/webp','image/gif','image/avif']);
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.frameId===0&&sender.tab&&message?.type==='archive-forget'&&sender.url===viewerUrl()&&/^[\w-]{1,128}$/.test(message.id)){
    checkpoint(message.id,null).then(reply,()=>reply({ok:false}));
    return true;
  }
  if(sender.frameId===0&&sender.tab&&message?.type==='archive-commit'&&sender.url===viewerUrl()){
    const p=message.point,valid=s=>typeof s==='string'&&/^[\w-]{1,128}$/.test(s);
    if(!valid(p?.id)||!Array.isArray(p.records)||!p.records.length||p.records.length>100000||
       !Array.isArray(p.tail)||!p.tail.length||p.tail.length>2||!p.tail.every(valid)||
       !p.records.every(r=>Array.isArray(r)&&r.length===2&&valid(r[0])&&/^[0-9a-f]{64}$/.test(r[1]))||
       !/^[0-9a-f]{64}$/.test(p.key))return;
    checkpoint(p.id,{id:p.id,records:p.records,tail:p.tail,key:p.key}).then(reply,()=>reply({ok:false}));
    return true;
  }
  if(sender.frameId===0&&sender.tab&&message?.type==='archive-point'&&sender.origin==='https://chatgpt.com'&&
     new URL(sender.url).pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]===message.id&&message.id){
    checkpoint(message.id).then(reply,()=>reply({}));
    return true;
  }
  // Pace active collection jobs when Chrome batches page timers.
  // No tab activation, injection or navigation is performed by this request.
  if(message?.type==='archive-step'&&sender.frameId===0&&sender.origin==='https://chatgpt.com'&&
     sender.tab&&new URL(sender.url).pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]===message.id&&message.id){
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
