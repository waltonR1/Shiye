import {chromium} from 'playwright-core'
import path from 'node:path'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const ext=path.resolve(process.argv[2]||'output/capture-extension')
const browser=process.argv.find(s=>s.startsWith('--browser='))?.slice(10)||'chromium'
assert(['chromium','chrome','msedge','brave'].includes(browser))
if(browser==='brave')assert(process.env.BRAVE_PATH,'Set BRAVE_PATH to the Brave executable')
const c=await chromium.launchPersistentContext('',{
 ...(browser==='brave'?{executablePath:process.env.BRAVE_PATH}:{channel:browser}),
 headless:true,offline:true,chromiumSandbox:true,viewport:{width:1180,height:760},
 ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging']
})
try {
 c.setDefaultTimeout(10000)
 console.log(browser,c.browser().version())
 const session=await c.browser().newBrowserCDPSession()
 const {id}=await session.send('Extensions.loadUnpacked',{path:ext})
 const w=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
 assert.equal(new URL(w.url()).hostname,id)
 const manifest=await w.evaluate(()=>chrome.runtime.getManifest())
 assert.equal(manifest.version,JSON.parse(fs.readFileSync('package.json')).version)
 for(const [n,file] of Object.entries({...manifest.icons,...manifest.action.default_icon})){
  const b=fs.readFileSync(path.join(ext,file))
  assert.equal(b.readUInt32BE(16),+n);assert.equal(b.readUInt32BE(20),+n)
 }
 const p=await c.newPage(),errors=[]
 p.setDefaultTimeout(6000)
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external request')})
 await p.goto(new URL('viewer/index.html',w.url()).href)
 const button=name=>p.getByRole('button',{name,exact:true}).click()
 const picker=name=>p.getByRole('combobox',{name})
 const key=k=>p.keyboard.press(k)
 await p.locator('.storage-summary').waitFor()
 const manual=await p.evaluate(()=>typeof window.showDirectoryPicker!=='function')
 if(manual){
  assert.equal(browser,'brave','Expected native directory picker')
  await p.getByText(/手动导入/).first().waitFor()
 }else{
  await p.evaluate(async()=>{
   const root=await navigator.storage.getDirectory()
   // Inspect the delta before compaction. The maintenance suite tests merging separately.
   await archiveSetting('organizeOptions',{dedup:true,compact:false})
   window.showDirectoryPicker=async()=>root.getDirectoryHandle('demo',{create:true})
  })
  await button('选择归档目录')
  await p.getByRole('button',{name:'重新扫描目录'}).waitFor()
  await p.locator('.storage-summary[title^="已连接"]:enabled').waitFor()
  await button('本地数据')
  const modal=p.locator('.data-modal')
  assert.equal(await modal.locator('.folder-info strong').innerText(),'demo')
  await modal.locator('summary').click()
  await modal.locator('.rules button').first().waitFor()
  assert.equal(await modal.locator('.backup-tools input[type=file]').count(),1)
  await key('Escape')
  await modal.waitFor({state:'hidden'})
 }
 const titles=['春季书单','活动邀请函','第一次活动怎么安排']
 for(const [i,title] of titles.entries()){
  const texts=['第一次读书会有 8 个人参加，怎么安排好这 90 分钟？','## 周末读书会\n\n第一次见面，可以围绕 **一段喜欢的文字** 展开。每人带一本书，不必提前读完同一本。\n\n| 时间 | 环节 | 做什么 |\n|---|---|---|\n| 14:00 – 14:10 | 认识彼此 | 用一句话介绍带来的书 |\n| 14:10 – 14:50 | 轮流分享 | 每人 5 分钟，读一小段并说说理由 |\n| 14:50 – 15:20 | 自由讨论 | 挑两个大家感兴趣的话题 |\n| 15:20 – 15:30 | 收尾 | 交换书单，约好下次时间 |\n\n### 可以这样开场\n\n> 如果只能带走书里的一句话，你会选哪一句？\n\n桌上放几张空白卡片，方便大家随手记下想借阅的书名。']
  const data={conversation:{id:'demo-'+i,title},messages:texts.map((text,j)=>({id:'sample-'+i+'-'+j,author:{role:j?'assistant':'user'},content:{content_type:'text',parts:[text]}}))}
  await p.locator(i===0?'.library-start input':'.open-file input').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await p.waitForFunction(i=>document.querySelectorAll('.conversation-link').length===i+1,i)
 }
 await p.evaluate(()=>{
  localStorage.setItem('archive.theme','light')
  localStorage.setItem('archive.layout.v1',JSON.stringify({projects:[{id:'book',name:'周末读书会'}],assignments:{'demo-1':'book','demo-2':'book'},hidden:[],folded:[],sources:{},names:{}}))
 })
 await p.reload()
 await button(titles[2])
 await p.locator('.thread table').waitFor()
 assert.equal(await p.locator('.group-count').innerText(),'2')
 assert.match(await p.locator('.reading-title small').innerText(),/^2 条消息$/)
 await p.mouse.move(800,20)
 if(process.argv.includes('--docs'))await p.screenshot({path:'docs/images/preview.png',animations:'disabled'})
 await picker('主题').click()
 await key('End');await key('Enter')
 assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark')
 await button('本地数据')
 await p.getByText(manual?/此浏览器不支持目录授权/:'检查并恢复会话').waitFor()
 await button('关闭')
 await button('管理会话 '+titles[2])
 await picker('所属项目').click()
 await p.getByRole('option',{name:'未分组'}).click()
 await button('关闭')
 await button('搜索对话')
 await picker('搜索范围').click()
 await key('Escape')
 await p.locator('.search-modal[open]').waitFor()
 await picker('搜索范围').click()
 await p.getByRole('option',{name:'周末读书会'}).click()
 await key('Escape')
 await button('管理项目 周末读书会')
 const [d]=await Promise.all([p.waitForEvent('download'),p.locator('.export-md').click()])
 assert.equal(await d.failure(),null)
 assert.equal(fs.readFileSync(await d.path()).readUInt16LE(fs.statSync(await d.path()).size-12),2)
 await p.reload()
 await checkCapture(c,p,manual)
 assert.deepEqual(errors,[])
 console.log('PASS',manifest.version,'icons, synthetic import, menus, keyboard, project ZIP, offline')
}finally{await c.close()}

