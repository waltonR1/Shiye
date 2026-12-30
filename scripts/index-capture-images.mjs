import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import history from '../extension/history.js';

const [dest,...inputs]=process.argv.slice(2);
if(!dest||!inputs.length)throw Error('node scripts/index-capture-images.mjs <dest> <v3.json> [older.json ...]');
const packs=inputs.map(f=>JSON.parse(fs.readFileSync(f,'utf8')));
const {conversationId,pages}=packs[0];
if(packs.some(p=>p.conversationId!==conversationId))throw Error('会话 ID 不一致');
const h=history(conversationId);
pages.forEach(h.add);
if(!h.check().complete)throw Error('主采集包分页不完整');
const groups=[],blobs=new Map();
for(const [messageId,references] of h.slots){
  const candidates=new Map();
  for(const [i,pack] of packs.entries()){
    // Never mix variants from separate renders into an already covered group.
    if(i>0&&candidates.size>=references.length)break;
    for(const [index,item] of (pack.images[messageId]||[]).entries()){
      if(!item.data)continue;
      const match=item.data.match(/^data:image\/(webp|jpeg|png|gif|avif);base64,([a-zA-Z0-9+/]+=*)$/);
      if(!match)throw Error('无效图像数据');
      const bytes=Buffer.from(match[2],'base64');
      if(!bytes.length||bytes.toString('base64')!==match[2])throw Error('损坏的图像数据');
      const sha256=createHash('sha256').update(bytes).digest('hex');
      const file=sha256+'.'+match[1];
      blobs.set(file,bytes);
      if(!candidates.has(sha256))candidates.set(sha256,{file,sha256,bytes:bytes.length,observations:[]});
      candidates.get(sha256).observations.push({pack:path.basename(inputs[i]),index,alt:item.alt,width:item.width,height:item.height});
    }
  }
  groups.push({messageId,references,candidates:[...candidates.values()],countMatches:references.length===candidates.size});
}
fs.mkdirSync(dest,{recursive:true});
for(const [file,bytes] of blobs){
  const target=path.join(dest,file);
  if(!fs.existsSync(target))fs.writeFileSync(target,bytes,{flag:'wx'});
  else if(!fs.readFileSync(target).equals(bytes))throw Error('文件校验失败 '+file);
}
const result={conversationId,matching:'message-only',uniqueFiles:blobs.size,groups};
fs.writeFileSync(path.join(dest,'index.json'),JSON.stringify(result,null,2));
console.log(blobs.size,'unique images',groups.length,'groups',groups.filter(g=>!g.countMatches).map(g=>g.messageId));
