import {chromium} from 'playwright-core';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const [capture,pkg,target]=process.argv.slice(2);
const {files}=JSON.parse(await readFile(pkg,'utf8'));
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
try{
 const page=await browser.newPage({acceptDownloads:true,offline:true,serviceWorkers:'block'});
 const errors=[],audit=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='http://127.0.0.1:4175'){errors.push(u.origin);return route.abort()}
   if(u.pathname==='/conversation.json')return route.fulfill({status:404});
   return route.fulfill({path:fileURLToPath(new URL('../../output/capture-extension/viewer'+(u.pathname==='/'?'/index.html':u.pathname),import.meta.url))});
 });
 await page.goto('http://127.0.0.1:4175');
 await page.locator('.open-file input').setInputFiles(pkg===capture?[capture]:[pkg,capture]);
 const enabled=page.locator('.file-list button:enabled');
 await enabled.first().waitFor({timeout:90000});
 assert.equal(await page.locator('.sidebar-error').count(),0);
 await page.waitForFunction(async()=>!!document.querySelector('.file-list button:enabled'));
 await page.reload();
 await enabled.first().waitFor({timeout:60000});
 assert.equal(await enabled.count(),files.filter(f=>f.status==='saved').length);
 await mkdir(target,{recursive:true});
 for(const f of files){
   const turn=page.locator('[id="message-'+f.messageId+'"]');
   const button=turn.locator('.file-list button').filter({has:page.getByText(f.name,{exact:true})});
   if(f.status!=='saved'){assert(await button.isDisabled());continue}
   const inline=turn.locator('a[role=button]').and(turn.getByText(f.name,{exact:true}));
   const n=await inline.count();
   const hash=async control=>{
     const event=page.waitForEvent('download',{timeout:15000});await control.click();
     const download=await event;
     assert.equal(download.suggestedFilename(),f.name);
     const bytes=await readFile(await download.path());
     const digest=createHash('sha256').update(bytes).digest('hex');
     assert.equal(bytes.length,f.size);assert.equal(digest,f.sha256);
     return bytes;
   };
   const bytes=await hash(button);
   for(const link of await inline.all())assert.deepEqual(await hash(link),bytes);
   const folder=join(target,f.messageId.replace(/[^\w-]/g,'_'));
   await mkdir(folder,{recursive:true});
   await writeFile(join(folder,f.name),bytes);
   audit.push({name:f.name,messageId:f.messageId,fileId:f.fileId,size:f.size,sha256:f.sha256,inline:n});
 }
 console.log('download verified',audit.map(f=>[f.name,f.size,f.inline]));
 assert.deepEqual(errors,[]);
 await writeFile(join(target,'audit.json'),JSON.stringify(audit,null,2));
}finally{await browser.close()}
