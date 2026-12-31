import fs from 'node:fs/promises';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';
import vue from '@vitejs/plugin-vue';
const base=new URL('../',import.meta.url);
const out=new URL('output/capture-extension/',base);
await fs.mkdir(out,{recursive:true});
const manifest=JSON.parse(await fs.readFile(new URL('extension/manifest.json',base),'utf8'));
await build({configFile:false,root:fileURLToPath(new URL('viewer/',base)),base:'./',plugins:[vue()],publicDir:false,
  build:{license:{fileName:'THIRD-PARTY.txt'},outDir:fileURLToPath(new URL('viewer/',out)),emptyOutDir:true}});
for(const name of new Set(['manifest.json','menu.html','menu.js','outbox.js','local.js',manifest.background.service_worker,...manifest.content_scripts.flatMap(s=>s.js)])){
  const text=await fs.readFile(new URL('extension/'+name,base),'utf8');
  await fs.writeFile(new URL(name,out),text.replaceAll('\r\n','\n'));
}
await fs.mkdir(new URL('icons/',out),{recursive:true});
for(const icon of Object.values(manifest.icons))await fs.copyFile(new URL('extension/'+icon,base),new URL(icon,out));
await fs.rm(new URL('viewer-bridge.js',out),{force:true});
console.log('Chrome extension:',out.pathname);
