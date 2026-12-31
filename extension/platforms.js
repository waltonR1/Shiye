// The worker and isolated content scripts share the same allowlist.
// Functions passed to executeScript must be self-contained.
globalThis.shiyePlatforms=(()=>{
  const chatgpt={
    id:'chatgpt',origin:'https://chatgpt.com',
    conversation(path){
      return path.match(/^\/(?:g\/[^/]+\/)?c\/([\w-]{1,128})\/?$/)?.[1]
    },
    start:function(expected){
      const id=location.pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]
      const panel=document.getElementById('local-archive-capture-panel')
      if(location.origin!=='https://chatgpt.com'||!id||id!==expected||panel&&panel.dataset.finished!=='true')return
      if(document.querySelector('[data-testid=stop-button]')||document.querySelector('#prompt-textarea')?.textContent.trim()){
        alert('请先保留草稿并等待回复完成，再开始采集。');return
      }
      sessionStorage.setItem('local-archive-once',id+'|'+Date.now())
      location.reload()
    }
  }
  const deepseek={
    id:'deepseek',origin:'https://chat.deepseek.com',
    conversation(path){return path.match(/^\/a\/chat\/s\/([\w-]{1,128})\/?$/)?.[1]},
    start:function(expected,nonce){
      if(location.origin!=='https://chat.deepseek.com'||location.pathname.replace(/\/$/,'')!=='/a/chat/s/'+expected)return
      if([...document.querySelectorAll('textarea,[contenteditable=true]')].some(e=>e.getClientRects().length&&(e.value??e.textContent)?.trim())||
        document.querySelector('[aria-label="停止生成"],[aria-label="Stop generating"]')){
        alert('先保留草稿并等待回复完成，再采集。');return
      }
      sessionStorage.setItem('shiye.deepseek.once',[expected,Date.now(),nonce].join('|'))
      location.reload()
    }
  }
  const registered=[chatgpt,deepseek]
  const validKey=id=>typeof id==='string'&&/^(?:[a-z][a-z0-9-]{0,39}\.)?[\w-]{1,128}$/.test(id)&&!(id in Object.prototype)
  function key(platform,sourceId){
    if(typeof platform!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(platform)||
      typeof sourceId!=='string'||!/^([\w-]{1,128})$/.test(sourceId))throw Error('归档平台或会话编号无效')
    const id=platform==='chatgpt'?sourceId:platform+'.'+sourceId
    if(!validKey(id))throw Error('归档会话编号无效')
    return id
  }
  function resolve(url){
    let address
    try{address=new URL(url)}catch{return}
    const adapter=registered.find(a=>a.origin===address.origin)
    const sourceId=adapter?.conversation(address.pathname)
    if(!sourceId||address.username||address.password)return
    if(sourceId in Object.prototype)return
    const id=key(adapter.id,sourceId)
    return {adapter,id,sourceId}
  }
  function accepts(sender,id){
    const target=resolve(sender.url)
    return !!target&&sender.frameId===0&&!!sender.tab&&sender.origin===target.adapter.origin&&target.id===id
  }
  return Object.freeze({resolve,accepts,key,validKey})
})()
