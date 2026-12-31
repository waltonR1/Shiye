// Version panels are separate from the virtualized conversation. Only read the
// site's own version controls, never "branch", submit, edit or regenerate.
globalThis.shiyeVersions=function(id,active,clean){
  const groups=[],issues=[],seen=new Set()
  const valid=s=>typeof s==='string'&&/^[\w-]{1,128}$/.test(s)&&!(s in Object.prototype)
  const label=b=>b.getAttribute('aria-label')||b.textContent.trim()
  const button=(el,re)=>[...el.querySelectorAll('button')].find(b=>re.test(label(b)))
  const disabled=b=>!b||b.disabled||b.getAttribute('aria-disabled')==='true'
  let busy=false
  const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
  async function until(fn){
    const start=Date.now()
    do{
      if(!active())throw Error('已中断')
      const result=fn()
      if(result)return result
      await wait(110)
    }while(Date.now()-start<9000)
    throw Error('版本预览加载超时')
  }
  const expected=new Set(), received=new Map()
  function observe(rows){
    for(const m of rows){
      if(m.author?.role!=='user')continue
      if(m.metadata?.has_versions)expected.add(m.id)
    }
  }
  let pendingAnchor, candidate
  function receive(e){
    if(!active())return
    try{
      const value=JSON.parse(e.detail,clean)
      if(value.id!==id||!Array.isArray(value.versions))return
      const anchor=value.versions[0]?.[0]?.id
      if(valid(anchor)&&value.versions.every(path=>Array.isArray(path)&&path[0]?.id===anchor&&path[0].author?.role==='user'))
        received.set(anchor,value.versions)
      else if(!valid(anchor))return
      // Edited prompts have their own IDs. Require a reply ID shown by
      // the dialog we opened before accepting a different prompt.
      if(pendingAnchor&&value.versions.every(path=>Array.isArray(path)&&path[0]?.author?.role==='user'&&valid(path[0].id)))
        candidate=value.versions
    }catch{}
  }
  window.addEventListener('archive-versions',receive)
  // The thread itself can have an empty, zero-width dialog placeholder.
  const dialogs=()=>[...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(el=>{
    const rect=el.getBoundingClientRect()
    return rect.width>0&&rect.height>0&&getComputedStyle(el).visibility==='visible'
  })
  const dialog=()=>dialogs().find(d=>/^(版本|Versions?)$/i.test(d.querySelector('h2,[role=heading]')?.textContent.trim()))
  async function read(b,anchor){
    let d
    try{
      if(!received.has(anchor)){
        if(dialogs().length)throw Error('已有对话框')
        pendingAnchor=anchor
        candidate=undefined
        b.click()
        d=await until(dialog)
      }
      const group=await until(()=>{
        const versions=received.get(anchor)
        if(versions)return {anchor,versions}
        const displayed=d?.querySelector('[data-chatgpt-selection-message-id]')?.dataset.chatgptSelectionMessageId
        if(displayed&&candidate?.some(path=>path.some(m=>m.id===displayed&&m.author?.role==='assistant')))
          return {anchor,versions:candidate,displayed}
      })
      groups.push(group)
    }catch(e){issues.push({anchor,reason:e.message?.slice(0,80)||'版本读取失败'})}
    finally{
      pendingAnchor=candidate=undefined
      if(d?.isConnected){
        button(d,/^(关闭对话框|关闭|Close dialog|Close)$/i)?.click()
        for(let i=0;i<12&&d.isConnected;i++)await wait(70)
      }
      busy=false
    }
  }
  function tick(thread,visible){
    if(busy)return true

    for(const b of thread.querySelectorAll('button[aria-label="查看版本"],button[aria-label="See versions"],button[aria-label="View versions"]')){
      const anchor=b.closest('[data-accepted-prompt-id]')?.dataset.acceptedPromptId
      if(!valid(anchor)||!visible.has(anchor)||seen.has(anchor)||disabled(b))continue
      seen.add(anchor);busy=true
      void read(b,anchor)
      return true
    }
    return false
  }
  return {
    tick,observe,
    stop:()=>window.removeEventListener('archive-versions',receive),
    get history(){
      const pending=[...expected].filter(anchor=>!seen.has(anchor))
      return {groups,issues:[...issues,...pending.map(anchor=>({anchor,reason:'未定位版本入口'}))]}
    },
    get busy(){return busy},
    get count(){return groups.reduce((n,g)=>n+g.versions.length,0)}
  }
}
