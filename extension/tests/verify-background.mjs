import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
try{
 const page=await browser.newPage({offline:true,acceptDownloads:true});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));


 const id='generic'
 await page.route('**/*',async route=>route.fulfill({contentType:'text/html',body:'<main><div class="thread-scroll-container" style="height:500px;overflow:auto;overflow-anchor:none"><div data-message-id="e" style="height:700px">newest</div></div></main>'}))
 await page.goto('https://chatgpt.com/c/'+id);
 await page.evaluate(()=>sessionStorage.setItem('local-archive-once','generic|'+Date.now()));
 await page.evaluate(()=>{
   Object.defineProperty(document,'hidden',{get:()=>true})
   document.hasFocus=()=>false
   window.steps=0
   window.chrome={runtime:{id:'test',sendMessage:async m=>{
     if(m.type==='archive-step'){window.steps++;await new Promise(r=>setTimeout(r,180));return {ok:true}}
     if(m.type==='archive-stage')return {ok:true}
     if(m.type==='archive-finish')return {ok:true,count:4}
     return {}
   }}}
 })
 for(const f of ['file-response.js','observe-pages.js','history.js','files.js','file-panel.js','image-model.js','image-capture.js','platforms.js','capture.js']){
   await page.addScriptTag({content:(await readFile(new URL(f,new URL('../',import.meta.url)),'utf8')).replace("mode:'closed'","mode:'open'")});
 }

 await page.evaluate(()=>{
 const send=(keys,before)=>window.dispatchEvent(new CustomEvent('archive-page',{detail:JSON.stringify({id:'generic',before,messages:keys.map(id=>({id,status:id==='unmounted'?'finished_successfully':undefined,author:{role:id==='unmounted'?'user':'assistant'},content:{content_type:'text',parts:[id]}})),page_info:{has_previous_page:!before,has_next_page:!!before,start_cursor:keys[0],end_cursor:keys.at(-1)}})}))
 const box=document.querySelector('.thread-scroll-container')
 send(['e'],null)
 setTimeout(()=>{
 box.insertAdjacentHTML('afterbegin','<div data-message-id="a" style="height:800px">first</div><div data-message-id="b" style="height:1000px"></div>')
 box.onscroll=()=>{if(box.scrollTop>500)document.querySelector('[data-message-id=b]').textContent='mounted'}
 send(['a','unmounted','b'],'e')
 },1100)
 })
 await page.getByText('已保存并同步',{exact:false}).waitFor({timeout:22000});
 const host=page.locator('#local-archive-capture-panel')
 await page.locator('#fold').click();assert.equal(await page.locator('#body').isVisible(),false);await page.locator('#fold').click()
 await page.locator('summary').nth(1).click()
 assert.ok(await host.isVisible())
 assert.ok(await page.evaluate(()=>window.steps)>0)
 const pending=page.waitForEvent('download');
 await page.locator('#export').click();
 const raw=JSON.parse(await readFile(await (await pending).path(),'utf8'));


 assert.equal(raw.platform,'chatgpt')
 assert.equal(raw.archiveVersion,1)
 assert.deepEqual(raw.completion.repair.edges,['b'])
 assert.deepEqual(raw.missingSnapshots,[])
 assert.deepEqual(raw.networkOnly,['unmounted'])
 assert.equal(raw.snapshots.unmounted,undefined)
 assert.deepEqual(raw.completion.repair.targets,[])
 assert.ok(raw.completion.timing.hiddenMs>0)
 assert.deepEqual(errors,[])
 assert.equal(raw.completion.timing.elapsedMs,Object.values(raw.completion.timing.phaseMs).reduce((a,b)=>a+b,0))
 console.log("PASS simulated hidden page, pagination, clock and panel")
}finally{await browser.close()}
