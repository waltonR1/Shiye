import {chromium} from 'playwright-core';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {parseDocument,DomUtils} from 'htmlparser2';
const file=process.argv[2];
if(!file)throw Error('请指定全量采集包文件路径');
const raw=JSON.parse(fs.readFileSync(file,'utf8'));
const embedded=process.argv.includes('--embedded');
const ext=resolve('output/capture-extension');
const browser=embedded?await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,offline:true,chromiumSandbox:true,viewport:{width:1280,height:860},
  args:['--disable-extensions-except='+ext,'--load-extension='+ext]
}):await chromium.launch({channel:'chrome',chromiumSandbox:true});
const isolated=embedded||process.argv.includes('--clean');
const origin='http://127.0.0.1:4175';
const errors=[];
try{
const page=embedded?await browser.newPage():await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width:1280,height:860}});
page.on('pageerror',e=>{errors.push(e.message);console.warn(e.message.slice(0,180))});
if(embedded){
 const sw=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker',{timeout:10000});
 page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push('unexpected network request')});
 await page.goto(new URL('viewer/index.html',sw.url()).href);
 await page.locator('.directory button').first().waitFor({timeout:10000});
}else{
await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin!==origin){errors.push(u.origin);return r.abort()}
  if(isolated&&u.pathname==='/conversation.json')return r.fulfill({status:404});
  return r.fulfill({path:fileURLToPath(new URL('../../output/capture-extension/viewer'+(u.pathname==='/'?'/index.html':u.pathname),import.meta.url))});
});
await page.goto(origin);
}
if(!isolated)await page.locator('.turn').first().waitFor({timeout:30000});
const testingImport=isolated||process.argv.includes('--real');
if(testingImport){
  await page.locator('.open-file input').setInputFiles(file);
  await page.waitForFunction(id=>document.querySelector('.turn')?.id==='message-'+id||document.querySelector('.sidebar-error'),raw.network.visibleIds[0],{timeout:60000});
  if(await page.locator('.sidebar-error').count())throw Error(await page.locator('.sidebar-error').innerText());
}
for(const width of process.argv.includes('--review')?[1280,390]:[1280]){
 await page.setViewportSize({width,height:850})
 const byId=new Map(),verified=new Set()
 let peak=0
 const ids=raw.network.visibleIds
 for(let pass=0;pass<ids.length;pass++){
  const part=await page.evaluate(async()=>{
   await Promise.all([...document.images].map(i=>i.decode()))
   return [...document.querySelectorAll('.turn')].map(el=>({
    id:el.id.slice(8),empty:!el.innerText.trim()&&!el.querySelector('img'),overflow:el.scrollWidth-el.clientWidth,
    icons:[...el.querySelectorAll('.ds-source')].map(i=>i.textContent.trim()),
    unavailable:el.querySelectorAll('.ds-original-unavailable').length,
    files:el.querySelectorAll('.file-list button:enabled').length,
    choices:[...el.querySelectorAll('.ds-pressable[aria-pressed],.ds-button[aria-pressed]')].map(n=>n.textContent),
    radioGroups:el.querySelectorAll('.ds-radio-group').length,
    decisionGroups:el.querySelectorAll('.ds-radio-group[data-decision=true]').length,
    segments:el.querySelectorAll('[role=tablist]').length,
    states:[...el.querySelectorAll('[role=radio],[role=tab],[role=checkbox]')].map(n=>[n.role==='tab'?'radio':n.role,n.getAttribute(n.role==='tab'?'aria-selected':'aria-checked')]),
    images:[...el.querySelectorAll('img:not(.ds-source img)')].map(i=>[i.width,i.height,i.alt])
   }))
  })
  peak=Math.max(peak,part.length)
  if(width===1280&&process.argv.includes('--files')){
   for(const f of raw.files.filter(f=>f.status==='saved'&&part.some(r=>r.id===f.messageId)&&!verified.has(f))){
    const turn=page.locator('.turn').filter({has:page.locator('.file-list')})
    const buttons=turn.locator('button.archive-file:enabled')
    const index=await buttons.evaluateAll((nodes,{id,key})=>nodes.findIndex(n=>
     n.closest('.turn').id==='message-'+id&&n.title.split('\n')[1]===key),{id:f.messageId,key:f.fileId})
    assert.ok(index>=0)
    if(verified.size)await new Promise(resolve=>setTimeout(resolve,1100))
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:10000}),buttons.nth(index).click({timeout:5000})])
    const bytes=fs.readFileSync(await download.path())
    assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256)
    assert.equal(bytes.toString('base64'),f.bytes)
    verified.add(f)
   }
  }
  for(const r of part)byId.set(r.id,r)
  const edge=width===1280?part.at(-1):part[0]
  if(edge.id===(width===1280?ids.at(-1):ids[0]))break
  await page.evaluate(bottom=>window.scrollTo(0,bottom?document.documentElement.scrollHeight:0),width===1280)
  await page.waitForFunction(([id,bottom])=>{
   const turns=document.querySelectorAll('.turn')
   return turns[bottom?turns.length-1:0]?.id!=='message-'+id
  },[edge.id,width===1280],{timeout:10000})
 }
 if(width===1280&&process.argv.includes('--files')){
  assert.equal(verified.size,raw.files.filter(f=>f.status==='saved').length)
  console.log('Offline download bytes and hashes verified:',verified.size)
 }
 assert.equal(byId.size,ids.length)
 const rows=ids.map((id,index)=>({...byId.get(id),index}))
 assert(rows.every(r=>!r.empty&&r.overflow<=2))
 assert.equal(rows.reduce((n,r)=>n+r.files,0),raw.files.filter(f=>f.status==='saved').length)
 assert.equal(rows.reduce((n,r)=>n+r.unavailable,0),raw.unavailable)
 const labels=ids.flatMap(id=>DomUtils.findAll(n=>n.attribs['data-d-component']==='favicon',parseDocument(raw.snapshots[id]?.dom||"").children).map(n=>{
  while(n&&n.attribs?.['data-d-component']!=='badge')n=n.parent
  return n?DomUtils.textContent(n).trim():''
 }))
 assert.deepEqual(rows.flatMap(r=>r.icons),labels)
 console.log('viewport',width,'peak',peak)
