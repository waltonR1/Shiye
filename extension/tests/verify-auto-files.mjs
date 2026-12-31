import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
try{
 const page=await browser.newPage({offline:true,acceptDownloads:true});
 const errors=[],seen=[];
 page.on('pageerror',e=>errors.push(e.message));
 const id='generic',names=['a','b','c','d'];
 const messages=names.map(mid=>({id:mid,author:{role:'assistant'},content:{content_type:'text',parts:['document']},
   metadata:{content_references:[{type:'file',id:'file-'+mid,name:'same.md'}]}}));
 messages[0].metadata.content_references.push({type:'file',id:'later',name:'later.md'});
 const extra=['one','two','three','four'];
 for(const id of extra)messages[0].metadata.content_references.push({type:'file',id,name:id+'.md'});
 const bodies=[];
 const uploads=[['u','photo.webp','image/webp','RIFF-test-WEBP'],['v','saved.html','text/html','<!DOCTYPE html>accessToken="'+ 'x'.repeat(40)+'"']];
 for(const [mid,name,mime_type,data] of uploads){
   names.push(mid);
   messages.push({id:mid,author:{role:'user'},content:{content_type:'text',parts:[name]},
     metadata:{attachments:[{id:'file-'+mid,name,mime_type,size:data.length}]}});
 }
 const body=names.map(mid=>'<div data-chatgpt-search-message-ids="'+mid+'"><div data-response-body="'+mid+'">document</div></div>').join('');
 await page.route('**/*',async r=>{
   const path=new URL(r.request().url()).pathname;
   if(path==='/c/'+id)return r.fulfill({contentType:'text/html',body:'<main><div class="thread-scroll-container">'+body+'</div></main>'});
   if(path==='/test/'+id)return r.fulfill({json:{messages,page_info:{start_cursor:'a',end_cursor:'v',has_previous_page:false,has_next_page:false}}});
   const file=path.split('/').pop();
   if(path.startsWith('/preview/'))return r.fulfill({status:404});
   if(path.startsWith('/body/')){
     bodies.push(file);
     await new Promise(resolve=>setTimeout(resolve,file==='one'?680:60));
     return r.fulfill({contentType:'text/plain',body:file});
   }
   seen.push(file);
   if(extra.includes(file))return r.fulfill({json:{download_url:'https://chatgpt.com/body/'+file}});
   const upload=uploads.find(([mid])=>file==='file-'+mid);
   if(upload)return r.fulfill({headers:{'content-disposition':'attachment','content-type':upload[2]},body:upload[3]});
   return r.fulfill({status:file==='file-c'?410:file==='file-d'?403:200,headers:{'content-disposition':'attachment; filename="same.md"'},body:file});
 });
 await page.goto('https://chatgpt.com/c/'+id);
 await page.evaluate(()=>sessionStorage.setItem('local-archive-once','generic|'+Date.now()));
 for(const f of ['file-response.js','observe-pages.js','history.js','files.js','file-panel.js','image-model.js','image-capture.js','platforms.js','capture.js']){
   await page.addScriptTag({content:(await readFile(new URL(f,new URL('../',import.meta.url)),'utf8')).replace("mode:'closed'","mode:'open'")});
 }
 await page.evaluate(async()=>{
   await fetch('/test/generic');
   setTimeout(()=>{
     for(const root of document.querySelectorAll('[data-response-body]')){
       const id=root.getAttribute('data-response-body');
       if(id==='u'||id==='v'){
         const name=id==='u'?'photo.webp':'saved.html';
         const card=document.createElement('button');
         card.className='peer/resource-card';card.setAttribute('aria-label',name);card.textContent=name;
         root.append(card);
         card.onclick=()=>{
           const p=document.createElement('div');
           p.setAttribute('role','tabpanel');p.setAttribute('aria-label',name);
           p.dataset.tabId='chatgpt-file:generic:user:'+id+':0:'+name;
           p.innerHTML='<button aria-label="下载"></button><button aria-label="关闭查看器"></button>';
           fetch('/preview/file-'+id);
           p.firstChild.onclick=async()=>{await fetch('/preview/file-'+id);await fetch('/files/file-'+id)};
           p.lastChild.onclick=()=>p.remove();document.body.append(p);
         };
         continue;
       }
       if(id==='a')for(const name of ['one','two','three','four']){
         const row=document.createElement('div');
         row.innerHTML=name+'.md<span><button aria-label="Download file"></button></span>';
         row.querySelector('button').onclick=async()=>{
           const res=await fetch('/files/'+name);
           const {download_url}=await res.json();
           if(name!=='three')await fetch(download_url);
         };
         root.append(row);
       }
       for(let i=0;i<2;i++){
         const row=document.createElement('div');
         row.innerHTML='same.md<span><button aria-label="Download file"></button></span>';
         row.querySelector('button').onclick=()=>{
           if(id!=='b')return fetch('/files/file-'+id);
           const link=document.createElement('a');
           link.download='same.md';
           link.href=URL.createObjectURL(new Blob(['file-b']));
           setTimeout(()=>link.click(),20);
         };
         root.append(row);
         if(id==='a'&&i===0)setTimeout(()=>{
           const child=row.cloneNode(true);child.firstChild.nodeValue='later.md';
           child.querySelector('button').onclick=()=>fetch('/files/later');root.append(child);
         },1050);
       }
     }
   },700);
 });
 await page.getByText('本轮结束',{exact:false}).waitFor({timeout:22000});
 const pending=page.waitForEvent('download');
 await page.locator('#export').click();
 const raw=JSON.parse(await readFile(await (await pending).path(),'utf8'));
 assert.deepEqual([...seen].sort(),['file-a','file-c','file-d','file-u','file-v','later',...extra].sort());
 assert.equal(raw.files.find(f=>f.fileId==='file-b').via,'blob');
 assert.deepEqual(bodies.sort(),[...extra].sort());
 const jobs=raw.files.filter(f=>extra.includes(f.fileId));
 assert.ok(jobs[1].readEnd<jobs[0].readEnd&&jobs[1].readStart<jobs[0].readEnd);
 for(const f of jobs)assert.equal(Buffer.from(f.bytes,'base64').toString(),f.fileId);
 assert.deepEqual(raw.files.map(f=>f.status),['saved','saved',...extra.map(()=> 'saved'),'saved','expired','denied','saved','protected']);
 assert.equal(raw.files.at(-1).bytes,undefined);
 assert.equal(Buffer.from(raw.files.at(-2).bytes,'base64').toString(),uploads[0][3]);
 assert.equal(await page.locator('[role=tabpanel]').count(),0);
 for(const f of raw.files.slice(0,7))assert.equal(Buffer.from(f.bytes,'base64').toString(),f.fileId);
 assert.equal(raw.completion.state,'partial');assert.deepEqual(errors,[]);
 console.log('PASS automatic scan, delayed duplicate cards, different same-name versions, 410 and 403');
}finally{await browser.close()}

