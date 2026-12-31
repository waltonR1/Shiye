import {chromium} from 'playwright-core'
import path from 'node:path'
const ex=path.resolve('output/capture-extension')
const c=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,offline:true,args:['--disable-extensions-except='+ex,'--load-extension='+ex]})
try{
const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
const page=await c.newPage()
const address=new URL('menu.html',sw.url()).href
const viewer=new URL('viewer/index.html',sw.url()).href
await page.addInitScript(()=>{
 // Model an activeTab URL grant for the popup in headless Chromium.
 const query=chrome.tabs.query.bind(chrome.tabs)
 chrome.tabs.query=async opts=>(await query(opts)).map(t=>({...t,url:'https://chatgpt.com/c/synthetic'}))
})
await page.goto(address)
await page.locator('#capture').waitFor({timeout:3500})
const [opened]=await Promise.all([c.waitForEvent('page',{timeout:4000}),page.locator('#view').click()])
await opened.waitForURL(viewer,{timeout:4000})
await opened.locator('.storage-summary').waitFor()
console.log('PASS popup view')
}finally{await c.close()}
