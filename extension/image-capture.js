function imageCapture(history,here){
  const models=new Map(),branchImages={},siteIcons={},index=new Map();
  let processing=false,iconPause=0,iconStatus='';
  const queue=[];
  function sync(){
    for(const p of history.pages)for(const m of p.messages){
      if(!history.visible.has(m.id)||models.has(m.id))continue;
      models.set(m.id,archiveImageModel(m));
    }
  }
  const icon=n=>!!n.closest('[data-d-component="favicon"]');
  function positions(node){
    return [...node.querySelectorAll('img:not([data-d-component="svg"]),[aria-label="Image unavailable"]')].filter(n=>!icon(n)).map(n=>{
      if(n.tagName!=='IMG')return {unavailable:true};
      let source=null;
      if(n.currentSrc){const u=new URL(n.currentSrc);if(u.protocol==='https:')source=u.origin+u.pathname}
      return {alt:n.alt,source,loaded:!!n.naturalWidth};
    });
  }
  function branches(images){
    for(const [id,model] of models){
      for(const {query,url,source} of model.inline){
        if([...images.get(id)?.values()||[]].some(i=>i.source===source&&i.data)){
          // A retry may reveal an image previously seen only in source.
          if(branchImages[id]){
            branchImages[id]=branchImages[id].filter(i=>i.source!==source);
            if(!branchImages[id].length)delete branchImages[id];
          }
          continue;
        }
        if(!index.has(url)){index.set(url,{url,links:[]});queue.push(index.get(url))}
        const job=index.get(url);
        if(job.links.some(l=>l.id===id&&l.item.query===query))continue;
        const item={query,source};
        (branchImages[id]??=[]).push(item);
        job.links.push({id,item});
      }
    }
  }
  async function flush(){
    if(processing||!queue.length)return;
    processing=true;
    try{
      while(queue.length&&here()){
        const {url,links}=queue.shift();
        try{
          const r=await chrome.runtime.sendMessage({type:'capture-visible-image',url});
          for(const {item} of links)Object.assign(item,r?.data?{data:r.data}:{error:'未取回组件图片'});
        }catch{for(const {item} of links)item.error='读取失败'}
      }
    }finally{processing=false}
  }
  // Sample only a fully visible favicon in the active conversation. Never persist
  // the tab bitmap, or return any pixels outside the checked icon rectangles.
  function icons(thread,pass){
    if(processing||!globalThis.chrome?.runtime?.sendMessage)return processing;
    const pending=[];
    const rect=thread.getBoundingClientRect();
    for(const n of thread.querySelectorAll('[data-d-component="favicon"] img')){
      const mid=n.closest('[data-response-body],[data-message-id]');
      const id=mid?.dataset.responseBody||mid?.dataset.messageId;
      const model=models.get(id);
      if(!model||!n.currentSrc)continue;
      const src=new URL(n.currentSrc);
      if(src.origin!=='https://www.google.com'||src.pathname!=='/s2/favicons')continue;
      let host='';
      try{host=new URL(src.searchParams.get('domain')).hostname}catch{continue}
      const targets=model.citations.filter(c=>c.host===host);
      if(!targets.length)continue;
      const label=n.closest('[data-d-component="badge"]')?.textContent.trim()||host;
      const list=siteIcons[id]??=[];
      let row=list.find(r=>r.host===host&&r.label===label);
      if(!row){row={host,label,refs:targets.flatMap(t=>t.refs)};list.push(row)}
      if(row.data||!n.naturalWidth||row.lastPass===pass&&row.attempts>=2)continue;
      const b=n.getBoundingClientRect();
      if(b.width<6||b.height<6||b.width>40||b.height>40||b.top<Math.max(rect.top,65)||b.bottom>Math.min(rect.bottom,innerHeight-110)||b.left<0||b.right>innerWidth)continue;
      const visible=()=>[.2,.8].every(y=>[.2,.8].every(x=>n.closest('[data-d-component="badge"]')?.contains(document.elementFromPoint(b.x+x*b.width,b.y+y*b.height))));
      if(visible())pending.push({n,row,b,visible});
    }
    if(!pending.length){iconStatus='';return false}
    if(document.hidden){iconStatus='图标等待页面可见';return false}
    if(Date.now()<iconPause)return true;
    processing=true;
    for(const {row} of pending){
      if(row.lastPass!==pass){row.lastPass=pass;row.attempts=0}
      row.attempts=(row.attempts||0)+1;
    }
    chrome.runtime.sendMessage({type:'archive-visible-icons',width:innerWidth,height:innerHeight,
      boxes:pending.map(({b})=>[b.x,b.y,b.width,b.height])}).then(result=>{
      if(!here())return;
      if(document.hidden||result?.error==='inactive'){
        iconStatus='等待切回当前采集标签页';
        for(const {row} of pending)row.attempts--;
        return;
      }
      iconStatus='';
      pending.forEach(({n,row,b,visible},i)=>{
        const now=n.getBoundingClientRect();
        if(!result?.icons?.[i]||!n.isConnected||Math.abs(now.x-b.x)>.5||Math.abs(now.y-b.y)>.5||!visible()){
          row.error=result?.error||'unstable-or-empty';return;
        }
        delete row.error;
        row.data=result.icons[i];row.method='visible-crop';
      });
    }).catch(()=>{for(const {row} of pending)row.error='worker'}).finally(()=>{processing=false;iconPause=Date.now()+550});
    return true;
  }
  return {sync,positions,icon,icons,branchImages,siteIcons,branches,flush,get iconStatus(){return iconStatus},get busy(){return processing||queue.length>0}};
}
