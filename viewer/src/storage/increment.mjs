import '../../../extension/history.js';
import '../../../extension/checkpoint.js';
import '../../../extension/image-model.js';
import {importConversation} from '../archive/import-capture.mjs';
import {verifiedBytes} from '../archive/attachments.mjs';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A missing action has no submitted value in the page. Keep the gap on the raw
// snapshot. Only allow a network fallback for statically verified action labels.
function verifyControls(raw,h,data){
 const viaText=new Set(raw.networkOnly||[])
 if(viaText.size){
  if(raw.version!==3||!Array.isArray(raw.networkOnly))return false
  const indexed=new Map(data.messages.map(m=>[m.id,m]))
  for(const key of viaText){
   const m=indexed.get(key)
   if(!h.readable.has(key)||!m||raw.snapshots[key]||m.projection?.fallback||m.projection?.unresolved?.length)return false
  }
 }
 const snapshots=new Map(Object.entries(raw.snapshots))
 if(h.missingControls(snapshots).length)return false
 const gaps=h.missingControls(snapshots,true)
 if((raw.missingControls||[]).some(id=>!gaps.includes(id)))return false
 const recovered=[]
 for(const id of gaps){
  const m=data.messages.find(v=>v.id===id),snap=snapshots.get(id)
  const expected=h.actionCounts(id)
  if(!expected||(!viaText.has(id)&&(!snap?.text?.trim()||!snap.dom))||m?.role!=='assistant'||m.projection?.fallback||
     m.projection?.unresolved?.length||!m.source||!m.blocks?.length)return false
  const nodes=[]
  function visit(n){if(n?.tag)nodes.push(n);n?.children?.forEach(visit)}
  m.blocks.forEach(b=>visit(b.component))
  const options=nodes.filter(n=>n._localChoice!=null)
  const readable=n=>n.type==='html'&&n.value?.trim()||n.children?.some(readable)
  if(!options.length||options.some(n=>!readable(n)))return false
  for(const [tag,count] of Object.entries(expected)){
   if(options.filter(n=>n.tag===tag).length!==count)return false
  }
  // No stateful control or ordinary button may be excused as a missing option.
  for(const tag of ['radio-group','checkbox','textarea','input','select','slider','segmented-control','button','pressable']){
   const need=nodes.filter(n=>n.tag===tag&&n._localChoice==null).length
   if(need>(snap?.styles||[]).filter(s=>s.component===tag).length)return false
  }
  if(!viaText.has(id))recovered.push({id,index:data.messages.indexOf(m)+1,options:options.length})
 }
 if(recovered.length)data.networkOptions=recovered
 return true
}

export async function indexCapture(raw,data){
  if(raw.version!==3||!['coverage-only','partial'].includes(raw.completion?.state)||raw.missingSnapshots?.length||
     !raw.network?.complete||
     !same(data.messages.map(m=>m.id),raw.network.visibleIds)||
     data.messages.some(m=>!raw.snapshots?.[m.id]?.dom&&!raw.networkOnly?.includes(m.id)))return data;
  const h=archiveHistory(data.id);
  raw.pages.forEach(h.add);
  const net=h.check();
  if(!net.complete||!same(net.orderedIds,raw.network.orderedIds)||!same(net.visibleIds,raw.network.visibleIds)||
    !verifyControls(raw,h,data))return data;
  const rows=new Map(raw.pages.flatMap(p=>p.messages.map(m=>[m.id,m])));
  if([...rows.values()].some(m=>m.status==='in_progress')||rows.get(net.orderedIds.at(-1))?.status!=='finished_successfully')return data;
  data.point=await archiveCheckpoint.build(data.id,net.orderedIds.map(id=>rows.get(id)),net.visibleIds);
  return data;
}

