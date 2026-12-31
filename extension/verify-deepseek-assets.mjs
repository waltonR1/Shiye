import {chromium} from 'playwright-core'
import path from 'node:path'
import assert from 'node:assert/strict'
const ext=path.resolve('output/capture-extension')
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--disable-background-networking']})
try{
 const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:12000})
 const viewer=await ctx.newPage()
 await viewer.goto(new URL('viewer/index.html',worker.url()).href)
 await viewer.evaluate(async()=>{
   const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('test',{create:true})
   await archiveSetting('directory',dir)
 })
 await viewer.reload()
 const id='example'
 let source={chat_session:{id,title:'Sample',current_message_id:2},chat_messages:[
   {message_id:1,parent_id:null,role:'USER',status:'FINISHED',fragments:[{type:'REQUEST',content:'user message'}]},
   {message_id:2,parent_id:1,role:'ASSISTANT',status:'FINISHED',fragments:[
    {type:'THINK',content:'text of thinking'},
    {type:'SEARCH',results:[{title:'example',url:'https://example.com',cite_index:1,snippet:'reference'}]},
    {type:'RESPONSE',content:'## Reply\n\nAnswer [citation:1]\n\n| foo | bar |\n| --- | --- |\n| A | B |'}
   ]}]}
 source.chat_messages[0].fragments.push({type:'FILE',files:[
  {id:'file-00000000-0000-4000-8000-000000000001',file_name:'file.txt',file_size:4,signed_path:'/file?file_id=00000000-0000-4000-8000-000000000001&state=sample'},
  {id:'f2',file_name:'file.txt',file_size:4,signed_path:'/file?file_id=f2&state=sample'},
  {id:'f3',file_name:'image.png',is_image:true,file_size:200,signed_path:'/file?file_id=f3&state=sample'},
  {id:'f4',file_name:'old.txt',file_size:20},
  {id:'f5',file_name:'unrelated.txt',signed_path:'/file?file_id=f2&state=sample'}
 ]})
 source.chat_messages.push({message_id:3,role:'ASSISTANT',parent_id:1,content:'alternate'})
 await worker.evaluate(()=>{
  self.fetch=async(url,options)=>{
    const u=new URL(url)
    if(options.credentials!=='omit'||options.redirect!=='error'||u.origin!=='https://files.deepseeksvc.com')throw Error()
    if(u.searchParams.get('file_id')==='f3'){
     if(u.searchParams.get('ty')==='r')return new Response(null,{status:400})
     return new Response(Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0)))
    }
    return new Response(u.searchParams.get('file_id').endsWith('1')?'AAAA':'BBBB')
  }
 })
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

 await ctx.setOffline(true)
 await viewer.reload()
 await viewer.locator('.branch-picker').waitFor({timeout:5000})
 assert.equal(await viewer.locator('.archive-file:enabled').count(),3)
 assert.equal(await viewer.locator('.archive-file:disabled').count(),2)
 await viewer.locator('.archive-upload img').evaluate(x=>x.decode())
 const raw=await viewer.evaluate(async()=>{
   const dir=await archiveSetting('directory')
   for await(const f of dir.values())if(f.kind==='directory')for await(const a of f.values())return (await a.getFile()).text()
 })
 assert(!raw.includes('state=sample')&&!raw.includes('signed_path'))
 const files=JSON.parse(raw).messages[0].fragments[1].files
 assert(files[2].asset.preview)
 assert.notEqual(files[0].asset.sha256,files[1].asset.sha256)
 for(const i of [1,0]){
   await viewer.locator('.branch-picker').click({timeout:3000})
   await viewer.locator('.pick-menu [role=option]').nth(i).click({timeout:3000})
   await viewer.waitForFunction(i=>document.querySelector('article.assistant-message > .prose')?.innerText.includes(i?'alternate':'Reply'),i,{timeout:3500})
 }
 console.log('PASS assets, preview, same-name versions, offline branch switch')
}finally{await ctx.close()}
