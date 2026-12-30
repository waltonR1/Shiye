import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
const files=process.argv.slice(2)
assert(files.length,'请指定完整包和可选的后续增量包')
const ext=path.resolve('output/capture-extension')
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,chromiumSandbox:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
 const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
 const p=await ctx.newPage(),errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',req=>{if(/^https?:/.test(req.url()))errors.push('unexpected network')})
 await p.goto(new URL('viewer/index.html',worker.url()).href)
 const click=name=>p.getByRole('button',{name,exact:true}).click()
 const packages=files.map(f=>JSON.parse(fs.readFileSync(f)))
 const byId=new Map(),expected=[],texts={}
 for(const [i,file] of files.entries()){
  const raw=packages[i]
  for(const m of raw.records||raw.pages.flatMap(v=>v.messages))byId.set(m.id,m)
  for(const id of raw.network.visibleIds){
   if(expected.includes(id))continue
   expected.push(id);texts[id]=raw.snapshots[id].text
  }
  await p.locator('.open-file input').setInputFiles(file)
  await p.waitForFunction(()=>!document.querySelector('.open-file input').value,null,{timeout:120000})
  assert.equal(await p.locator('.turn').count(),Math.min(expected.length,12))
 }
 const group=p.locator('.ds-radio-group[data-decision] [role=radio][aria-checked=false]').first()
 if(await group.count())await group.click()
 const note=p.locator('.ds-textarea').first()
 if(await note.count())await note.fill('LOCAL_NOTE_SHOULD_NOT_APPEAR')
 if(process.env.TEST_LEGACY==='1'){
  await p.evaluate(async()=>{
   const db=await new Promise((ok,no)=>{const r=indexedDB.open('offline-conversations');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
   await new Promise((ok,no)=>{
    const tx=db.transaction('turns','readwrite'),s=tx.objectStore('turns'),q=s.openCursor()
    q.onsuccess=()=>{const c=q.result;if(c){const m=c.value;delete m.snapshotText;c.update(m);c.continue()}}
    tx.oncomplete=ok;tx.onabort=()=>no(tx.error)
   })
   db.close()
   const root=await navigator.storage.getDirectory()
   window.showDirectoryPicker=async()=>root
  })
  for(const f of files){
   await p.evaluate(async text=>{
    const raw=JSON.parse(text)
    const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle(raw.conversationId,{create:true})
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),v=>v.toString(16).padStart(2,'0')).join('')
    const file=await dir.getFileHandle((raw.kind?'delta-':'capture-')+digest+'.json',{create:true})
    const out=await file.createWritable();await out.write(text);await out.close()
   },fs.readFileSync(f,'utf8'))
  }
  await p.locator('.directory button').first().click()
  await p.locator('.directory button[title^="已连接"]:not(:disabled)').first().waitFor()
 }
 await p.reload()
 await p.locator('.turn').first().waitFor({state:'attached',timeout:90000})
 const name=await p.locator('.conversation-link[aria-current]').innerText()
 await click('管理会话 '+name)
 const [d]=await Promise.all([p.waitForEvent('download',{timeout:60000}),click('导出 Markdown')])
 const text=fs.readFileSync(await d.path(),'utf8')
 assert(!text.includes('LOCAL_NOTE_SHOULD_NOT_APPEAR'))
 const matches=[...text.matchAll(/^消息 ID：([^\n]+)/gm)]
 assert.deepEqual(matches.map(m=>m[1]),expected)
 for(const [i,id] of expected.entries()){
  const m=byId.get(id)
  const segment=text.slice(matches[i].index,matches[i+1]?.index)
  const parts=m.author.role==='user'?m.content.parts.filter(v=>typeof v==='string'):[texts[id]]
  for(const part of parts)assert(segment.includes(part),'内容不符 '+id)
 }
 console.log(d.suggestedFilename(),expected.length,'ordered; original user and assistant text verified;',text.length,'chars')
 assert.deepEqual(errors,[])
}finally{await ctx.close()}