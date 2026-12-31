const capture=document.querySelector('#capture'),view=document.querySelector('#view')
let tab
async function run(action){
  view.disabled=capture.disabled=true
  try{
    const result=await chrome.runtime.sendMessage({type:'shiye-menu',action,tabId:tab?.id,expected:shiyePlatforms.resolve(tab?.url)?.id})
    if(result?.ok){window.close();return}
    throw Error()
  }catch{
    document.querySelector('[role=alert]').textContent='未能打开，请重新点击拾页。'
    view.disabled=capture.disabled=false
  }
}
view.onclick=()=>run('view')
capture.onclick=()=>run('capture')
chrome.tabs.query({active:true,currentWindow:true}).then(([active])=>{
  tab=active
  if(shiyePlatforms.resolve(tab?.url))capture.hidden=false
  else run('view')
})