export async function mergeDelta(base,raw){
  const point=base?.point;
  if(!point||point.id!==raw.conversationId||base.id!==point.id)
    throw Error('请先打开对应的完整归档，再导入增量包');
  const rows=raw.records;
  if(raw.kind!=='archive-delta-v1'||raw.version!==4||!Array.isArray(rows)||!rows.length||
    !['coverage-only','partial'].includes(raw.completion?.state)||raw.missingSnapshots?.length||
    rows.some(m=>m.status==='in_progress')||rows.at(-1).status!=='finished_successfully')throw Error('增量包不完整');
  const ids=rows.map(m=>m.id);
  if(!same(ids,raw.network?.orderedIds))throw Error('新增记录顺序异常');
  const page={id:base.id,title:raw.title||base.title,before:null,messages:rows,
    page_info:{start_cursor:ids[0],end_cursor:ids.at(-1),has_next_page:false,has_previous_page:false}};
  const h=archiveHistory(base.id);
  h.add(page);
  const net=h.check();
  if(!net.complete||!same(net.visibleIds,raw.network.visibleIds)||!net.visibleIds.length||
     net.visibleIds.some(id=>!raw.snapshots?.[id]?.dom)||
     h.missingControls(new Map(Object.entries(raw.snapshots))).length)throw Error('缺少新增消息或控件');
  const prior=new Map(point.records);
  if(point.key!==raw.baseKey){
    const part=await archiveCheckpoint.build(base.id,rows,net.visibleIds);
    const start=point.records.findIndex(([id])=>id===ids[0]);
    if(start>=0&&same(point.records.slice(start,start+ids.length),part.records))return base;
    throw Error('缺少中间增量或归档版本不同，请按顺序导入或全量采集');
  }
  if(ids.some(id=>prior.has(id)))throw Error('新增记录与历史重复');
  const next=await archiveCheckpoint.build(base.id,rows,net.visibleIds,point);
  if(next.key!==raw.nextKey)throw Error('增量记录校验不通过');
  for(const [key,count] of [['images',raw.saved],['siteIcons',raw.iconsSaved],['branchImages',raw.extraSaved]]){
    const items=Object.values(raw[key]||{}).flat().filter(i=>i.data||raw.completion.state!=='partial');
    if(items.length!==count||Object.keys(raw[key]||{}).some(id=>!h.visible.has(id))||
       items.some(i=>!/^data:image\/(?:png|webp|jpeg|gif|avif);base64,[a-zA-Z0-9+/]+=*$/.test(i.data)))
      throw Error('新增图片或图标不完整');
    if(typeof createImageBitmap==='function')for(const item of items){
      const bytes=Uint8Array.from(atob(item.data.split(',')[1]),c=>c.charCodeAt(0));
      const bitmap=await createImageBitmap(new Blob([bytes]));
      bitmap.close();
    }
  }
  for(const m of rows.filter(m=>h.visible.has(m.id))){
    const imgs=raw.images[m.id]||[], positions=raw.snapshots[m.id].positions||[];
    const audit=auditImagePositions(positions,imgs,h.slots.get(m.id)?.length,m.metadata?.genui_components);
    if(audit.missing.length||audit.unavailable.length||audit.unplaced||
      archiveImageModel(m).inline.some(i=>!imgs.some(v=>v.source===i.source)&&
        !raw.branchImages[m.id]?.some(v=>v.source===i.source&&v.query===i.query)))raw.resourceWarning=true;
  }
  const part=importConversation({...raw,version:3,pages:[page]});
  if(!verifyControls(raw,h,part))throw Error("新增控件无法核验");
  if(!same(part.messages.map(m=>m.id),net.visibleIds))throw Error('新增消息不匹配');
  for(const file of part.messages.flatMap(m=>m.files||[])){
    if(file.status!=='saved')continue;
    await verifiedBytes(file);
  }
  const diagnostics=structuredClone(base.diagnostics);
  for(const k of ['messages','fallbackMessages','unresolvedExpressions'])diagnostics[k]+=part.diagnostics[k];
  for(const [key,n] of Object.entries(part.diagnostics.components))diagnostics.components[key]=(diagnostics.components[key]||0)+n;
  return {...base,health:health(raw,part,base.health),title:part.title,messages:[...base.messages,...part.messages],point:next,diagnostics};
}

export function health(raw,data,prior){
 const files=data.messages.flatMap(m=>m.files||[])
 const add=(key,value)=>Number(prior?.[key]||0)+Number(value||0)
 const optionMessages=[...(prior?.optionMessages||[]),...(data.networkOptions||[]).map(r=>r.id)]
 const gaps=Object.keys(raw.missing||{}).length
 const images=add('images',raw.saved),icons=add('icons',raw.iconsSaved),branches=add('branches',raw.extraSaved)
 const unavailable=add('unavailable',raw.unavailable)
 const failed=add('failed',Math.max(raw.failures||0,(raw.found||0)-(raw.saved||0),0))
 const missing=add('missing',gaps+Math.max(0,(raw.iconsFound||0)-(raw.iconsSaved||0))+Math.max(0,(raw.extraFound||0)-(raw.extraSaved||0)))
 const fileCount=add('fileCount',files.length),saved=add('saved',files.filter(f=>f.status==='saved').length)
 const note=!!(prior?.note||raw.pending||raw.resourceWarning&&!raw.unavailable||raw.completion?.state==='partial'&&!gaps&&!unavailable&&!failed&&!missing&&saved===fileCount)
 return {images,icons,branches,unavailable,failed,missing,fileCount,saved,note,optionMessages,warning:!!(optionMessages.length||note||failed||missing||unavailable||saved!==fileCount),date:raw.exportedAt,controls:!optionMessages.length&&!raw.missingControls?.length}
}
