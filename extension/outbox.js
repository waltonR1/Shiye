const transfers=new Map();
const viewerUrl=()=>chrome.runtime.getURL('viewer/index.html');
async function openViewer(focus){
  const views=await chrome.runtime.getContexts({contextTypes:['TAB'],documentUrls:[viewerUrl()]});
  if(!views.length)return chrome.tabs.create({url:viewerUrl(),active:focus});
  if(focus){
    await chrome.windows.update(views[0].windowId,{focused:true});
    await chrome.tabs.update(views[0].tabId,{active:true});
  }
}
async function deliver(digest){
  await openViewer(false);
  for(let n=0;n<30;n++){
    const r=await chrome.runtime.sendMessage({type:'archive-drain',digest}).catch(()=>null);
    if(r){
      return r;
    }
    const receipt=await archiveSetting('receipt/'+digest);
    if(receipt)return receipt;
    await new Promise(done=>setTimeout(done,350));
  }
  return {pending:true,reason:'viewer'};
}
async function receivePackage(m,sender){
  const key=sender.documentId;
  if(!key||!/^\w[\w-]{0,127}$/.test(m.id)||!/^[a-f0-9]{64}$/.test(m.digest))throw Error();
  if(m.type==='archive-stage'){
    if(typeof m.part!=='string'||m.part.length>1024*1024||m.index>=256)throw Error();
    if(!m.index)transfers.set(key,{parts:[],id:m.id,digest:m.digest});
    const p=transfers.get(key);
    if(!p||p.digest!==m.digest||p.parts.length!==m.index)throw Error();
    p.parts.push(m.part);
    return {ok:true};
  }
  const p=transfers.get(key);
  transfers.delete(key);
  if(!p||p.id!==m.id||p.digest!==m.digest||p.parts.length!==m.count)throw Error();
  await archiveQueue('readwrite',s=>s.put({...p,time:Date.now()}));
  try{return await deliver(m.digest)}catch{return {pending:true}}
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(!sender.tab||sender.frameId!==0)return;
  if(m?.type==='archive-receipt'&&sender.origin==='https://chatgpt.com'&&
     new URL(sender.url).pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]===m.id&&/^[a-f0-9]{64}$/.test(m.digest)){
    archiveSetting('receipt/'+m.digest).then(r=>reply(r||{pending:true}),()=>reply({pending:true}));
    return true;
  }
  if(['archive-stage','archive-finish'].includes(m?.type)&&sender.origin==='https://chatgpt.com'&&
    new URL(sender.url).pathname.match(/\/c\/([\w-]+)\/?$/)?.[1]===m.id){
    receivePackage(m,sender).then(reply,()=>reply({failed:true}));
    return true;
  }
});
