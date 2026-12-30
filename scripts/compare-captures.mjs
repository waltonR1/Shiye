// Compare two standalone exports without writing to either archive.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import archiveFiles from '../extension/files.js';
const [a,b]=process.argv.slice(2).map(f=>JSON.parse(readFileSync(f,'utf8')));
if(!a?.conversationId||a.conversationId!==b?.conversationId)throw Error('Different conversation IDs');
const hash=i=>createHash('sha256').update(Buffer.from(i.data.split(',')[1],'base64')).digest('hex');
function read(x){
 const records=new Map(x.pages.flatMap(p=>p.messages).map(m=>[m.id,m]));
 const ids=x.network.visibleIds;
 const refs=archiveFiles(ids.map(id=>records.get(id))).map(r=>[r.messageId,r.fileId,r.name]);
 const pictures=id=>(x.images[id]||[]).filter(i=>i.data).map(hash).sort();
 const controls=id=>(x.snapshots[id]?.controls||[]).filter(c=>c.role!=='button').map(c=>[c.role,c.type,c.label,c.checked,c.selected,c.value,c.disabled]);
 const files=(x.files||[]).filter(f=>f.status==='saved');
 const all=ids.flatMap(pictures);
 const summary={exported:x.exportedAt,pages:x.pages.length,records:records.size,visible:ids.length,networkOnly:x.networkOnly?.length||0,snapshots:Object.keys(x.snapshots).length,
   roles:Object.fromEntries(['user','assistant'].map(r=>[r,ids.filter(i=>records.get(i).author.role===r).length])),
   controls:ids.flatMap(controls).length,images:all.length,unique:new Set(all).size,icons:x.iconsSaved??null,branches:x.extraSaved??null,attachments:refs.length,files:files.length};
 return {ids,records,refs,pictures,controls,summary};
}
const old=read(a),now=read(b);
const delta=(p,q)=>p.filter(i=>!q.includes(i));
const common=a.network.orderedIds.filter(id=>now.records.has(id));
const changed=keys=>common.filter(id=>keys.some(k=>!equal(old.records.get(id)[k],now.records.get(id)[k])));
const diff=fn=>old.ids.flatMap((id,i)=>now.ids.includes(id)&&!equal(fn(old,a,id),fn(now,b,id))?[{id,message:i+1}]:[]);
const q=new Set(now.ids.flatMap(id=>(now.records.get(id).content.parts||[]).flatMap(s=>typeof s==='string'?[...s.matchAll(/\bQ(\d{3})\b/gi)].map(m=>+m[1]):[])));
console.log(JSON.stringify({previous:old.summary,current:now.summary,
 orderedIdsIdentical:equal(a.network.orderedIds,b.network.orderedIds),visibleIdsIdentical:equal(old.ids,now.ids),
 missingIds:delta(a.network.orderedIds,b.network.orderedIds),addedIds:delta(b.network.orderedIds,a.network.orderedIds),
 missingVisible:delta(old.ids,now.ids),addedVisible:delta(now.ids,old.ids),
 contentChanged:changed(['content']),authorOrTimeChanged:changed(['author','create_time']),parentChanged:changed(['parent_id']),
 refsIdentical:equal(old.refs,now.refs),missingSnapshots:old.ids.filter(id=>a.snapshots[id]&&!b.snapshots[id]&&!b.networkOnly?.includes(id)),
 controlsChanged:diff((d,x,id)=>d.controls(id)),
 controlStatesChanged:diff((d,x,id)=>d.controls(id).map(([role,type,,...state])=>[role,type,...state])),
 labelChanges:old.ids.flatMap(id=>{const before=old.controls(id);return now.controls(id).flatMap((c,j)=>
   c[2]===before[j]?.[2]?[]:[!before[j]?.[2]?'added':!c[2]?'removed':'changed'])}).reduce((s,k)=>(s[k]=(s[k]||0)+1,s),{}),
 imagesChanged:diff((d,x,id)=>d.pictures(id)),
 uniqueImagesChanged:diff((d,x,id)=>[...new Set(d.pictures(id))]),
 snapshotTextChanged:diff((d,x,id)=>x.snapshots[id]?.text),questionRange:[Math.min(...q),Math.max(...q)],questionNumbers:[...q].sort((a,b)=>a-b)
},null,2));
