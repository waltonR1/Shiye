import fs from 'node:fs';
import {createHash} from 'node:crypto';
import history from '../extension/history.js';
import archiveFiles from '../extension/files.js';
import '../extension/image-model.js';
import {parseDocument,DomUtils} from 'htmlparser2';
import {isDeepStrictEqual} from 'node:util';
if(import.meta.main){
const [, ,file,baseline]=process.argv;
if(!file)throw Error('node scripts/check-capture.mjs <capture.json> [baseline.json]');
const result=checkCapture(JSON.parse(fs.readFileSync(file,'utf8')),baseline);
console.log(JSON.stringify(result,null,2));
process.exitCode=result.issues.length?1:result.warnings.length?2:0;
}
export function checkCapture(x,baseline){
const h=history(x.conversationId);
if(x.version!==3)throw Error('只支持 v3 采集包');
for(const p of x.pages)h.add(p);
const net=h.check();
const issues=[],warnings=[],controlStats={},unknownStates=[],files=[],duplicatePreviews=[];
if(!net.complete||h.pages.length!==x.pages.length||net.records===0)issues.push('分页未闭合或存在重复、无效页');
if(JSON.stringify(x.network.orderedIds)!==JSON.stringify(net.orderedIds))issues.push('导出顺序不符');
const messages=new Map(h.pages.flatMap(p=>p.messages.map(m=>[m.id,m])));
const attachmentKey=f=>JSON.stringify([f.messageId,f.fileId]);
const attachments=archiveFiles(net.visibleIds.map(id=>messages.get(id)));
const expected=new Map(attachments.map(f=>[attachmentKey(f),f]));
const checked=new Set();
for(const file of x.files||[]){
  const key=attachmentKey(file),ref=expected.get(key);
  if(!ref||ref.name!==file.name||checked.has(key)){
    issues.push('附件关联不符或重复 '+key);continue;
  }
  checked.add(key);
  ref.status=file.status;
  if(file.status!=='saved')continue;
  const buf=Buffer.from(typeof file.bytes==='string'?file.bytes:'','base64');
  ref.size=buf.length;
  ref.sha256=createHash('sha256').update(buf).digest('hex');
  if(!buf.length||ref.size!==file.size||ref.sha256!==file.sha256||buf.toString('base64')!==file.bytes){
    ref.status='corrupt';issues.push('附件校验失败 '+key);
  }
}
if(attachments.some(f=>f.status!=='saved'))warnings.push('部分附件未保存，详见 attachments');
const networkOnly=new Set();
for(const id of x.networkOnly||[]){
  if(!h.readable.has(id)||x.snapshots[id]||networkOnly.has(id))issues.push('原文直读资格不符 '+id);
  else networkOnly.add(id);
}
const roles={},empty=[],attachmentOnly=[],domMissing=[],controlsMissing=h.missingControls(new Map(Object.entries(x.snapshots)),true).filter(id=>!networkOnly.has(id)),imageDiff=[],hashes=new Set();
let bytes=0,count=0,failed=0;
for(const id of h.visible){
  const m=messages.get(id),role=m.author.role;
  roles[role]=(roles[role]||0)+1;
  if(m.content.content_type==='text'&&!m.content.parts?.some(t=>typeof t==='string'&&t.trim())){
    if(m.metadata?.attachments?.length)attachmentOnly.push(id);
    else empty.push(id);
  }
  if(networkOnly.has(id))continue;
  const s=x.snapshots[id];
  for(const c of s?.controls||[]){
    const type=['radio','checkbox'].includes(c.type)?c.type:c.role;
    controlStats[type]=(controlStats[type]||0)+1;
    if(['radio','checkbox'].includes(type)&&!['true','false','mixed'].includes(c.checked))unknownStates.push(id);
  }
  if(!s||/^(ChatGPT 说：|ChatGPT said:|你说：|You said:)?$/i.test(s.text.trim())&&!s.controls.length&&!/<(?:img|audio|video)\b/.test(s.dom))domMissing.push(id);
}
const positionAudit=[],templateDifferences=[],iconGaps=[],iconReuse=[],branchGaps=[];
for(const id of new Set([...h.slots.keys(),...Object.keys(x.images),...Object.keys(x.snapshots).filter(k=>x.snapshots[k].dom?.includes('favicon'))])){
  let valid=0;
  const originals=x.images[id]||[];
  const candidates=h.candidates(id,originals);
  if(candidates.length!==originals.length)duplicatePreviews.push({id,ignored:originals.length-candidates.length});
  for(const img of candidates){
    const data=img.data?.match(/^data:image\/(png|jpeg|webp|gif|avif);base64,([A-Za-z0-9+/]+=*)$/);
    if(!data){failed++;continue;}
    const buf=Buffer.from(data[2],'base64'),head=buf.subarray(0,16).toString('hex');
    if(!/^(ffd8ff|89504e470d0a1a0a|52494646........57454250|47494638|........66747970)/.test(head)||buf.toString('base64')!==data[2]){failed++;continue;}
    const sha256=createHash('sha256').update(buf).digest('hex');
    valid++;count++;bytes+=buf.length;hashes.add(sha256);
    files.push({id,sha256,bytes:buf.length,type:data[1]});
  }
  const expected=h.slots.get(id)||[];
  const snapshot=x.snapshots[id];
  const doc=parseDocument(snapshot?.dom||'');
  const icon=n=>n.attribs?.['data-d-component']==='favicon';
  const labels=DomUtils.findAll(icon,doc.children).map(node=>{
    while(node&&node.attribs?.['data-d-component']!=='badge')node=node.parent;
    return node?DomUtils.textContent(node).trim():'';
  });
  const iconCount=labels.length;
  const storedIcons=(x.siteIcons?.[id]||[]).filter(i=>i?.data?.startsWith('data:image/'));
  const iconSaved=storedIcons.length;
  if(iconCount!==iconSaved){
    const unique=new Set(labels);
    const covered=unique.size===iconSaved&&!unique.has('')&&
      [...unique].every(label=>storedIcons.filter(i=>i.label===label&&i.host&&i.refs?.length).length===1);
    (covered?iconReuse:iconGaps).push({id,iconCount,iconSaved});
  }
  const positions=snapshot?.positions||DomUtils.findAll(n=>n.name==='img'&&n.attribs['data-d-component']!=='svg'||n.attribs['aria-label']==='Image unavailable',doc.children)
    .filter(n=>{for(let p=n.parent;p;p=p.parent)if(icon(p))return false;return true}).map(n=>({alt:n.attribs.alt,unavailable:n.name!=='img'}));
  const stats=auditImagePositions(positions,candidates,expected.length,messages.get(id)?.metadata?.genui_components);
  const extras=x.branchImages?.[id]||[];
  const inline=archiveImageModel(messages.get(id)).inline;
  const unresolved=inline.filter(v=>!candidates.some(i=>i.data&&i.source===v.source)&&!extras.some(i=>i.data&&i.source===v.source&&v.query===i.query));
  if(unresolved.length)branchGaps.push({id,queries:unresolved.map(i=>i.query)});
  const audit={id,message:net.visibleIds.indexOf(id)+1,...stats,extra:extras.filter(i=>i.data).length,iconSaved};
  positionAudit.push(audit);
  if(expected.length!==valid||expected.some(s=>s.unknown))templateDifferences.push(audit);
  if(!snapshot||stats.missing.length||stats.unplaced||valid!==stats.resources||(!positions.length&&expected.length&&!inline.length))imageDiff.push(audit);
}
if(positionAudit.some(i=>i.unavailable.length))warnings.push('原页面存在明确不可用图位');
if(iconGaps.length||branchGaps.length)warnings.push('来源图标或分支图待补查');
if(empty.length)issues.push('网络正文为空');
if(unknownStates.length)warnings.push('部分选态未知');
const repeatedWithinMessage=[];
for(const id of h.slots.keys()){
  const group=files.filter(f=>f.id===id);
  if(new Set(group.map(f=>f.sha256)).size!==group.length)repeatedWithinMessage.push(id);
}
if(repeatedWithinMessage.length)warnings.push('同一消息内有重复图片，需核对图位');
if(x.completion?.state!=='coverage-only')warnings.push('采集器标记为部分结果');
if(domMissing.length||controlsMissing.length||failed||imageDiff.length||x.pending)warnings.push('DOM、控件或资源待补查');
let comparison;
if(baseline){
  const ref=JSON.parse(fs.readFileSync(baseline,'utf8'));
  if(ref.conversation.id!==x.conversationId)throw Error('不是同一会话');
  const ids=new Set(ref.messages.map(m=>m.id));
  comparison={missing:ref.messages.filter(m=>!messages.has(m.id)).map(m=>m.id),
    extra:[...messages.keys()].filter(id=>!ids.has(id)),
    changedParts:ref.messages.filter(m=>messages.has(m.id)&&!isDeepStrictEqual(m.content.parts,messages.get(m.id).content.parts)).map(m=>m.id),
    changedFields:Object.fromEntries(['author','create_time','channel','content','status','metadata'].map(field=>[
      field,ref.messages.filter(m=>messages.has(m.id)&&!isDeepStrictEqual(m[field],messages.get(m.id)[field])).map(m=>m.id)])),
    orderMatches:JSON.stringify([...ids])===JSON.stringify(net.orderedIds)};
  if(!comparison.orderMatches||comparison.changedParts.length)issues.push('与基准不一致，请复核');
  if(Object.values(comparison.changedFields).some(ids=>ids.length))warnings.push('部分记录字段与基准不同');
}
return {conversationId:x.conversationId,pages:h.pages.length,completeChain:net.complete,attachments,
  errors:net.errors,missingBefore:net.missingBefore,records:net.records,roles,first:net.visibleIds[0],last:net.visibleIds.at(-1),
  networkOnly:[...networkOnly],empty,attachmentOnly,domMissing,controlsMissing,images:{references:[...h.slots.values()].flat().length,count,unique:hashes.size,bytes,failed,imageDiff,positionAudit,templateDifferences,iconGaps,iconReuse,branchGaps},
  controlStats,unknownStates,files,duplicatePreviews,repeatedWithinMessage,comparison,issues,warnings,limits:'仅核对已返回分页、候选图片文件头及数量，不证明资源对应关系、所有分支或控件状态完整。'};
}

