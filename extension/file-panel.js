function filePanel(shadow,h,id,here,halt,running){
  const box=document.createElement('div');
  box.innerHTML='<select style="width:100%;margin:6px 0" aria-label="选择附件消息"></select><button id="collect">采集本组附件</button> <button id="supplement">导出附件包</button><p role="status"></p>';
  (shadow.getElementById('fileTools')||shadow.querySelector('section')).append(box);
  const [select,start,save,info]=box.children;
  const manual=document.createElement('input');
  manual.type='file';manual.hidden=true;
  const retry=document.createElement('button');
  retry.textContent='补入已下载的文件';
  retry.onclick=()=>manual.click();
  const manualTools=document.createElement('details');
  const label=document.createElement('summary');
  label.textContent='手动补采（可选）';
  label.style.cursor='pointer';
  manualTools.append(label,select,start,retry,manual);
  box.replaceChildren(info,save,manualTools);
  async function digest(data){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
  }
  manual.onchange=async()=>{
    const file=manual.files[0];manual.value='';
    if(!file||busy)return;
    const matches=[...files.values()].filter(f=>f.messageId===select.value&&f.status!=='saved'&&f.name===file.name.replace(/ \(\d+\)(?=\.[^.]+$)/,''));
    if(matches.length!==1||!file.size||file.size>20*1024*1024||total>60*1024*1024){info.textContent='请选择本组唯一匹配的未保存文件（单个不超过 20 MiB）';return}
    const f=matches[0],data=new Uint8Array(await file.arrayBuffer());
    let binary='';
    for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
    if(sensitiveAttachment(binary)){f.status='protected';update();return}
    if(f.expectedSize&&f.expectedSize!==data.length){info.textContent='附件长度与原始记录不符';return}
    if(/\.zip$/i.test(f.name)&&!binary.startsWith('PK')){info.textContent='ZIP 格式不正确';return}
    Object.assign(f,{size:data.length,sha256:await digest(data),bytes:btoa(binary),status:'saved',source:'local'});
    total+=data.length;update();
  };
  const files=new Map();
  let busy=false,total=0;
  function update(){
    const items=[...files.values()],groups=[...new Set(items.map(f=>f.messageId))];
    box.hidden=!groups.length;
    for(const mid of groups){
      if([...select.options].some(o=>o.value===mid))continue;
      const list=items.filter(f=>f.messageId===mid);
      select.add(new Option(list.length+' 个文件 · '+mid.slice(0,8)+' · '+list[0].name,mid));
    }
    const group=items.filter(f=>f.messageId===select.value);
    const reason={ambiguous:'同一消息存在多个同名文件，无法确定对应关系',expired:'链接失效',denied:'无权读取',failed:'读取失败',unconfirmed:'未能读取，可手动补入',unmounted:'请滚动至文件卡后重试',oversize:'文件超限'};
    reason.protected='疑似包含凭证，仅保留引用';
    if(!busy)info.innerText=counts()+(manualTools.open?group.filter(f=>reason[f.status]).map(f=>'\n'+f.name+' · '+reason[f.status]).join(''):'');
    retry.hidden=busy||!group.some(f=>reason[f.status]);
    save.disabled=busy||!items.some(f=>f.status!=='missing');
  }
  manualTools.ontoggle=select.onchange=update;update();
  function sync(){
    for(const f of archiveFiles(h.pages.flatMap(p=>p.messages).filter(m=>h.visible.has(m.id)))){
      const key=JSON.stringify([f.messageId,f.fileId]);
      if(!files.has(key))files.set(key,f);
    }
    update();
  }
  function get(f,button){
    return new Promise(resolve=>{
      const key=crypto.randomUUID();
      const timer=setTimeout(()=>end({status:'unconfirmed'}),f.upload?45000:15000);
      let watcher,opened=false,downloaded=false,finished=false;
      const panel=()=>[...document.querySelectorAll('[role=tabpanel][data-tab-id]')].find(p=>
        p.getAttribute('aria-label')===f.name&&p.dataset.tabId.startsWith('chatgpt-file:'+id+':user:'+f.messageId+':'));
      const control=(p,re)=>[...(p?.querySelectorAll('button[aria-label]')||[])].find(b=>!b.disabled&&re.test(b.getAttribute('aria-label')));
      async function end(result){
        if(finished)return;
        finished=true;
        clearInterval(watcher);
        clearTimeout(timer);window.removeEventListener('archive-file-result',receive);
        window.dispatchEvent(new CustomEvent('archive-file-end',{detail:key}));
        if(opened&&here()){
          // An associated response can finish before the right-hand pane mounts.
          for(let n=0;n<20&&here();n++){
            const close=control(panel(),/^(关闭查看器|Close viewer)$/i);
            if(close){close.click();break}
            await new Promise(r=>setTimeout(r,150));
          }
        }
        resolve(result);
      }
      function receive(e){
        let r;try{r=JSON.parse(e.detail)}catch{return}
        if(r.key!==key||!here())return;
        if(r.status!=='saved')return end({status:['expired','denied','oversize','failed','unconfirmed','protected'].includes(r.status)?r.status:'failed'});
        if(typeof r.bytes!=='string'||r.bytes.length>28e6)return end({status:'oversize'});
        const binary=atob(r.bytes);
        if(f.expectedSize&&binary.length!==f.expectedSize)return end({status:'unconfirmed'});
        if(sensitiveAttachment(binary))return end({status:'protected'});
        end({status:'saved',bytes:r.bytes,via:r.via==='blob'?'blob':'response'});
      }
      window.addEventListener('archive-file-result',receive);
      const arm=()=>window.dispatchEvent(new CustomEvent('archive-file-start',{detail:JSON.stringify({key,id:f.fileId,library:f.library,name:f.name,expectedSize:f.expectedSize,mime:f.mime})}));
      if(f.upload){
        if(document.querySelector('[role=tabpanel][data-tab-id^="chatgpt-file:"]'))return end({status:'unconfirmed'});
        opened=true;
        watcher=setInterval(()=>{
          if(!here())return end({status:'unconfirmed'});
          const dl=control(panel(),/^(下载|Download)$/i);
          if(dl&&!downloaded){downloaded=true;arm();dl.click()}
        },350);
      }else arm();
      button.click();
    });
  }
  async function uploadedImage(f,button){
    const img=button.querySelector('img');
    if(!img||!/^image\/(png|jpeg|gif|webp|avif)$/.test(f.mime)||f.expectedSize>20*1024*1024)return;
    for(let n=0;n<12&&!img.currentSrc&&img.isConnected;n++)await new Promise(r=>setTimeout(r,200));
    const url=img.currentSrc;
    if(!url.startsWith('blob:'+location.origin+'/')||!here())return;
    try{
      const data=await (await fetch(url,{signal:AbortSignal.timeout(4000)})).blob();
      if(data.size!==f.expectedSize||data.type!==f.mime||!here()||!img.isConnected||img.currentSrc!==url)return;
      const bytes=new Uint8Array(await data.arrayBuffer());
      let binary='';
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      if(sensitiveAttachment(binary))return {status:'protected'};
      const a=document.createElement('a');a.href=url;a.download=f.name;a.click();
      return {status:'saved',bytes:btoa(binary),source:'matched-upload-blob'};
    }catch{return}
  }
  function counts(){
    const all=[...files.values()];
    return '附件已存 '+all.filter(f=>f.status==='saved').length+'/'+all.length+' · 失效 '+all.filter(f=>f.status==='expired').length+' · 安全排除 '+all.filter(f=>f.status==='protected').length+' · 待核实 '+all.filter(f=>!['missing','saved','expired','protected'].includes(f.status)).length;
  }
  const attempts=new Map(),waits=new Map();
  function rootFor(mid){
    const escaped=CSS.escape(mid);
    return document.querySelector('[data-response-body="'+escaped+'"],[data-message-id="'+escaped+'"],[data-chatgpt-selection-message-id="'+escaped+'"],[data-chatgpt-search-message-ids~="'+escaped+'"]');
  }
  function buttonsFor(root,f){
    const name=f.name;
    if(f.upload)return [...(root?.querySelectorAll('button[aria-label]')||[])].filter(b=>!b.disabled&&b.getAttribute('aria-label')===name&&
      (b.classList.contains('peer/resource-card')||b.querySelector('img')?.alt===name));
    return [...(root?.querySelectorAll('button[aria-label]')||[])].filter(b=>!b.disabled&&/^(下载文件|Download file)$/i.test(b.getAttribute('aria-label'))&&b.parentElement?.parentElement?.textContent.trim()===name);
  }
  // A new scroll direction is not a new download request. Retry a failed
  // read once automatically. Unmounted cards have no read attempt yet.
  const done=f=>['saved','expired','denied','oversize','protected'].includes(f.status)||f.readCount>=2;
  function tick(pass){
    if(busy)return true;
    for(const f of files.values()){
      if(done(f))continue;
      // ChatGPT mounts rows of one group independently, sometimes after another
      // file in the group finishes. Retry a newly appeared row on this pass.
      if(attempts.get(f)===pass){
        if(f.status!=='unmounted'||!buttonsFor(rootFor(f.messageId),f).length)continue;
        attempts.delete(f);
      }
      const root=rootFor(f.messageId);
      if(!root)continue;
      if(!buttonsFor(root,f).length){
        const key=pass+':'+f.messageId;
        if(!waits.has(key))waits.set(key,performance.now());
        if(performance.now()-waits.get(key)<2800)return true;
      }
      select.value=f.messageId;
      collect(pass);
      return true;
    }
    return false;
  }
  function finish(){
    for(const f of files.values())if(f.status==='missing')f.status='unmounted';
    update();
  }
  start.onclick=()=>{halt();collect()};
  async function collect(pass){
    if(busy||!here())return;
    busy=start.disabled=select.disabled=save.disabled=true;
    const list=[...files.values()].filter(f=>f.messageId===select.value);
    try{
      const jobs=[];
      for(const f of list){
        if(!here()||!box.isConnected||(pass&&!running()))break;
        if(f.status==='saved')continue;
        if(pass&&(attempts.get(f)===pass||done(f)))continue;
        if(pass)attempts.set(f,pass);
        const buttons=buttonsFor(rootFor(f.messageId),f);
        info.innerText=counts()+'\n正在读取 '+f.name;
        // The same file card can occur both inline and in a trailing list.
        // Only collapse these when metadata resolves to exactly one file ID in this message.
        if(list.filter(g=>g.name===f.name).length!==1){f.status='ambiguous';continue}
        if(!buttons.length){f.status='unmounted';continue}
        if(total>60*1024*1024){f.status='oversize';continue}
        jobs.push(f);
      }
      async function readFile(f){
        const button=buttonsFor(rootFor(f.messageId),f).at(-1);
        if(!button){f.status='unmounted';return}
        if(total>=60*1024*1024){f.status='oversize';return}
        f.status='unconfirmed';
        const since=performance.now();
        f.readStart=Date.now();
        let result=(f.upload&&await uploadedImage(f,button))||await get(f,button);
        if(result.status==='saved'){
          const data=Uint8Array.from(atob(result.bytes),c=>c.charCodeAt(0));
          if(total+data.length>60*1024*1024){f.status='oversize';return}
          result.size=data.length;
          total+=data.length;
          result.sha256=await digest(data);
        }
        Object.assign(f,result);
        f.readEnd=Date.now();
        f.readMs=(f.readMs||0)+Math.round(performance.now()-since);
        f.readCount=(f.readCount||0)+1;
        info.innerText=counts();
      }
      // A group belongs to one message. Distinct groups (possibly same
      // names in different versions) never overlap. Uploads share one pane.
      async function worker(){
        while(jobs.length&&here()&&box.isConnected&&(!pass||running())){
          const f=jobs.shift();
          try{await readFile(f)}catch{f.status='failed'}
        }
      }
      const limit=jobs.some(f=>f.upload||f.fileId.startsWith('sandbox:'))?1:3;
      await Promise.all(Array.from({length:Math.min(limit,jobs.length)},worker));
    }catch{info.textContent='读取失败，稍后补扫'}finally{busy=start.disabled=select.disabled=false;update()}
  };
  save.onclick=()=>{
    const a=document.createElement('a');
    const pkg={platform:'chatgpt',archiveVersion:1,kind:'archive-files-v1',conversationId:id,files:[...files.values()].filter(f=>f.status!=='missing')};
    a.href=URL.createObjectURL(new Blob([JSON.stringify(pkg)],{type:'application/json'}));
    a.download='attachments-'+id+'-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  };
  return {sync,files,tick,finish};
}

