import '../src/archive/archive-model.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const rows=[[1,null],[2,1],[3,2],[4,3],[5,2],[6,5],[8,3],[10,1],[11,10],[12,11]].map(([message_id,parent_id])=>({message_id,parent_id,role:message_id%2?'USER':'ASSISTANT',content:'turn'+message_id,status:'FINISHED'}))
const raw=await globalThis.shiyeDeepSeek.pack({chat_session:{id:'sample',title:'Example',current_message_id:4},chat_messages:rows})
import {chromium} from 'playwright-core'
import path from 'node:path'
const ex=path.resolve('output/capture-extension')
const c=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,args:['--disable-extensions-except='+ex,'--load-extension='+ex]})
try{
const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
const p=await c.newPage();p.setDefaultTimeout(4000)
await p.goto(new URL('viewer/index.html',sw.url()).href)
await p.locator('.library-start').waitFor()

await p.locator('.library-start input').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))})

const read=()=>p.locator('.turn').evaluateAll(a=>a.map(e=>Number(e.id.slice(8))))
for(const [id,i,leaf] of [[4,1,8],[3,1,6],[2,1,12],[10,0,6],[5,0,8],[8,0,4],[4,1,8]]){
 await p.locator('#message-'+id+' .fork-switch button').nth(i).click()
 await p.locator('#message-'+leaf).waitFor()
 const expected=[]
 for(let n=leaf;n;n=rows.find(m=>m.message_id===n).parent_id)expected.unshift(n)
 assert.deepEqual(await read(),expected)
}
await p.reload()
await p.locator('#message-8').waitFor()
// Recreate an older index without hidden rows to check the lazy upgrade.
await p.evaluate(async()=>{
 const db=await new Promise(ok=>{const r=indexedDB.open('offline-conversations');r.onsuccess=()=>ok(r.result)})
 const tx=db.transaction(['catalog','search'],'readwrite'),id='deepseek.sample'
 const request=tx.objectStore('catalog').get(id)
 request.onsuccess=()=>tx.objectStore('catalog').put({...request.result,searchVersion:2},id)
 tx.objectStore('search').put([],id)
 await new Promise(ok=>tx.oncomplete=ok)
 db.close()
})
await p.locator('.find-btn').click()
await p.locator('.search-body input').first().fill('turn12')
await p.locator('.hit').first().click()
await p.locator('#message-12').waitFor()
assert.deepEqual(await read(),[1,10,11,12])
await p.getByRole('button',{name:'管理会话 Example'}).click()
async function download(selector){
 const [d]=await Promise.all([p.waitForEvent('download'),selector.click()])
 return fs.readFileSync(await d.path()).toString()
}
const text=await download(p.locator('.export-md'))
assert(text.includes('turn12')&&!text.includes('turn8'))
const zip=await download(p.getByText('导出全部路径 · ZIP'))
assert.equal(zip.split('PK\x03\x04').length-1,4)
await p.keyboard.press('Escape')
await p.locator('.captured-path').click()
await p.locator('#message-4').waitFor()
console.log('PASS nested switch, reload, hidden search, Markdown, all 4 paths, reset')
}finally{await c.close()}
