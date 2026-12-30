// Compare one run with actual Chrome downloads; never match by filename alone.
import {readFile,stat,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,basename} from 'node:path';
import assert from 'node:assert/strict';
import archiveFiles from '../extension/files.js';
const [main,pkg,directory,since,out,offline]=process.argv.slice(2);
if(!out||!Number.isFinite(Date.parse(since)))throw Error('main.json attachments.json Downloads start-time report.json [offline-dir]');
const load=async path=>JSON.parse(await readFile(path,'utf8'));
const x=await load(main),p=await load(pkg);
assert.equal(x.conversationId,p.conversationId);
const ids=x.network.visibleIds;
const refs=archiveFiles(x.pages.flatMap(page=>page.messages).filter(m=>ids.includes(m.id))).sort((a,b)=>ids.indexOf(a.messageId)-ids.indexOf(b.messageId));
const used=new Set(),audit=[];
const names=await readdir(directory);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const ref of refs){
 const {messageId,fileId,name}=ref;
 assert.equal(name,basename(name));
 const matches=p.files.filter(f=>f.messageId===messageId&&f.fileId===fileId);
 assert.equal(matches.length,1,'Duplicate or missing ID '+messageId+'/'+fileId);
 const f=matches[0];
 assert.equal(name,f.name);
 const row={index:ids.indexOf(messageId)+1,messageId,fileId,name,status:f.status};
 audit.push(row);
 if(f.status!=='saved')continue;
 const bytes=Buffer.from(f.bytes,'base64');
 assert.equal(bytes.length,f.size);assert.equal(sha(bytes),f.sha256);
 Object.assign(row,{size:f.size,sha256:f.sha256});
 if(/\.md$/i.test(name)){
   const version=bytes.toString('utf8',0,4096).match(/^\|\s*(?:文档版本|Document version)\s*\|\s*(v?\d+(?:\.\d+)+)\s*\|/im);
   if(version)row.documentVersion=version[1];
 }
 for(const n of names){
   if(used.has(n)||n!==name&&n.replace(/ \(\d+\)(?=\.[^.]+$|$)/,'')!==name)continue;
   const path=join(directory,n),meta=await stat(path);
   if(!meta.isFile()||meta.mtimeMs<Date.parse(since)||meta.size!==bytes.length)continue;
   if(!bytes.equals(await readFile(path)))continue;
   used.add(n);row.browser=n;break;
 }
 if(offline){
   const path=join(offline,messageId.replace(/[^\w-]/g,'_'),name);
   assert(bytes.equals(await readFile(path)),name);
   row.offline=true;
 }
}
assert.equal(audit.length,p.files.length);
await writeFile(out,JSON.stringify(audit,null,2));
const summary={refs:audit.length,saved:audit.filter(f=>f.status==='saved').length,matched:used.size,unique:new Set(audit.map(f=>f.sha256).filter(Boolean)).size};
console.log(summary,audit.filter(f=>!f.browser).map(f=>[f.index,f.name,f.status]));
assert.equal(summary.saved,summary.matched);
