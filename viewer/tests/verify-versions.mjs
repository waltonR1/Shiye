import {chromium} from 'playwright-core'
import path from 'node:path'
import assert from 'node:assert/strict'
const ext=path.resolve('output/capture-extension')
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,
  args:['--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
  const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
  const page=await ctx.newPage()
  page.setDefaultTimeout(5000)
  const row=(id,role,text)=>({id,author:{role},content:{content_type:'text',parts:[text]},status:'finished_successfully',metadata:{}})
  const q=row('q','user','test')
  q.metadata.has_versions=true
  const a=row('current','assistant','latest')
  const edited=process.argv.includes('--edited')
  const previous=edited?row('original','user','before editing'):q
  const versions=['one','two'].map(id=>[previous,row(id,'assistant','**previous** '+id)])
  await page.goto(new URL('viewer/index.html',sw.url()).href)
  await page.locator('.library-start').waitFor()
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory()
    window.showDirectoryPicker=async()=>root.getDirectoryHandle('demo',{create:true})
  })
  await page.getByRole('button',{name:'选择归档目录',exact:true}).click()
  await page.locator('.storage-summary[title^="已连接"]:enabled').waitFor()
  const tab=await ctx.newPage()
  const prefix=Array.from({length:edited?6:0},(_,i)=>row('shared'+i,i%2?'assistant':'user','turn '+i))
  const html=prefix.map(m=>'<article><div data-message-author-role="'+m.author.role+'" data-message-id="'+m.id+'">'+m.content.parts[0]+'</div></article>').join('')
  let calls=0
  await tab.route('**/*',route=>{
    if(route.request().resourceType()==='document')return route.fulfill({contentType:'text/html; charset=utf-8',body:
      '<section role="dialog" style="width:0"></section><main><div class="thread-scroll-container">'+html+'<article data-accepted-prompt-id="q"><div data-message-author-role="user" data-message-id="q">test</div><button aria-label="查看版本"></button></article>'+
      '<article><div data-message-author-role="assistant" data-message-id="current">latest</div></article></div></main>'+
      '<dialog role="dialog"><h2>版本</h2><span data-chatgpt-selection-message-id="one">previous one</span><button>关闭对话框</button></dialog>'+
      '<script>const d=document.querySelector("dialog");d.remove();document.querySelector("button").onclick=()=>{document.body.append(d);d.showModal();fetch("/test/example/versions")};d.querySelector("button").onclick=()=>d.remove();fetch("/test/example/messages")</script>'})
    if(route.request().url().endsWith('/versions')){
      calls++
      return route.fulfill({json:versions})
    }
    return route.fulfill({json:{title:'Example',messages:[...prefix,q,a],page_info:{start_cursor:prefix[0]?.id||'q',end_cursor:'current',has_previous_page:false,has_next_page:false}}})
  })
  await tab.goto('https://chatgpt.com/c/example')
  await tab.evaluate(()=>sessionStorage.setItem('local-archive-once','example|'+Date.now()))
  await tab.reload()
  await tab.waitForFunction(()=>document.getElementById('local-archive-capture-panel')?.dataset.finished==='true',null,{timeout:20000})
  assert.equal(calls,1)
  assert.equal(await tab.locator('dialog[role=dialog]').count(),0)
  assert.equal(await tab.locator('section[role=dialog]').count(),1)
  await page.getByRole('button',{name:'Example',exact:true}).click()
  if(edited){
    await page.locator('#message-q .fork-switch button').first().click()
    await page.locator('#message-original').waitFor()
    await page.locator('#message-one .fork-switch button').last().click()
  }else await page.locator('#message-current .fork-switch button').first().click()
  await page.locator('#message-two strong').waitFor()
  await page.reload()
  await page.locator('#message-two').waitFor()
  assert.equal(await page.locator('.turn').count(),prefix.length+2)
  await page.locator('.find-btn').click()
  await page.locator('.search-body input').first().fill('previous one')
  await page.locator('.hit').first().click()
  await page.locator('#message-one strong').waitFor()
  await page.getByRole('button',{name:'管理会话 Example'}).click()
  const [d]=await Promise.all([page.waitForEvent('download'),page.getByText('导出全部路径 · ZIP').click()])
  const zip=(await import('node:fs')).readFileSync(await d.path()).toString()
  assert.equal(zip.split('PK\x03\x04').length-1,3)
  console.log('PASS version capture, offline switch, reload, hidden search, 3 Markdown paths')
}finally{await ctx.close()}
