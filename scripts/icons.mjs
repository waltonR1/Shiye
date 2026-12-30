import {chromium} from 'playwright-core'
import {readFile,writeFile} from 'node:fs/promises'
const dir=new URL('../extension/icons/',import.meta.url)
const svg=await readFile(new URL('shiye.svg',dir),'utf8')
const browser=await chromium.launch({channel:'chromium',headless:true,chromiumSandbox:true})
try{
 const page=await browser.newPage({offline:true})
 for(const size of [16,24,32,48,64,128,256]){
  const png=await page.evaluate(async ({size,svg})=>{
   const image=new Image()
   image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
   await image.decode()
   const canvas=document.createElement('canvas')
   canvas.width=canvas.height=size
   const ctx=canvas.getContext('2d')
   ctx.imageSmoothingQuality='high'
   ctx.drawImage(image,0,0,size,size)
   return canvas.toDataURL().split(',')[1]
  },{size,svg:svg.replaceAll('="128"','="'+size*4+'"')})
  await writeFile(new URL(size+'.png',dir),Buffer.from(png,'base64'))
 }
}finally{await browser.close()}