// Use an offline response fixture and the same one-shot marker as the toolbar.
// OPFS replaces the native folder dialog. No user profile or network is needed.
async function checkCapture(context,viewer,manual){
 const tab=await context.newPage()
 let alternate=false
 const key=i=>alternate&&i>0?'alt'+i:'item'+i
 const messages=['周末出行','## 早上活动\n\n参观美术馆']
 await tab.route('**/*',route=>{
  if(route.request().resourceType()==='document'){
   const rows=messages.map((s,i)=>'<article><div data-message-author-role="'+(i%2?'assistant':'user')+'" data-message-id="'+key(i)+'">'+s+'</div></article>')
   return route.fulfill({contentType:'text/html; charset=utf-8',body:'<main><div class="thread-scroll-container">'+rows.join('')+'</div></main><script>fetch("/test/synthetic/messages")</script>'})
  }
  return route.fulfill({json:{
   messages:messages.map((s,i)=>({id:key(i),author:{role:i%2?'assistant':'user'},status:'finished_successfully',content:{content_type:'text',parts:[s]}})),
   page_info:{has_previous_page:false,has_next_page:false,start_cursor:'item0',end_cursor:key(messages.length-1)}
  }})
 })
 if(!manual)await viewer.locator('.storage-summary[title^="已连接"]').waitFor()
 await tab.goto('https://chatgpt.com/c/synthetic')
 const panel=tab.locator('#local-archive-capture-panel')
 assert.equal(await panel.count(),0)
 for(const step of ['full','delta','unchanged']){
  if(step==='delta')messages.push('再加一项','傍晚散步')
  await tab.evaluate(()=>sessionStorage.setItem('local-archive-once','synthetic|'+Date.now()))
  await tab.reload()
  await panel.waitFor({state:'attached'})
  if(manual){
   const session=await context.newCDPSession(tab)
   const {root}=await session.send('DOM.getDocument',{depth:-1,pierce:true})
   const nodes=[]
   function visit(n){
    nodes.push(n)
    for(const child of [...n.children||[],...n.shadowRoots||[]])visit(child)
   }
   visit(root)
   const button=nodes.find(n=>n.nodeName==='BUTTON'&&n.attributes?.includes('export'))
   assert(button)
   const {object}=await session.send('DOM.resolveNode',{nodeId:button.nodeId})
   const call=(fn)=>session.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:fn})
   const waitForPrompt=async()=>{
    for(let i=0;i<100;i++){
     const {result}=await call("function(){return this.getRootNode().textContent.includes('请手动导出采集包')}")
     if(result.value)return
     await tab.waitForTimeout(150)
    }
    throw Error('Manual export prompt missing')
   }
   await waitForPrompt()
   const [file]=await Promise.all([tab.waitForEvent('download'),call('function(){this.click()}')])
   const bytes=fs.readFileSync(await file.path())
   assert.equal(JSON.parse(bytes).completion.state,'coverage-only')
   await viewer.locator('.open-file input').setInputFiles({name:file.suggestedFilename(),mimeType:'application/json',buffer:bytes})
   await viewer.getByRole('button',{name:'synthetic',exact:true}).click()
   await viewer.reload()
   await viewer.getByText('参观美术馆',{exact:true}).first().waitFor()
   console.log('PASS manual capture, JSON export, import, reload')
   return
  }
  await tab.waitForFunction(()=>document.getElementById('local-archive-capture-panel')?.dataset.finished==='true',null,{timeout:20000})
  if(step==='full')await viewer.getByRole('button',{name:'synthetic',exact:true}).click()
  await viewer.getByText(step==='full'?'参观美术馆':'傍晚散步',{exact:true}).first().waitFor()
  await viewer.evaluate(()=>navigator.locks.request('archive-apply',()=>true))
  const files=await viewer.evaluate(async()=>{
   const dir=await (await (await navigator.storage.getDirectory()).getDirectoryHandle('demo')).getDirectoryHandle('synthetic')
   const names=[]
   for await(const name of dir.keys())names.push(name.split('-')[0])
   return names.sort()
  })
  assert.deepEqual(files,step==='full'?['capture']:['capture','delta'])
  console.log('PASS',step)
 }
 await viewer.reload()
 await viewer.getByText('傍晚散步',{exact:true}).first().waitFor()
 await viewer.keyboard.press('Control+f')
 await viewer.locator('.search-modal input').first().fill('参观美术馆')
 await viewer.locator('.search-modal').getByText(/参观美术馆/).first().waitFor()
 await viewer.keyboard.press('Enter')
 await viewer.locator('.search-modal[open]').waitFor({state:'hidden'})
 await viewer.getByRole('button',{name:'管理会话 synthetic',exact:true}).click()
 const [download]=await Promise.all([viewer.waitForEvent('download'),viewer.locator('.export-md').click()])
 const md=fs.readFileSync(await download.path(),'utf8')
 let last=-1
 for(const s of ['周末出行','参观美术馆','再加一项','傍晚散步']){
  assert.equal(md.split(s).length,2)
  assert(md.indexOf(s)>last)
  last=md.indexOf(s)
 }
 console.log('PASS reload, search, Markdown order')
 await viewer.keyboard.press('Escape')
 alternate=true
 messages.splice(1,3,'另一个回答')
 await tab.evaluate(()=>sessionStorage.setItem('local-archive-once','synthetic|'+Date.now()))
 await tab.reload()
 await viewer.locator('#message-alt1').waitFor({timeout:25000})
 await viewer.locator('#message-alt1 .fork-switch button:enabled').click()
 await viewer.locator('#message-item3').waitFor()
 messages.push('另一条追问','继续新路径')
 await tab.evaluate(()=>sessionStorage.setItem('local-archive-once','synthetic|'+Date.now()))
 await tab.reload()
 await viewer.waitForFunction(async()=>{
  const db=await new Promise(ok=>{const r=indexedDB.open('offline-conversations');r.onsuccess=()=>ok(r.result)})
  const r=db.transaction('catalog').objectStore('catalog').get('synthetic')
  const head=await new Promise(ok=>r.onsuccess=()=>ok(r.result))
  db.close()
  return head?.ids.at(-1)==='alt3'
 },null,{timeout:25000})
 await viewer.locator('#message-item3').waitFor()
 await viewer.locator('#message-item1 .fork-switch button:enabled').click()
 await viewer.locator('#message-alt3').waitFor()
 console.log('PASS shorter fork, branch increment, preserve selection')
 const packages=await viewer.evaluate(async()=>{
  const folder=await (await archiveSetting('directory')).getDirectoryHandle('synthetic')
  const packs=[]
  for await(const file of folder.values())packs.push([file.name,await (await file.getFile()).text()])
  return packs
 })
 // Rebuild from the raw directory alone in a new empty OPFS subdirectory.
 const fresh=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]})
 try{
 const sw=fresh.serviceWorkers()[0]||await fresh.waitForEvent('serviceworker')
 const isolated=await fresh.newPage()
 await isolated.goto(new URL('viewer/index.html',sw.url()).href)
 await isolated.evaluate(async packs=>{
  const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('fork-restore',{create:true})
  const folder=await root.getDirectoryHandle('synthetic',{create:true})
  for(const [name,text] of packs){
   const w=await (await folder.getFileHandle(name,{create:true})).createWritable()
   await w.write(text);await w.close()
  }
  await archiveSetting('directory',root)

 },packages)
 await isolated.reload()
 await isolated.locator('#message-alt3').waitFor({timeout:12000})
 await isolated.locator('#message-alt1 .fork-switch button:enabled').click()
 await isolated.locator('#message-item3').waitFor()
 assert.equal(await isolated.locator('.sidebar-error').count(),0)
 console.log('PASS blank catalog restores both paths from',packages.length,'files')
 }finally{await fresh.close()}
}
