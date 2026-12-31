import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
try{
 const p=await browser.newPage({offline:true});
 await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main style="height:600px"><div data-response-body="abc" style="padding-top:145px"><span data-d-component="badge"><span data-d-component="favicon"><img width="12" height="12"></span>example.com</span><span aria-label="Image unavailable"></span></div></main>'}));
 await p.goto('https://chatgpt.com/c/test');
 const scripts=await Promise.all(['background.js','image-model.js','image-capture.js'].map(n=>readFile(new URL(n,new URL('../',import.meta.url)),'utf8')));
 await p.evaluate(()=>{
   const svg='<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="8" height="12" fill="red"/></svg>';
   const img=document.querySelector('img');img.src='data:image/svg+xml,'+encodeURIComponent(svg);
   Object.defineProperty(img,'currentSrc',{value:'https://www.google.com/s2/favicons?domain=https://example.com&sz=32'});
   const tab={active:true,url:location.href,windowId:1,id:1};
   window.setIconActive=active=>tab.active=active;window.chrome={action:{onClicked:{addListener(){}}},runtime:{onMessage:{addListener(f){window.fn=f}},sendMessage(msg){
      return new Promise(resolve=>window.fn(msg,{tab,origin:location.origin,frameId:0},resolve));
   }},tabs:{query:async()=>tab.active?[tab]:[],captureVisibleTab:async()=>window.testScreenshot}};
 });
 for(const content of scripts)await p.addScriptTag({content});
 const png=await p.screenshot();
 const result=await p.evaluate(async data=>{
   window.testScreenshot=data;
   const image=document.querySelector('img');await image.decode();
   const meta={id:'abc',content:{parts:['<AsyncImage query="extra"/>']},metadata:{genui_components:[{type:'cite',entities:[{ref:'source'}],safe_urls:[{url:'https://example.com/test'}]},{type:'async_image',safe_urls:[{url:'https://images.openai.com/static-rsc-4/example?purpose=inline'}]}]}};
   const api=imageCapture({pages:[{messages:[meta]}],visible:new Set(['abc'])},()=>true);api.sync();
   const thread=document.querySelector('main');
   window.setIconActive(false);
   api.icons(thread,'up');
   while(api.busy)await new Promise(r=>requestAnimationFrame(r));
   if(api.siteIcons.abc[0].attempts!==0||!api.iconStatus)throw Error('inactive tab consumed retry');
   window.setIconActive(true);
   await new Promise(r=>setTimeout(r,600));
   const active=api.icons(thread,'up');
   while(api.busy)await new Promise(r=>requestAnimationFrame(r));
   const cropped=api.siteIcons.abc[0];
   const i=new Image();i.src=cropped.data;await i.decode();
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
   ctx.drawImage(i,0,0);const pixel=[...ctx.getImageData(4,4,1,1).data];
   chrome.runtime.sendMessage=async msg=>({data:msg.url.endsWith('?purpose=inline')?cropped.data:''});
   api.branches(new Map());await api.flush();
   return [active,i.width,i.height,pixel,api.positions(thread),api.branchImages.abc[0].query,!!api.branchImages.abc[0].data];
 },'data:image/png;base64,'+png.toString('base64'));
 assert.deepEqual(result,[true,12,12,[255,0,0,255],[{unavailable:true}],'extra',true]);
 console.log('PASS simulated activeTab PNG crop, unavailable position and branch fetch');
}finally{await browser.close()}
