import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {supplement,verifiedBytes} from '../src/archive/attachments.mjs';
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
try{
 const page=await browser.newPage({offline:true,serviceWorkers:'block'});
 await page.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='http://127.0.0.1:4175')return route.abort();
   if(u.pathname==='/conversation.json')return route.fulfill({status:404});
   return route.fulfill({path:fileURLToPath(new URL('../../output/capture-extension/viewer'+(u.pathname==='/'?'/index.html':u.pathname),import.meta.url))});
 });
 await page.goto('http://127.0.0.1:4175');
 await page.addScriptTag({path:'extension/file-response.js'});
 const states=await page.evaluate(async()=>{
   const handle=observeFileResponse(fetch,()=>true),out=[];
   window.addEventListener('archive-file-result',e=>out.push(JSON.parse(e.detail).status));
   for(const status of [404,410,403,500]){
     window.dispatchEvent(new CustomEvent('archive-file-start',{detail:JSON.stringify({key:'sample',id:'demo'})}));
     await handle({url:location.origin+'/file/demo',ok:false,status});
   }
   return out;
 });
 assert.deepEqual(states,['expired','expired','denied','failed']);
 const id='fixture',messageId='example';
 const refs=states.map((status,i)=>({messageId,name:'item'+i+'.md',fileId:'f'+i,status}));
 const m={id:messageId,author:{role:'assistant'},channel:'final',content:{content_type:'text',parts:['File tests']},metadata:{content_references:refs.map(f=>({name:f.name,id:f.fileId,type:'file'}))}};
 const pack={version:3,conversationId:id,pages:[{id,messages:[m],page_info:{has_previous_page:false,has_next_page:false,start_cursor:m.id,end_cursor:m.id}}],files:refs};
 await page.locator('.open-file input').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
 await page.locator('.file-list').waitFor({timeout:10000});
 assert.deepEqual(await page.locator('.file-list button:disabled small').allTextContents(),['链接失效或文件已移除','链接失效或文件已移除','访问受限','读取失败']);
 assert.throws(()=>supplement({id,messages:[]},{kind:'archive-files-v1',conversationId:'other',files:refs}));
 await assert.rejects(verifiedBytes({size:1,bytes:'YQ==',sha256:'0'.repeat(64)}));
 console.log('PASS 404/410/403/500, disabled controls, wrong conversation and checksum');
}finally{await browser.close()}