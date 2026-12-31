// Two independent profiles. Directory bytes travel in memory, never through the network.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'
import {createHash} from 'node:crypto'
const ext=path.resolve('output/capture-extension')
const note='archive.v2/deepseek.example/1/textarea/0'
const edits={
 'archive.branch.v1/deepseek.example':JSON.stringify([['1','3']]),
 'archive.read.v1/deepseek.example/branch/2':JSON.stringify({id:'message-2',top:80,y:0}),
 [note]:'my note',
 'archive.v2/deepseek.example/1/radio/0':'2',
 'archive.v2/deepseek.example/1/checkbox/0':'true',
 'archive.read.v1/deepseek.example':JSON.stringify({id:'message-1',top:80,y:0}),
 'archive.active':'deepseek.example'
}
const raw=JSON.stringify({archiveVersion:1,version:1,platform:'deepseek',kind:'deepseek-full-v1',
 conversationId:'deepseek.example',exportedAt:new Date().toISOString(),
 session:{id:'example',title:'Example',current_message_id:2},
 messages:[{message_id:1,parent_id:null,role:'USER',content:'Question'},{message_id:2,parent_id:1,role:'ASSISTANT',content:'Reply'},{message_id:3,parent_id:1,role:'ASSISTANT',content:'Alternate'}]})
const file='capture-'+createHash('sha256').update(raw).digest('hex')+'.json'
async function profile(files,initial,test){
 const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
  args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--disable-background-networking']})
 try{
  const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:12000})
  const p=await ctx.newPage()
  p.setDefaultTimeout(8000)
  await ctx.setOffline(true)
  await p.goto(new URL('viewer/index.html',sw.url()).href)
  await p.locator('.storage-settings').waitFor()
  await p.evaluate(async({files,initial,file,raw})=>{
   const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('migration',{create:true})
   const put=async(d,name,text)=>{
    const w=await (await d.getFileHandle(name,{create:true})).createWritable()
    await w.write(text);await w.close()
   }
   await put(await dir.getDirectoryHandle('deepseek.example',{create:true}),file,raw)
   for(const [name,text] of files)await put(dir,name,text)
   Object.assign(localStorage,initial)
   window.showDirectoryPicker=async()=>dir
  },{files,initial,file,raw})
  await p.locator('.storage-summary').click()
  await p.locator('article.turn').nth(1).waitFor()
  await p.locator('.storage-summary:not([disabled])').waitFor()
  return await test(p)
 }finally{await ctx.close()}
}
async function states(p){
 return p.evaluate(()=>navigator.locks.request('shiye-personal',async()=>{
  const files=[]
  for await(const h of (await archiveSetting('directory')).values()){
   if(h.name.startsWith('shiye-state-'))files.push([h.name,await (await h.getFile()).text()])
  }
  return files.sort()
 }))
}
async function project(p,name){
 await p.getByText('新建项目',{exact:true}).click()
 await p.locator('dialog[open] input[required]').fill(name)
 await p.locator('dialog[open] button.solid').click()
 for(let i=0;i<60;i++){
  const files=await states(p)
  if(files.some(([,s])=>s.includes(name)))return files
  await p.waitForTimeout(100)
 }
 throw Error('Missing automatic save')
}
const saved=await profile([],{...edits,unrelated:'omit-this'},async p=>{
 await project(p,'Alpha')
 await p.getByRole('button',{name:'管理会话 Example'}).click()
 await p.getByRole('combobox',{name:'所属项目'}).click()
 await p.getByRole('option',{name:'Alpha'}).click()
 await p.locator('dialog[open] footer button.solid').click()
 const files=await project(p,'Beta')
 assert.equal(files.length,2)
 assert(!JSON.stringify(files).includes('omit-this'))
 return files.sort((a,b)=>JSON.parse(b[1]).revision-JSON.parse(a[1]).revision)
})
await profile(saved,{},async p=>{
 await p.locator('#message-3').waitFor()
 const actual=await p.evaluate(()=>({...localStorage}))
 for(const [key,v] of Object.entries(edits))assert.equal(actual[key],v)
 const layout=JSON.parse(actual['archive.layout.v1'])
 assert.equal(layout.assignments['deepseek.example'],layout.projects.find(x=>x.name==='Alpha').id)
 assert(layout.projects.some(x=>x.name==='Beta'))
 await p.evaluate(k=>{localStorage.setItem(k,'recent edit');window.dispatchEvent(new Event('shiye-personal-change'))},note)
 await p.reload()
 await p.locator('article.turn').nth(1).waitFor()
 assert((await states(p)).some(([,s])=>s.includes('recent edit')))
})
const bad=saved.map(([name])=>[name,'{broken'])
await profile([bad[0],saved[1]],{},async p=>{
 assert.equal(await p.evaluate(k=>localStorage.getItem(k),note),edits[note])
 assert(!(await p.evaluate(()=>localStorage.getItem('archive.layout.v1'))).includes('Beta'))
})
await profile(bad,{[note]:'untouched'},async p=>{
 assert.equal(await p.evaluate(k=>localStorage.getItem(k),note),'untouched')
 assert.deepEqual(await states(p),bad.sort())
})
await profile(saved,{[note]:'conflicting edit'},async p=>{
 await p.locator('.storage-settings').click()
 await p.getByText('使用目录中的修改',{exact:true}).waitFor()
 assert.deepEqual(await states(p),saved.slice().sort())
 assert.equal(await p.evaluate(k=>localStorage.getItem(k),note),'conflicting edit')
 p.once('dialog',dialog=>dialog.accept())
 await p.getByText('使用目录中的修改',{exact:true}).click()
 await p.waitForFunction(k=>localStorage.getItem(k)==='my note',note)
})
await profile(saved,{},async p=>{
 await p.evaluate(k=>{
   const proto=FileSystemHandle.prototype
   window.realPermission=proto.queryPermission
   proto.queryPermission=async()=>'denied'
   localStorage.setItem(k,'pending edit')
   window.dispatchEvent(new Event('shiye-personal-change'))
 },note)
 await p.locator('.sidebar-error').filter({hasText:'重新授权'}).waitFor()
 assert(!(await states(p)).some(([,s])=>s.includes('pending edit')))
 await p.evaluate(()=>{FileSystemHandle.prototype.queryPermission=window.realPermission})
 await p.locator('.storage-settings').click()
 await p.getByText('检查并恢复会话',{exact:true}).click()
 await p.locator('.storage-summary:not([disabled])').waitFor()
 assert((await states(p)).some(([,s])=>s.includes('pending edit')))
})
console.log('PASS permission retry')
console.log('PASS automatic save, project assignment, clean restore, interrupted edit, corruption, conflict')
