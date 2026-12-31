(()=>{
  const [id,time]=(sessionStorage.getItem('local-archive-once')||'').split('|');
  const here=()=>shiyePlatforms.resolve(location.href)?.id===id;
  if(!id||!here()||!(Date.now()-Number(time)<60000))return;

  setTimeout(()=>sessionStorage.removeItem('local-archive-once'),500);
  const skip=new Set(),h=archiveHistory(id,skip),snapshots=new Map(),assetReferences=new Map(),images=new Map(),seen=new Set();
  let base,match,conflict='',checkingPoint=true,generation=0;
  const queuedPages=[];
  // Source pages may arrive ahead of the site's virtual list. Only real site
  // responses may drive scroll boundaries, attachment work or finalization.
  const source=archiveHistory(id),requests=[],observed=new Map(),waitsForPage=[];
  let readerStatus='passive',sourceClosed=0,siteClosed=0,expected=null,reason='startup';
  const control=detail=>window.dispatchEvent(new CustomEvent('archive-read-ahead',{detail}));
  window.addEventListener('archive-reader',e=>{
    if(/^(http-\d{3}|invalid|unavailable)$/.test(e.detail))readerStatus=e.detail;
  });
  function acceptPage(p){
    const info=p.trace;delete p.trace;
    const origin=info?.source==='reader'?'reader':info?.source==='xhr'?'xhr':'page';
    if(base&&origin==='reader')return false;
    const now=Date.now(),valid=t=>Number.isSafeInteger(t)&&t>=Number(time)-1000&&t<=now+100? t:null;
    const row={before:p.before||null,source:origin,started:valid(info?.started),headersAt:valid(info?.headersAt),
      responseEnd:valid(info?.responseEnd),parsed:valid(info?.parsed),accepted:now,hidden:document.hidden};
    requests.push(row);
    if(!base){
      source.add(p);
      if(origin==='reader')readerStatus='reading';
      if(!sourceClosed&&source.check().complete)sourceClosed=now;
      if(source.errors.size){readerStatus='conflict';control('stop')}
    }
    if(origin==='reader')return false;
    h.add(p);
    versions?.observe(p.messages.filter(m=>h.visible.has(m.id)));
    if(!observed.has(row.before))observed.set(row.before,row);
    if(!siteClosed&&h.check().complete)siteClosed=now;
    return true;
  }
  function recordWait(from,to){
    if(to<=from)return;
    const prev=waitsForPage.at(-1);
    if(prev&&prev.end===from&&prev.before===expected&&prev.hidden===hidden&&prev.reason===reason)prev.end=to;
    else waitsForPage.push({start:from,end:to,before:expected,hidden,reason});
  }
  function pagination(){
    const bins={};
    const add=(key,ms,hide)=>{
      const b=bins[key]??={ms:0,hiddenMs:0};
      b.ms+=ms;if(hide)b.hiddenMs+=ms;
    };
    for(const span of waitsForPage){
      const {start,end,before,hidden,reason}=span;
      const r=observed.get(before);
      if(reason==='container'||!r?.started){add(reason==='container'?'container':'unknown',end-start,hidden);continue}
      const finish=r.responseEnd||r.parsed||r.accepted;
      const cut=(t,lo)=>Math.max(lo,Math.min(end,t));
      const sent=cut(r.started,start),done=cut(finish,sent),parsed=cut(r.accepted,done);
      add('beforeRequest',sent-start,hidden);
      add(r.responseEnd?'loading':'loadingAndParsing',done-sent,hidden);
      add('delivery',parsed-done,hidden);
      add('afterResponse',end-parsed,hidden);
    }
    return {readerStatus,sourceClosed,siteClosed,bins,requests,waits:waitsForPage};
  }

  let pending=0,thread,observer,state='running',down=false,started=false,stable=0,round=1;
  const waits=new Map(),trace=[];
  let lastTop=null,jumps=0;
  const clean=(k,v)=>/^(?:.*(?:token|password|cookie|authorization|secret|signature|api_key)|headers)$/i.test(k)?undefined:
    typeof v==='string'?v.replace(/(https?:\/\/[^\s"<>?]+)\?[^\s"<>]*(?:signature|sig|token|credential|auth|key)=[^\s"<>]*/gi,'$1'):v;
  const versions=globalThis.shiyeVersions?.(id,()=>here()&&state!=='closed',clean);
  function receive(e){
    if(!here()||state==='closed')return;
    if(checkingPoint){queuedPages.push(e.detail);return}
    try{
      if(!acceptPage(JSON.parse(e.detail,clean)))return;docs.sync();pictures.sync();
      if(base){
        const stamp=++generation;
        match=null;stable=0;
        archiveCheckpoint.match(base,h.check(),h.pages).then(result=>{
          if(stamp===generation)match=result;
        },e=>{if(stamp===generation){
            if(/历史分支不一致|历史顺序改变/.test(e.message)&&here()&&state==='running'){full.click();return}
            conflict=e.message
          }});
      }
    }catch{h.errors.add('响应解析失败');}
  }
  window.addEventListener('archive-page',receive);
  const panelId='local-archive-capture-panel',extensionMode=true;
  const panel=document.createElement('div');
  panel.id=panelId;
  panel.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const shadow=panel.attachShadow({mode:'closed'});
  shadow.innerHTML=`<style>
    :host{color-scheme:light dark;all:initial}
    section{--ink:#202422;--muted:#656e69;--line:#e5e8e6;--card:#fff;--tint:#f5f7f6;--accent:#08775c;--warn:#98580c;
      box-sizing:border-box;width:min(350px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;
      padding:16px;color:var(--ink);background:var(--card);font:13px/1.55 system-ui,"Microsoft YaHei",sans-serif;
      border:1px solid var(--line);border-radius:18px;box-shadow:0 10px 38px #101f191f,0 1px 5px #101f190a;
      font-variant-numeric:tabular-nums;text-align:left}
    @media(prefers-color-scheme:dark){section{--ink:#f4f5f5;--muted:#a7aeab;--line:#424643;--card:#242725;--tint:#303431;--accent:#6bdab8;--warn:#f9be76}}
    button,select{font:inherit;cursor:pointer;color:inherit;border:1px solid var(--line);background:var(--card);border-radius:9px;padding:6px 10px}
    button:hover,summary:hover{background:var(--tint)}button:disabled{opacity:.46;cursor:default}
    header,.actions,.line{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    header{font-weight:650;font-size:14px}header img{width:22px;height:22px}time{margin-left:auto;font:500 13px ui-monospace,monospace;color:var(--muted)}
    #fold,#close{font:18px/1 system-ui;border:0;padding:4px;width:26px;color:var(--muted)}
    #status{margin:13px 0 9px;font-weight:600;overflow-wrap:anywhere}
    #status:before{content:'';display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--accent);margin-right:7px}
    #metrics{display:grid;grid-template-columns:1.2fr 1fr 1fr;padding:9px 0;background:var(--tint);border-radius:11px}
    #metrics div{text-align:center;color:var(--muted);font-size:12px}#metrics div+div{border-left:1px solid var(--line)}
    #metrics b{display:block;font-size:15px;color:var(--ink);font-weight:600}
    #note{color:var(--warn);margin-top:8px;white-space:pre-line}
    #note:empty{display:none}#meta,summary,.line{color:var(--muted)}#meta{font-size:12px;margin:9px 0}
    .line{justify-content:space-between;padding:2px 0}.line span{color:var(--ink)}
    summary{padding:6px 0;cursor:pointer}details{border-top:1px solid var(--line);margin-top:6px}
    #times{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;font-size:12px;padding:6px 0}
    #mode{font-size:12px;color:var(--muted);padding:6px 0}
    #status{font-size:14px}
    #fileTools{overflow-wrap:anywhere}p{margin:6px 0}.actions{margin-top:10px}
    .actions button{flex:auto}#export{color:var(--card);background:var(--ink);border-color:transparent}
    section.mini{padding:9px 12px;width:min(270px,calc(100vw - 32px))}
    .mini #body{display:none}.mini #status{margin:4px 0 0;font-size:12px}
    [hidden]{display:none!important}
  </style><section aria-label="拾页采集">
    <header><img alt="" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADm0lEQVR4AeyWy2sTXxTHv3eKlv5+K23r4gc/kaoLN2q0SBERFVwYS0pBxb9AXYkGBR+gAVHcqEtRFOtKbVFMJQnioz7QxtpUaSvV1LZK2to2KSS1psm8jmemFNI405gYEMHLOZm553U/c+ZmZiT85vFnATQ0UkvDLaLrt+hRw03a4/HQL19AfgUIm8CDgC0QuLRkBTSG8V1vpB1sLkjyA7BYgmGcRGgyOsNduXG1kTZYhNmafhlgVmWB3SWE59dukNmpWT6biSXAwYNUdvhwarlNTlHNlgCiVDmrlUhh9xH5rfuofICBFhZz1draseU7d0bKjJqWAETiP8PJugqECww04j6i3J1I6CBia0FCoq42Vu9yxl5IuhROJ/85ZZSxBDAcWToPoLpP/Rp6uhUMD2lIpX6OZNu23lKXM7rP5Rz/QDrucN31rFyOFhtHSwBJIt1wWqmqArExHeEeFb3vVYxHrUPr6yfKedGT88SCCCAuArDcU5YAui4s7VxklkxNEYYGtVm2b181PPDGD2hpmRcmDzsrWW3lpxayzc5wqAoh9HIS9+/EMTmh1bHL3GR8tJHp3WQC1Kzt2Fez9s3jmuo3p9c7OjfaZNia5TThoTeOz71p25gfHUIYNhOAILbwZDMIx3RJe9rW0uMKdw0i+iUBWVbYNbeMDstIfrPeC3NnAiZAdpCmafNjIwn0dg+i/WkYna/7Eekbw9dEMjvUnMdGeGeaZ/n8ZNyCXGmT8SlE+qPoahvA62cf8PHdEGKjCajK9AaU5UKuPuMW5ALI9CtpFWPDcYQ7B9HXM5zpKujc8hYUVKnApL8AfztQlA6Iwjag+RcqCsD0IyUvilFNSFeMjKIATD9SjHK5lAb4i+ZQaVJf5vMt7DaiTYAyDXu4jbu40GU2DrDmJbGo2jJHgsq1b3Ptrc3+iqXNgcpzTU8WTc7EmwBP3jrirSFHU2u7Y28w5KgS0FZCCDe/nAIcmPNtlErq4xyXLRGQOKFC/9/rr9jh9VU8BAQha5gAWTa0hqq7gu2rLwQ7HE4F2r+c5wR/GwKiCxkjnVL7eNrPOiM6CeEXRK4168qXNAfKT/n9i0ZmnFZHS4DMwFCoWgm2rwkwjDsYWr1SL5GqiLCXL6WJ344d58/OXyp0fOEWn1FRUnXPV77dG6i85/GwNbOQzXlOgOy8trZVA686HJdfhRy7DDX83kDFfm7xcb9/wWdjno/mDZBPcSM2l34HAAD//ywhV88AAAAGSURBVAMA6yp6UDx9rukAAAAASUVORK5CYII=">拾页 · 本地采集 ${chrome.runtime.getManifest?.().version||'0.18.1'}<time id="elapsed">00:00</time><button id="fold" aria-label="收起面板" aria-expanded="true">−</button><button id="close" aria-label="关闭面板">×</button></header>
    <div id="status" role="status"></div><div id="body">
    <div id="metrics"><div><b id="messages"></b>消息覆盖</div><div><b id="photos"></b>正文图片</div><div><b id="files"></b>附件</div></div>
    <div id="note"></div><div id="meta"></div>
    <details><summary>采集明细</summary><div id="coverage"></div></details>
    <details><summary>耗时分析</summary><div id="times"></div><div id="paging"></div><div id="mode"></div></details>
    <details id="fileTools" hidden><summary>附件管理</summary></details>
    <div class="actions"><button id="pause">暂停</button><button id="export" disabled>导出当前结果</button><button id="full" hidden>重新全量采集</button></div>
    </div></section>`;
  const el=k=>shadow.getElementById(k);
  el('fold').onclick=()=>{
    const mini=shadow.querySelector('section').classList.toggle('mini');
    el('fold').textContent=mini?'+':'−';
    el('fold').setAttribute('aria-expanded',String(!mini));
    el('fold').setAttribute('aria-label',mini?'展开面板':'收起面板');
  };

  const pauseButton=shadow.getElementById('pause');
  const exportButton=shadow.getElementById('export');
  const docs=filePanel(shadow,h,id,here,()=>{if(state==="running")pauseButton.click()},()=>state==='running');
  const pictures=imageCapture(h,()=>here()&&state!=='closed');
  const full=shadow.getElementById('full');
  full.onclick=()=>{
    if(!here()||document.querySelector('[data-testid=stop-button]')||document.querySelector('#prompt-textarea')?.textContent.trim()){
      show('请先处理草稿并等待回复结束');return;
    }
    sessionStorage.setItem('local-archive-once',id+'|'+Date.now()+'|full');
    location.reload();
  };
  (async()=>{
    if(!sessionStorage.getItem('local-archive-once')?.endsWith('|full')&&globalThis.chrome?.runtime?.sendMessage){
      try{base=(await chrome.runtime.sendMessage({type:'archive-point',id}))?.point}catch{}
    }
    if(base){
      base.records.forEach(([key])=>skip.add(key));
      full.hidden=false;exportButton.textContent='导出增量包';
    }else exportButton.disabled=false;
    if(!base)control('run');
    checkingPoint=false;
    for(const detail of queuedPages.splice(0))receive({detail});
  })();
  function recordAssets(message,id) {
    const refs=assetReferences.get(id)||[];
    for(const element of message.querySelectorAll('img,video,audio,source,a,iframe,[data-testid*=attachment]')) {
      const raw=element.currentSrc||element.getAttribute('src')||element.getAttribute('href');
      const target=raw?new URL(raw,location.href):null;
      const ref={tag:element.localName, label:element.getAttribute('alt')||element.getAttribute('aria-label')||
        (element.localName==='a'?element.textContent.trim().slice(0,300):''),
        source:target?.protocol==='https:'?target.origin+target.pathname:null,
        width:element.naturalWidth||null,height:element.naturalHeight||null};
      if(!refs.some(r=>r.source===ref.source&&r.label===ref.label&&r.tag===ref.tag))refs.push(ref);
    }
    if(refs.length) assetReferences.set(id,refs);
  }
  function snapshot(message,id) {
    const root=message.cloneNode(true);
    for(const node of root.querySelectorAll('script,style,iframe,object,embed,link,meta,base,template,form[action]')) node.remove();
    for(const node of [root,...root.querySelectorAll('*')]) {
      for(const attr of [...node.attributes]) {
        if(/^on|nonce|token|auth|src|href|style|value/i.test(attr.name)) node.removeAttribute(attr.name);
      }
      if(node.matches('input,textarea')) node.textContent='';
    }
    const controls=[...message.querySelectorAll('[role=radio],[role=checkbox],[role=tab],button,input,textarea,select')]
      .map(node=>({role:node.getAttribute('role')||node.localName,type:node.type,
        label:node.getAttribute('aria-label')||node.closest('label')?.innerText.trim()||
          node.labels?.[0]?.innerText.trim()||node.textContent.trim(),
        checked:node.getAttribute('aria-checked')??(['radio','checkbox'].includes(node.type)?String(node.checked):null),
        value:node.matches('select,input[type=range],input[type=number],input[type=radio],input[type=checkbox]')?node.value:null,
        selected:node.getAttribute('aria-selected'),disabled:node.disabled||node.getAttribute('aria-disabled')==='true'}));
    const styles=[...message.querySelectorAll('[data-d-component]')].map(node=>{
      const style=getComputedStyle(node);
      return {component:node.getAttribute('data-d-component'),display:style.display,gap:style.gap,
        padding:style.padding,borderRadius:style.borderRadius,color:style.color,backgroundColor:style.backgroundColor,
        fontSize:style.fontSize,fontWeight:style.fontWeight};
    });
    const prev=snapshots.get(id),text=message.innerText;
    const score=controls.length*10000+styles.length*100+text.length;
    const positions=pictures.positions(message);
    const gap=h.actionGap(id,{styles}),wasMissing=h.actionGap(id,prev);
    if(!prev||(gap===wasMissing?score>=prev.score:!gap))snapshots.set(id,{text,dom:root.outerHTML,controls,styles,score,positions});
  }
  async function raster(image) {
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    try {return canvas.toDataURL('image/webp',0.9);} catch {
      // Cross-origin images can be read only when the serving origin permits it.
      const url=new URL(image.currentSrc,location.href);
      if(!['https:','blob:'].includes(url.protocol)) throw Error('图片来源不可读');
      if(extensionMode&&url.origin==='https://images.openai.com'&&typeof chrome?.runtime?.sendMessage==='function') {
        const result=await chrome.runtime.sendMessage({type:'capture-visible-image',url:url.href});
        if(result?.data) return result.data;
        throw Error(result?.error||'扩展未取得图片');
      }
      if(url.origin!==location.origin)throw Error('跨域图片仅记录引用');
      const response=await fetch(url,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(10000)});
      const type=response.headers.get('Content-Type')?.split(';')[0];
      if(!response.ok||!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(type)) throw Error('无法读取图片响应');
      const blob=await response.blob();
      if(blob.size>8*1024*1024) throw Error('图片超过单张归档上限');
      return new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
  }
  const selector='[data-chatgpt-search-message-ids],[data-message-id]';
  const signature=new WeakMap();
  const direct=key=>!base&&h.readable.has(key);
  function scan(){
    if(!thread||!here()||state!=='running')return;
    for(const node of thread.querySelectorAll(selector)){
      if(!node.hasAttribute('data-chatgpt-search-message-ids')&&node.closest('[data-chatgpt-search-message-ids]'))continue;
      const ids=(node.dataset.chatgptSearchMessageIds||node.dataset.messageId||'').split(/\s+/).filter(i=>h.visible.has(i));
      for(const key of new Set(ids)){
        if(direct(key)){
          if(!node.querySelector('img,video,audio,iframe,input,select,textarea,[aria-checked],[aria-selected],[role=switch],a[download]'))continue;
          h.readable.delete(key);
        }
        seen.add(key);
        recordAssets(node,key);
        const imgs=[...node.querySelectorAll('img')];
        for(const img of imgs){
          if(pictures.icon(img))continue;
          const src=img.currentSrc;
          if(!src||!img.complete||!img.naturalWidth||/^data:image\/svg/i.test(src))continue;
          const url=new URL(src,location.href);
          if(!h.slots.has(key)&&url.hostname!=='images.openai.com'&&img.naturalWidth<48)continue;
          if(!images.has(key))images.set(key,new Map());
          const group=images.get(key);
          if(group.has(src)&&(!group.get(src).error||group.get(src).round===round))continue;
          const item={source:url.protocol==='https:'?url.origin+url.pathname:null,alt:img.alt,width:img.naturalWidth,height:img.naturalHeight,round};
          group.set(src,item);pending++;
          raster(img).then(data=>item.data=data).catch(err=>item.error=err.message).finally(()=>pending--);
        }
        const body=node.querySelector('[data-dil-response]')||node;
        const text=body.innerText?.trim().replace(/^(ChatGPT 说：|ChatGPT said:|你说：|You said:)$/i,'');
        if(!text&&!body.querySelector('img,video,audio,input,select,[role=radio],[role=checkbox]'))continue;
        const sig=key+'|'+node.innerHTML.length+'|'+text+'|'+imgs.map(n=>n.currentSrc+'@'+n.naturalWidth).join()+'|'+[...node.querySelectorAll('input,select,[aria-checked],[aria-selected]')].map(n=>[n.checked,n.value,n.ariaChecked,n.ariaSelected].join(':')).join();
        if(signature.get(node)===sig)continue;
        signature.set(node,sig);
        snapshot(node,key);
      }
    }
  }
  function audit(){
    const network=h.check(),missingSnapshots=[...h.visible].filter(i=>!direct(i)&&!snapshots.has(i));
    const missingControls=h.missingControls(snapshots,true).filter(i=>!direct(i));
    const missing={},all=[...images].flatMap(([key,g])=>h.candidates(key,g.values()));
    let unavailable=0,rendered=0;
    for(const [key,list] of h.slots){
      const positions=snapshots.get(key)?.positions;
      if(!positions)continue;
      const result=auditImagePositions(positions,h.candidates(key,images.get(key)?.values()||[]),list.length);
      rendered+=result.positions;unavailable+=result.unavailable.length;
      if(result.missing.length||result.unplaced)missing[key]=result;
    }
    const icons=Object.values(pictures.siteIcons).flat(),branches=Object.values(pictures.branchImages).flat();
    return {network,networkOnly:base?[]:network.visibleIds.filter(direct),missingSnapshots,missingControls,missing,pending,rendered,unavailable,
      iconsSaved:icons.filter(i=>i.data).length,iconsFound:icons.length,extraSaved:branches.filter(i=>i.data).length,extraFound:branches.length,
      placeholders:[...seen].filter(k=>!snapshots.has(k)),
      queries:[...h.slots.values()].flat().length,found:all.length,saved:all.filter(x=>x.data).length,
      failures:all.filter(x=>x.error).length};
  }
  const names={startup:'启动',history:'等待分页',scroll:'滚动',render:'等待渲染',edge:'页尾检查',files:'附件',icons:'来源图标',repair:'定向补扫',images:'图片收尾',waiting:'等待可见',pause:'暂停',delay:'调度延迟',save:'保存同步'};
  const totals=Object.fromEntries(Object.keys(names).map(k=>[k,0]));
  let last=Number(time),phase='startup',hiddenMs=0,unfocusedMs=0,hidden=document.hidden,blurred=!document.hasFocus(),ended=0;
  const timing=(next=phase)=>{
    const now=ended||Date.now(),ms=Math.max(0,now-last);
    const delay=['pause','startup','save','waiting'].includes(phase)?0:Math.max(0,ms-1000);
    if(phase==='history')recordWait(now-ms,now-delay);
    totals.delay+=delay;totals[phase]+=ms-delay;
    if(hidden)hiddenMs+=ms;
    if(blurred)unfocusedMs+=ms;
    last=now;phase=next;hidden=document.hidden;blurred=!document.hasFocus();
    return {elapsedMs:now-Number(time),phaseMs:{...totals},hiddenMs,unfocusedMs};
  };
  const fmt=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(v=>String(v).padStart(2,'0')).join(':');
  const put=(k,v)=>{if(el(k).textContent!==v)el(k).textContent=v};
  function rows(k,values){
    const root=el(k);
    if(!root.children.length)for(const key of Object.keys(values)){
      const row=document.createElement('div');row.className='line';
      row.append(key,document.createElement('span'));root.append(row);
    }
    Object.values(values).forEach((v,i)=>{const n=root.children[i].lastChild;if(n.textContent!==v)n.textContent=v});
  }
  let synced=false;
  function show(label,kind='startup'){
    if(state==='review'&&kind!=='save'&&!ended)ended=Date.now();
    const t=timing(kind),a=audit(),files=[...docs.files.values()];
    if(kind==='history'){
      reason=label==='等待对话区'?'container':!h.pages.length?'first':'older';
      expected=a.network.missingBefore||null;
    }
    const stored=files.filter(f=>f.status==='saved').length;
    const todo=a.missingControls.filter(id=>!repair.network.includes(id)).length;
    const ratio=(n,m)=>m?n+' / '+m:String(n);
    put('elapsed',fmt(t.elapsedMs));
    if(kind==='history'&&reason==='older'&&!a.network.complete&&document.hidden){
      label=(!base&&sourceClosed?'原文已齐，等待网页补采':'等待历史分页')+' · 页面隐藏时可能停滞，可让窗口保持部分可见';
    }
    put('status',label);
    put('messages',ratio(snapshots.size+a.networkOnly.length,h.visible.size));
    put('photos',ratio(a.saved,a.found));
    put('files',ratio(stored,files.length));
    el('fileTools').hidden=!files.length;
    put('meta',(base?'增量 · '+(match?'新增 '+match.extra.length+' 条':'匹配中'):'全量 · '+(a.network.complete?'分页已闭合':'加载中'))+' · '+h.pages.length+' 页 · '+a.network.records+' 条记录');
    if(!base){
      const chain=source.check();
      put('meta','全量 · 原文 '+source.pages.length+' 页'+(chain.complete?' ✓':'')+' · 网页 '+h.pages.length+' 页 · '+chain.records+' 条记录');
    }
    const notes=[];
    if(versions?.count)notes.push('旧版回复 '+versions.count+' 组');
    if(state==='review'&&versions?.history.issues.length)notes.push('历史版本待核对 '+versions.history.issues.length+' 处');
    if(a.networkOnly.length)notes.push('原文直读 '+a.networkOnly.length+' · 网页快照 '+snapshots.size);
    if(!base&&!['reading','passive'].includes(readerStatus))notes.push('预读停止，按网页分页核对');
    if(a.unavailable)notes.push('原页不可用图片 '+a.unavailable+' 处');
    if(repair.network.length)notes.push(repair.network.length+' 条选项'+(synced?'按原文还原':'待核验原文'));
    if(state==='review'&&!checkingPoint){
      if(a.missingSnapshots.length)notes.push('缺快照 '+a.missingSnapshots.length+' 条');
      if(todo)notes.push('控件待查 '+todo+' 条');
      if(files.length>stored)notes.push('附件未保存 '+(files.length-stored)+' 个');
      if(a.failures||Object.keys(a.missing).length||a.iconsSaved<a.iconsFound||a.extraSaved<a.extraFound)notes.push('图片或图标待核对');
    }
    put('note',notes.join(' · '));
    rows('coverage',{'正文图位':String(a.rendered),'分支图片':ratio(a.extraSaved,a.extraFound),'来源图标':ratio(a.iconsSaved,a.iconsFound),'图片读取失败':String(a.failures),'控件待查':String(todo),'页尾检查 / 定向定位':repair.edges.length+' / '+new Set(repair.targets).size,'自动重试':retry+' 次'});
    rows('times',Object.fromEntries(Object.entries(names).map(([k,name])=>[name,t.phaseMs[k]&&t.phaseMs[k]<1000?'< 1 秒':fmt(t.phaseMs[k])])));
    if(el('paging').parentElement.open||state==='review'){
      const b=pagination().bins;
      const sum=(...keys)=>keys.reduce((n,k)=>n+(b[k]?.ms||0),0);
      rows('paging',{'分页 · 请求前':fmt(sum('beforeRequest')),'分页 · 请求中（含估算）':fmt(sum('loading','loadingAndParsing')),'分页 · 响应后':fmt(sum('delivery','afterResponse')),'分页 · 未归类':fmt(sum('unknown','container')),'其中页面隐藏':fmt(Object.values(b).reduce((n,v)=>n+v.hiddenMs,0))});
    }
    put('mode','页面隐藏 '+fmt(t.hiddenMs)+' · 未聚焦 '+fmt(t.unfocusedMs)+'（与各阶段重叠）');
  }
  async function pack(automatic=false){
    const a=audit();
    const gaps=plan(a);
    const obj={platform:'chatgpt',archiveVersion:1,version:3,collectorVersion:chrome.runtime.getManifest?.().version||'0.18.1',startedAt:new Date(Number(time)).toISOString(),conversationId:id,exportedAt:new Date().toISOString(),completion:{
      timing:timing(),pagination:pagination(),
      state:state==='review'&&(base?!!match:a.network.complete)&&!a.missingSnapshots.length&&!gaps.todo.length&&!a.missingControls.length&&!Object.keys(a.missing).length&&!pending&&!a.failures&&!a.unavailable&&a.extraSaved===a.extraFound&&a.iconsSaved===a.iconsFound&&[...docs.files.values()].every(f=>f.status==='saved')?'coverage-only':'partial',
      matching:'unverified-image-candidates',round,jumps,repair:{...repair,network:gaps.network,unresolved:gaps.todo}},trace,...a,pages:h.pages,slots:Object.fromEntries(h.slots),
      branchImages:pictures.branchImages,siteIcons:pictures.siteIcons,
      files:[...docs.files.values()],attachments:h.attachments,snapshots:Object.fromEntries(snapshots),assets:Object.fromEntries(assetReferences),
      images:Object.fromEntries([...images].map(([k,v])=>[k,h.candidates(k,v.values())]))};
    if(versions){
      const history=versions.history
      if(history.groups.length||history.issues.length)obj.versionHistory=history
      if(history.issues.length)obj.completion.state='partial'
    }
    if(!base&&state!=='review'&&source.pages.length>h.pages.length&&!source.errors.size){
      // A manual partial export keeps the already validated response chain.
      obj.pages=source.pages;obj.network=source.check();
      obj.missingSnapshots=obj.network.visibleIds.filter(k=>!snapshots.has(k));
      obj.missingControls=source.missingControls(snapshots,true);
      obj.attachments=source.attachments;obj.slots=Object.fromEntries(source.slots);
      obj.completion.state='partial';
    }
    if(base){
      if(!match?.extra.length||conflict||!automatic&&(a.missingSnapshots.length||a.missingControls.some(id=>!gaps.network.includes(id))||state!=='review')){
        show('增量不完整，请补扫或重新全量采集');return;
      }
      const {extra,latest,common}=match;
      const next=await archiveCheckpoint.build(id,extra,a.network.visibleIds,base);
      delete obj.pages;
      Object.assign(obj,{version:4,kind:'archive-delta-v1',baseKey:base.key,nextKey:next.key,
        title:latest.title,overlap:common,records:extra,
        network:{orderedIds:extra.map(m=>m.id),visibleIds:a.network.visibleIds}});
    }
    return JSON.stringify(obj,clean);
  }
  exportButton.onclick=async()=>{
    if(versions?.busy)return;
    const text=await pack();
    if(!text)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));
    link.download=(base?'delta-':'capture-')+id+'-'+Date.now()+'.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  };
  let retryTimer;
  function reportReceipt(r,digest){
    clearInterval(retryTimer);
    if(r?.ok){
      synced=true;show('已保存并同步 · '+r.count+' 条消息');
      panel.dataset.finished='true';
    }else if(r?.saved)show('原始包已保存 · 未合并，请补扫或查看本地提示');
    else if(r?.pending){
      const reasons={permission:'请在扩展查看器中重新授权目录',write:'写入或合并失败，请检查查看器提示',viewer:'扩展查看器未响应，请打开查看器'};
      show('已暂存 · '+(reasons[r.reason]||'等待扩展查看器确认'));
      let times=0;
      retryTimer=setInterval(async()=>{
        if(++times>100||!here()||state!=='review'){clearInterval(retryTimer);return}
        try{
          const result=await chrome.runtime.sendMessage({type:'archive-receipt',id,digest});
          if(result?.saved&&state==='review')reportReceipt(result,digest);
        }catch{clearInterval(retryTimer)}
      },3000);
    }else throw Error();
  }
  async function autoSave(){
    if(!globalThis.chrome?.runtime?.id)return;
    if(typeof window.showDirectoryPicker!=='function'){
      show('浏览器不支持目录授权 · 请手动导出采集包，再到查看器导入');
      return;
    }
    pauseButton.disabled=full.disabled=exportButton.disabled=true;
    show('正在保存原始包并同步查看器','save');
    try{
      const text=await pack(true);
      if(!text)return;
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
      const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      const size=1024*1024,count=Math.ceil(text.length/size);
      for(let index=0;index<count;index++){
        const ack=await chrome.runtime.sendMessage({type:'archive-stage',id,index,digest,part:text.slice(index*size,(index+1)*size)});
        if(!ack?.ok)throw Error();
      }
      const r=await chrome.runtime.sendMessage({type:'archive-finish',id,digest,count});
      reportReceipt(r,digest);
    }catch{show('自动保存失败 · 请手动导出保留本次采集')}
    finally{pauseButton.disabled=full.disabled=exportButton.disabled=false}
  }
  function stop(){
    versions?.stop();
    clearInterval(retryTimer);
    document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',visibility);window.removeEventListener('blur',visibility);
    observer?.disconnect();clearInterval(timer);window.removeEventListener('archive-page',receive);
    window.dispatchEvent(new Event('archive-stop'));
  }
  shadow.getElementById('close').onclick=()=>{
    if(confirm('关闭后本次未导出的数据将丢失，继续吗？')){state='closed';stop();panel.remove();}
  };
  pauseButton.onclick=()=>{
    if(base)exportButton.disabled=true;
    if(state==='review'){ended=0;phase='pause';synced=false;round++;attempts.clear();retry=0;stable=0;}
    state=state==='running'?'paused':'running';
    if(!base)control(state==='running'?'run':'pause');
    pauseButton.textContent=state==='paused'?'继续':'暂停';show(state==='paused'?'已暂停滚动':'采集中',state==='paused'?'pause':'scroll');
  };
  let queued=false;
  function schedule(){
    if(queued)return;
    queued=true;setTimeout(()=>{queued=false;scan();},70);
  }
  // A mounted conversation turn can be only a placeholder. Give each
  // incomplete turn a bounded render window per direction. Network gaps
  // still wait indefinitely, independently of this rendering budget.
  function waitForTurn(){
    const box=thread.getBoundingClientRect();
    const gaps=new Set(h.missingControls(snapshots,true));
    for(const node of thread.querySelectorAll(selector)){
      const rect=node.getBoundingClientRect();
      if(rect.bottom<box.top||rect.top>box.bottom)continue;
      const ids=(node.dataset.chatgptSearchMessageIds||node.dataset.messageId||'').split(/\s+/);
      for(const key of ids){
        if(!h.visible.has(key)||direct(key))continue;
        const needed=new Set((snapshots.get(key)?.positions||[]).filter(p=>!p.unavailable).map(p=>p.source||p.alt)).size;
        const found=[...(images.get(key)?.values()||[])].filter(img=>img.data).length;
        if(snapshots.has(key)&&!gaps.has(key)&&found>=needed)continue;
        const elapsed=performance.now()-(waits.get(key)??performance.now());
        if(!waits.has(key))waits.set(key,performance.now());
        if(elapsed<(needed>found?2400:1100))return true;
      }
    }
    return false;
  }
  let settleUntil=0,retry=0,boundary;
  const boundaries=new Set();
  const attempts=new Map(),repair={edges:[],retries:[],targets:[],network:[],unresolved:[],moves:0};
  function plan(a){
    const gaps=h.repairPlan(a,snapshots,pictures.siteIcons,docs.files.values());
    for(const issue of versions?.history.issues||[]){
      if(issue.reason==='未定位版本入口'&&!gaps.todo.includes(issue.anchor))gaps.todo.push(issue.anchor)
    }
    for(const [id,group] of images){
      if([...group.values()].some(i=>i.error)&&!gaps.todo.includes(id))gaps.todo.push(id);
    }
    return gaps;
  }
  let cursor;
  // Use current viewport anchors, not absolute offsets from earlier page loads.
  function seek(keys,id){
    const box=thread.getBoundingClientRect(),height=thread.clientHeight;
    const rank=keys.indexOf(id);
    if(!attempts.has(id))cursor={jumps:0,blank:0,direction:0};
    let target,near,dist=Infinity,above=-1,below=Infinity,edge=Infinity;
    const top=thread.scrollTop;
    for(const node of thread.querySelectorAll(selector)){
      const rect=node.getBoundingClientRect();
      if(!rect.height)continue;
      for(const key of (node.dataset.chatgptSearchMessageIds||node.dataset.messageId||'').split(/\s+/)){
        if(key===id){target=rect;break}
        const i=keys.indexOf(key);
        if(i<0)continue;
        const gap=Math.max(0,box.top-rect.bottom,rect.top-box.bottom);
        if(gap>height*4)continue;
        if(i<rank)above=Math.max(above,rect.bottom-box.top);
        if(i>rank)below=Math.min(below,rect.top-box.top);
        if(gap<edge||gap===edge&&Math.abs(rank-i)<dist){
          near=i;dist=Math.abs(rank-i);edge=gap;
        }
      }
      if(target)break;
    }
    const n=attempts.get(id)||0;
    attempts.set(id,n+1);
    // Wait one render frame after a long move. Never repeatedly jump back
    // to the same proportional estimate in a gap in the virtual list.
    if(cursor.settle){cursor.settle=false;return}
    let delta;
    if(target){
      const span=Math.max(0,target.height-height*.65);
      const step=height*.55;
      delta=target.top-box.top-height*.12+Math.min(span,(Math.floor(n/3)%(1+Math.ceil(span/step)))*step);
    }else if(near!==undefined){
      cursor.blank=0;
      const dir=Math.sign(rank-near);
      if(cursor.direction&&dir!==cursor.direction)cursor.crossed=true;
      cursor.direction=dir;
      if(above>=0&&below<Infinity&&below>above){
        delta=(above+below-height)/2;
      }else{
        const cap=cursor.crossed?1:dist>10?10:dist>3?3:.7;
        delta=dir*height*Math.min(cap,Math.max(.5,dist*.65));
      }
    }else{
      if(++cursor.blank<3)return;
      if(!cursor.jumps++){
        delta=(thread.scrollHeight-height)*rank/Math.max(1,keys.length-1)-top;
      }else{
        const direction=cursor.direction||(retry%2?-1:1);
        const offset=cursor.blank-3;
        delta=direction*(offset%2?1:-1)*Math.min(offset,10)*height*.65;
      }
    }
    if(Math.abs(delta)>3){
      thread.scrollTop+=delta;repair.moves++;
      cursor.settle=Math.abs(delta)>height*1.5;
    }
  }
  // A prepend can move the last reply of the new page below the viewport.
  // Check it while its neighbours are still nearby, before seeking distant IDs.
  function checkBoundary(net){
    const page=h.pages.at(-1);
    if(!page?.before)return false;
    if(!boundaries.has(page.before)){
      boundaries.add(page.before);
      const ids=page.messages.map(m=>m.id).filter(k=>h.visible.has(k)&&!direct(k));
      boundary={key:ids.at(-1),previous:ids.slice(-5,-1),steps:0};
    }
    if(!boundary)return false;
    const {key,previous}=boundary;
    if(!key||snapshots.has(key)||boundary.steps>=9||!net.visibleIds.includes(key)){
      boundary=null;return false;
    }
    if(!boundary.steps){
      if(!previous.some(k=>snapshots.has(k)))return false;
      repair.edges.push(key);
    }
    boundary.steps++;
    if(boundary.steps%3)thread.scrollTop+=thread.clientHeight*.7;
    lastTop=thread.scrollTop;
    stable=0;
    show('核对分页交界处的消息','edge');
    return true;
  }
  function supplement(){
    const a=audit(),gaps=plan(a);
    repair.network=gaps.network;
    repair.unresolved=gaps.todo;
    if(document.hidden&&gaps.todo.length){
      // Invisible turns cannot be treated as missed after a fixed number of ticks.
      // Preserve the queue until Chrome can mount them and crop the target tab.
      show('还需显示此标签页以核对 '+gaps.todo.length+' 条消息','waiting');
      return true;
    }
    const order=retry%2?[...gaps.todo].reverse():gaps.todo;
    const id=order.find(key=>(attempts.get(key)||0)<(retry?64:36));
    if(id){
      stable=0;
      if(!attempts.has(id))repair.targets.push(id);
      seek(a.network.visibleIds,id);
      show('定向补扫 · 第 '+(a.network.visibleIds.indexOf(id)+1)+' 条 · 剩余 '+gaps.todo.length+' 条','repair');
      return true;
    }
    // A page boundary can move before the virtualized turn mounts.
    // Approach unresolved IDs from the opposite side before finalizing.
    if(gaps.todo.length&&retry<3&&!pending){
      repair.retries.push([...gaps.todo]);
      retry++;round++;stable=0;attempts.clear();
      show('仍缺 '+gaps.todo.length+' 条 · 定向重试 '+retry+'/3','repair');
      return true;
    }
    if(++stable<6||pending){show('核对缺项和资源','repair');return true}
    return false;
  }
  // Use live layout positions, not a guessed pixel-to-message ratio.
  // Stop at the nearest unverified target. For virtual gaps cap each jump.
  function moveUp(net){
    const height=thread.clientHeight,step=Math.max(80,height*.78);
    if(base||!h.readable.size)return step;
    const top=thread.getBoundingClientRect().top;
    let nearest=Infinity,anchor=-1;
    const needed=new Set(plan(audit()).todo);
    for(const node of thread.querySelectorAll(selector)){
      const rect=node.getBoundingClientRect();
      if(!rect.height||rect.bottom>top)continue;
      const keys=(node.dataset.chatgptSearchMessageIds||node.dataset.messageId||'').split(/\s+/);
      const gap=top-rect.bottom;
      if(keys.some(k=>needed.has(k)))nearest=Math.min(nearest,gap);
      if(keys.some(k=>h.visible.has(k)))anchor=Math.max(anchor,gap);
    }
    const jump=Math.min(height*4,anchor+step,nearest+step);
    if(jump>step+5)repair.fastMoves=(repair.fastMoves||0)+1;
    return Math.max(step,jump);
  }
  function tick(){
    if(!document.body)return;
    if(!panel.isConnected)document.body.append(panel);
    if(!here()){stop();pauseButton.disabled=true;show('已离开目标会话，停止采集');return;}
    if(state!=='running')return;
    if(checkingPoint){show('正在读取本地归档位置');return}
    if(conflict){pauseButton.disabled=true;exportButton.disabled=true;show(conflict+'，请重新全量采集');return}
    if(base&&match&&!match.extra.length){
      state='review';pauseButton.disabled=true;panel.dataset.finished='true';show('没有新增消息，无需导出');return;
    }
    if(!thread?.isConnected){
      thread=document.querySelector('main .thread-scroll-container')||document.querySelector('main [class*="overflow-y-auto"]');
      if(!thread){show('等待对话区','history');return;}
      observer?.disconnect();observer=new MutationObserver(schedule);
      observer.observe(thread,{childList:true,subtree:true,attributes:true,characterData:true,attributeFilter:['src','aria-checked','aria-selected','data-chatgpt-search-message-ids']});
      thread.addEventListener('load',schedule,true);
    }
    if(!h.pages.length){show('等待首个历史响应，未收到请检查权限','history');return;}
    if(!started){thread.scrollTop=thread.scrollHeight;started=true;return;}
    if(versions?.tick(thread,h.visible)){stable=0;show('正在读取历史版本','render');return}
    scan();
    for(const page of h.pages){
      const row=observed.get(page.before||null);
      if(row&&!row.firstSnapshot&&page.messages.some(m=>snapshots.has(m.id)))row.firstSnapshot=Date.now();
    }
    if(pictures.icons(thread,round+(down?'d':'u'))){stable=0;show(pictures.iconStatus||'采集当前可见来源图标','icons');return;}
    if(docs.tick(round+(down?'d':'u'))){stable=0;show('正在保存附件','files');return;}
    const net=h.check();
    if(!down){
      if(lastTop!==null&&thread.scrollTop-lastTop>thread.clientHeight){
        jumps++;stable=0;settleUntil=performance.now()+400;
        if(trace.length<500)trace.push({round,down,from:lastTop,to:thread.scrollTop,height:thread.scrollHeight,dom:snapshots.size});
      }
      lastTop=thread.scrollTop;
      if(performance.now()<settleUntil){show('滚动位置变化 · 等待页面稳定','render');return;}
      if(waitForTurn()){stable=0;show('等待当前消息渲染','render');return;}
      if(checkBoundary(net))return;
      const reached=match&&[...thread.querySelectorAll(selector)].some(n=>
        (n.dataset.chatgptSearchMessageIds||n.dataset.messageId||'').split(/\s+/).includes(base.tail.at(-1))&&
        n.getBoundingClientRect().bottom>=thread.getBoundingClientRect().top);
      if(thread.scrollTop>1&&!reached){
        stable=0;
        thread.scrollTop-=moveUp(net);
        show('向上加载历史','scroll');return;
      }
    }
    if(base?!match:!net.complete){stable=0;show('等待历史分页 · '+(net.errors[0]||'尚未连通首尾'),'history');return;}
    if(!down){
      if(++stable<7||pending){show('等待渲染和图片','images');return;}
      down=true;round++;stable=0;waits.clear();
    }
    if(supplement())return;
    pictures.branches(images);pictures.flush();
    if(pictures.busy){show('正在补采未显示的分支图','images');return;}
    control('stop');docs.finish();state='review';pauseButton.textContent='再次补扫';
    if(base){window.removeEventListener('archive-page',receive);exportButton.disabled=false;}
    show('本轮结束 · 请导出核对',globalThis.chrome?.runtime?.id?'save':'startup');
    autoSave();
  }
  // Use one outstanding worker request while unfocused. A local interval
  // remains as fallback. Never force a tab or a window into the foreground.
  let wakePending=false,lastTick=-Infinity;
  function pump(){
    if(state!=='running')return;
    if(phase==='waiting'&&document.hidden&&performance.now()-lastTick<1000)return;
    if(performance.now()-lastTick>=145){
      lastTick=performance.now();
      tick();
    }
    if(state!=='running'||phase==='waiting'||conflict||wakePending||document.hasFocus()&&!document.hidden||!globalThis.chrome?.runtime?.id)return;
    wakePending=true;
    chrome.runtime.sendMessage({type:'archive-step',id}).then(result=>{
      wakePending=false;
      if(result?.ok)pump();
    },()=>{wakePending=false});
  }
  function visibility(){
    if(state==='closed'||ended)return;
    timing();
    pump();
  }
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('focus',visibility);
  window.addEventListener('blur',visibility);
  const timer=setInterval(pump,160);
})();




