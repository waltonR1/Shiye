import {chromium} from 'playwright-core'
import path from 'node:path'
import assert from 'node:assert/strict'
const ext=path.resolve('output/capture-extension')
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--disable-background-networking']})
try{
 const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:12000})
 const compact=!process.argv.includes('--keep-delta')
 const viewer=await ctx.newPage()
 await viewer.goto(new URL('viewer/index.html',worker.url()).href)
 await viewer.evaluate(async compact=>{
   const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('test',{create:true})
   await archiveSetting('directory',dir)
   await archiveSetting('organizeOptions',{dedup:true,compact})
 },compact)
 await viewer.reload()
 const id='example'
 let source={chat_session:{id,title:'Sample',current_message_id:2},chat_messages:[
   {message_id:1,parent_id:null,role:'USER',status:'FINISHED',fragments:[{type:'REQUEST',content:'user message'}]},
   {message_id:2,parent_id:1,role:'ASSISTANT',status:'FINISHED',fragments:[
    {type:'THINK',content:'text of thinking'},
    {type:'SEARCH',results:[{title:'example',url:'https://example.com',cite_index:1,snippet:'reference'}]},
    {type:'RESPONSE',content:'## Reply\n\nAnswer [citation:1]\n\n| foo | bar |\n| --- | --- |\n| A | B |'}
   ]}]}
 const page=await ctx.newPage()
 await page.route('**/*',async route=>{
   const u=new URL(route.request().url())
   if(u.origin!=='https://chat.deepseek.com')return route.abort()
   if(u.pathname==='/a/chat/s/'+id)return route.fulfill({contentType:'text/html',body:'<body><p>Offline fixture</p><script>fetch("/api/v0/chat/history_messages?chat_session_id='+id+'").then(x=>x.json()).then(x=>document.title=x.data.biz_data.chat_session.title)</script></body>'})
   if(u.pathname==='/api/v0/chat/history_messages'){
 const reset=u.searchParams.get('cache_version')==='0'&&u.searchParams.get('cache_reset_at')==='0'
 return route.fulfill({json:{data:{biz_data:reset?{...source,cache_control:'REPLACE'}:{...source,chat_messages:[],cache_control:'MERGE'}}}})
}
   return route.abort()
 })
 await page.goto('https://chat.deepseek.com/a/chat/s/'+id)
 assert.equal(await page.locator('#shiye-deepseek').count(),0)
 const start=async()=>{
   const nonce=await worker.evaluate(async id=>{
    const tab=(await chrome.tabs.query({active:true}))[0]
    const target=shiyePlatforms.resolve('https://chat.deepseek.com/a/chat/s/'+id)
    const nonce=crypto.randomUUID()
    await archiveSetting('ds-click/'+tab.id,{id:target.id,nonce,at:Date.now()})
    return nonce
   },id)
   await page.evaluate(([id,nonce])=>sessionStorage.setItem('shiye.deepseek.once',[id,Date.now(),nonce].join('|')),[id,nonce])
   await page.reload()
   await page.waitForSelector('#shiye-deepseek',{state:'attached',timeout:8000})
 }
 await start()
 await viewer.locator('.turn').nth(1).waitFor({timeout:12000})
 assert.equal(await viewer.locator('.turn table').count(),1)
 assert.equal(await viewer.locator('.ds-result').count(),1)
 source.chat_session.current_message_id=4
 source.chat_messages.push({message_id:3,parent_id:2,role:'USER',content:'Follow up'},
   {message_id:4,parent_id:3,role:'ASSISTANT',content:'New reply'})
 await start()
 await viewer.locator('.turn').nth(3).waitFor({timeout:12000})
 await viewer.evaluate(()=>navigator.locks.request('archive-apply',()=>true))
 await ctx.setOffline(true)
 await viewer.reload()
 await viewer.locator('.turn').nth(1).waitFor({timeout:12000})
 assert.equal(await viewer.locator('.turn').count(),source.chat_messages.length)
 console.log('offline',await viewer.locator('.turn').count(),await viewer.locator('.turn table').count(),await viewer.locator('.ds-evidence').count())
 for(const item of await viewer.locator('details.ds-evidence').all()){
   await item.locator('summary').click()
   assert(await item.evaluate(x=>x.open))
 }
 const status=await viewer.evaluate(async()=>{
   const dir=await archiveSetting('directory')
   const entries=[]
   for await(const f of dir.values())if(f.kind==='directory')for await(const a of f.values())entries.push([a.name.split('-')[0],(await a.getFile()).size])
   return entries
 })
 assert.deepEqual(status.map(x=>x[0]).sort(),compact?['capture']:['capture','delta'])
 const full=await viewer.evaluate(async id=>{
   const dir=await (await archiveSetting('directory')).getDirectoryHandle('deepseek.'+id)
   for await(const f of dir.values())if(f.name.startsWith('capture-'))return JSON.parse(await (await f.getFile()).text())
 },id)
 assert.equal(full.messages.length,compact?4:2)
 console.log(status)
}finally{await ctx.close()}