const diffs=[];
const norm=s=>s.replace(/[\s\u200b\u200e\u200f]/g,'')
let matches=0,missing=[]
for(const row of rows){
 const dom=parseDocument(raw.snapshots[row.id]?.dom||'')
 const labels=DomUtils.findAll(n=>['pressable','button'].includes(n.attribs['data-d-component']),dom.children).map(n=>norm(DomUtils.textContent(n)))
 for(const text of row.choices){
  const ix=labels.indexOf(norm(text))
  if(ix===-1||!norm(text))missing.push(row.index+1)
  else {matches++;labels.splice(ix,1)}
 }
}
console.log('choice messages',rows.filter(r=>r.choices.length).length,'matched options',matches,'unmatched rows',missing.slice(0,20),
 'radio groups',rows.reduce((n,r)=>n+r.radioGroups,0),'decision subset',rows.reduce((n,r)=>n+r.decisionGroups,0),'segments',rows.reduce((n,r)=>n+r.segments,0))
for(const r of rows){
 const orig=(raw.snapshots[r.id]?.controls||[]).filter(n=>['radio','checkbox'].includes(n.role)).map(n=>[n.role,n.checked]);
 const captured=raw.images[r.id]?.filter(img=>img.data)||[];
 const expected=DomUtils.findAll(n=>n.name==='img'&&captured.some(img=>img.alt===n.attribs.alt),
   parseDocument(raw.snapshots[r.id]?.dom||'').children).map(n=>n.attribs.alt);
 if(r.empty||JSON.stringify(r.images.map(img=>img[2]))!==JSON.stringify(expected)||r.images.some(([w,h])=>!w||!h)||JSON.stringify(orig)!==JSON.stringify(r.states))diffs.push([r.index,orig.length,r.states.length,r.images.map(i=>i.slice(0,2)),orig.findIndex((s,i)=>s[1]!==r.states[i]?.[1])]);
}
console.log('rows',rows.length,'images',rows.flatMap(r=>r.images).length,'controls',rows.flatMap(r=>r.states).length,'overflow',rows.filter(r=>r.overflow>2).map(r=>r.index),'diffs',diffs);

 assert.deepEqual(diffs,[])
 assert(peak<=40)
}
assert.deepEqual(errors,[])
}finally{await browser.close()}
