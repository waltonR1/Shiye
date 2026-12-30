import {chromium} from 'playwright-core'
import path from 'node:path'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const ext=path.resolve(process.argv[2]||'output/capture-extension')
const c=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,chromiumSandbox:true,viewport:{width:1180,height:760},args:['--disable-extensions-except='+ext,'--load-extension='+ext]})
try {
 const w=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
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
 await p.evaluate(async()=>{
  const root=await navigator.storage.getDirectory()
  window.showDirectoryPicker=async()=>root.getDirectoryHandle('demo',{create:true})
 })
 await p.locator('.storage-summary').click()
 await p.locator('.storage-summary[title^="已连接"]:enabled').waitFor()
 const titles=['春季书单','活动邀请函','第一次活动怎么安排']
 for(const [i,title] of titles.entries()){
  const texts=['第一次读书会有 8 个人参加，怎么安排好这 90 分钟？','## 周末读书会\n\n第一次见面，可以围绕 **一段喜欢的文字** 展开。每人带一本书，不必提前读完同一本。\n\n| 时间 | 环节 | 做什么 |\n|---|---|---|\n| 14:00 – 14:10 | 认识彼此 | 用一句话介绍带来的书 |\n| 14:10 – 14:50 | 轮流分享 | 每人 5 分钟，读一小段并说说理由 |\n| 14:50 – 15:20 | 自由讨论 | 挑两个大家感兴趣的话题 |\n| 15:20 – 15:30 | 收尾 | 交换书单，约好下次时间 |\n\n### 可以这样开场\n\n> 如果只能带走书里的一句话，你会选哪一句？\n\n桌上放几张空白卡片，方便大家随手记下想借阅的书名。']
  const data={conversation:{id:'demo-'+i,title},messages:texts.map((text,j)=>({id:'sample-'+i+'-'+j,author:{role:j?'assistant':'user'},content:{content_type:'text',parts:[text]}}))}
  await p.locator('.open-file input').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await p.waitForFunction(i=>document.querySelectorAll('.conversation-link').length===i+1,i)
 }
 await p.evaluate(()=>{
  localStorage.setItem('archive.theme','light')
  localStorage.setItem('archive.layout.v1',JSON.stringify({projects:[{id:'book',name:'周末读书会'}],assignments:{'demo-1':'book','demo-2':'book'},hidden:[],folded:[],sources:{},names:{}}))
 })
 await p.reload()
 await button(titles[2])
 await p.locator('.thread table').waitFor()
 await p.mouse.move(800,20)
 if(process.argv.includes('--docs'))await p.screenshot({path:'docs/images/preview.png',animations:'disabled'})
 await picker('主题').click()
 await key('End');await key('Enter')
 assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark')
 await button('本地数据')
 await p.getByText('检查并恢复会话').waitFor()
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
 assert.deepEqual(errors,[])
 console.log('PASS',manifest.version,'icons, synthetic import, menus, keyboard, project ZIP, offline')
}finally{await c.close()}
