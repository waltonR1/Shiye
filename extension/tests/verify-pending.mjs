// Isolated, network-disabled copy of the extension. Simulate an ungranted
// directory first, then supply a sandbox folder and verify automatic recovery.
import {chromium} from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const ext=path.resolve('output/capture-extension');
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,chromiumSandbox:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]});
try{
 const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:60000});
 const page=await ctx.newPage();
 await page.goto(new URL('viewer/index.html',worker.url()).href);
 await page.locator('.directory button').first().waitFor({timeout:60000});
 await worker.evaluate(async()=>{
   await archiveSetting('legacy',{time:1,entries:[['archive.active','fixture']]});
   await archiveSetting('migration',{time:1,message:'旧版状态 0 项 · 已核对 · 已记住会话'});
 });
 await page.reload();
 await page.locator('.directory button').first().waitFor();
 assert.equal(await page.getByText(/旧版状态/).count(),0);
 const text=fs.readFileSync(process.argv[2],'utf8');
 const raw=JSON.parse(text),count=raw.network.visibleIds.length;
 const other=await ctx.newPage();
 const current=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
 const before=await current();
 const {digest,id,result,stored}=await worker.evaluate(async text=>{
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
   const id=JSON.parse(text).conversationId;
   await archiveQueue('readwrite',s=>s.put({id,digest,parts:[text]}));
   return {digest,id,result:await deliver(digest),stored:await archiveQueue('readonly',s=>s.count())};
 },text);
 assert.equal(await current(),before,'Permission errors must not switch tabs');
 await other.close();
 assert.equal(stored,1);
 assert.equal(result.reason,'permission');
 assert.equal(await page.locator('.turn').count(),0);
 await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();window.showDirectoryPicker=async()=>root.getDirectoryHandle('test',{create:true})});
 await page.locator('.directory button').first().click();
 await page.locator('.turn').nth(Math.min(count,12)-1).waitFor({state:'attached',timeout:10000});
 const notice=page.locator('.storage-notice [role=status]');
 await notice.filter({hasText:'已更新「'}).waitFor({timeout:60000});
 await notice.waitFor({state:'detached',timeout:7000});
 assert.equal(await page.locator('.sidebar [role=status]').count(),0);
 const after=await worker.evaluate(async({digest,id})=>{
   const receipt=await archiveSetting('receipt/'+digest);
   return [receipt.ok,receipt.count,(await checkpoint(id)).point.records.length,await archiveQueue('readonly',s=>s.count())];
 },{digest,id});
 assert.deepEqual(after,[true,count,raw.network.orderedIds.length,0]);
 console.log('PASS no permission -> retained package -> directory available -> verified file, commit, receipt, empty queue');
}finally{await ctx.close()}
