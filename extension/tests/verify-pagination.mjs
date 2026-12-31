import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true})
try{
 for(const reject of [false,true]){
 const page=await browser.newPage({offline:true,acceptDownloads:true})
 const errors=[],calls=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url())
   if(url.pathname==='/c/generic')return r.fulfill({contentType:'text/html',body:'<main><div class="thread-scroll-container"><div data-message-id="c">three</div></div></main>'})
   const before=url.searchParams.get('before')
   calls.push(before)
   if(reject&&before==='b'&&calls.length===3)return r.fulfill({status:429,body:'test'})
   const id=before==='c'?'b':before==='b'?'a':'c'
   await new Promise(done=>setTimeout(done,130))
   return r.fulfill({json:{messages:[{id,author:{role:'assistant'},content:{content_type:'text',parts:[id]}}],
     page_info:{has_previous_page:id!=='a',has_next_page:id!=='c',start_cursor:id,end_cursor:id}}})
 })
 await page.goto('https://chatgpt.com/c/generic')
 await page.evaluate(()=>sessionStorage.setItem('local-archive-once','generic|'+Date.now()))
 for(const f of ['file-response','observe-pages','history','files','file-panel','image-model','image-capture','capture']){
   await page.addScriptTag({content:(await readFile(new URL(f+'.js',new URL('../',import.meta.url)),'utf8')).replace("mode:'closed'","mode:'open'")})
 }
 const load=async id=>page.evaluate(async id=>{
   const r=await fetch('/test/generic/messages'+(id?'?before='+id:''),{headers:{'X-Fixture':'private-test-value'}})
   const m=(await r.json()).messages[0]
   if(id)document.querySelector('.thread-scroll-container').insertAdjacentHTML('afterbegin','<div data-message-id="'+m.id+'">'+m.id+'</div>')
 },id)
 await load(null)
 await page.getByText(/等待历史分页/).waitFor({timeout:5000})
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
 await load('c')
 if(reject)await page.getByText(/预读停止/).waitFor({timeout:6000})
 else await page.getByText(/原文 3 页 ✓ · 网页 2 页/).waitFor({timeout:6000})
 const save=async()=>{
   const pending=page.waitForEvent('download')
   await page.locator('#export').click()
   const text=await readFile(await (await pending).path(),'utf8')
   assert.ok(!text.includes('private-test-value'))
   return JSON.parse(text)
 }
 if(!reject)await page.getByText(/原文已齐，等待网页补采/).waitFor({timeout:3000})
 const partial=await save()
 assert.equal(partial.pages.length,reject?2:3)
 assert.deepEqual(partial.missingSnapshots,reject?[]:['a'])
 assert.equal(partial.completion.state,'partial')
 assert.ok(!partial.completion.pagination.siteClosed)
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
 await load('b')
 await page.getByText(/本轮结束/).waitFor({timeout:6000})
 const result=await save(),p=result.completion.pagination
 assert.deepEqual(result.missingSnapshots,[])
 assert.deepEqual(calls,[null,'c','b','b'])
 if(reject)assert.equal(p.readerStatus,'http-429');else assert.ok(p.sourceClosed<p.siteClosed)
 assert.equal(Object.values(p.bins).reduce((a,b)=>a+b.ms,0),result.completion.timing.phaseMs.history)
 assert.ok(p.bins.beforeRequest.hiddenMs>0)
 assert.ok(p.requests.every(r=>r.headersAt>=r.started&&r.parsed>=r.headersAt))
 assert.deepEqual(errors,[])
 console.log('PASS independent source, actual DOM barrier, visibility overlap, no headers',p.bins)
 await page.close()
 }
}finally{await browser.close()}