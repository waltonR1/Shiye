import {blockText} from '../render/markdown.mjs'
import {parseDocument,DomUtils} from 'htmlparser2';
import {projectConversation,updateMessage} from '../render/project-conversation.mjs';
import {bindFiles} from './attachments.mjs';
import '../../../extension/image-model.js';

export const visibleMessage=m=>
    !m.metadata?.is_visually_hidden_from_conversation&&(m.author.role==='user'||
    m.author.role==='assistant'&&(!m.channel||m.channel==='final')&&(!m.recipient||m.recipient==='all')&&
    !['thoughts','reasoning_recap'].includes(m.content.content_type))

// Only the server's cursor chain establishes order. Never import HTML as markup.
function ordered(pack){
  const id=pack.conversationId;
  if(typeof id!=='string'||!id.trim()||!Array.isArray(pack.pages))throw Error('缺少会话或分页');
  const map=new Map(),seen=new Set(),chain=[];
  for(const p of pack.pages){
    const info=p.page_info,key=p.before||null;
    if(p.id!==id||p.conversation_id&&p.conversation_id!==id||map.has(key)||!info||
       !Array.isArray(p.messages)||!p.messages.length||info.start_cursor!==p.messages[0].id||
       info.end_cursor!==p.messages.at(-1).id||info.has_next_page!==(key!==null)||
       typeof info.has_previous_page!=='boolean')throw Error('分页边界或会话 ID 异常');
    map.set(key,p);
  }
  const latest=map.get(null);
  let cursor=null;
  while(true){
    const p=map.get(cursor);
    if(!p)throw Error('采集包缺少历史分页，请补采后再导入');
    map.delete(cursor);
    chain.unshift(p.messages);
    if(!p.page_info.has_previous_page)break;
    cursor=p.page_info.start_cursor;
  }
  const messages=chain.flat();
  for(const m of messages){
    if(typeof m.id!=='string'||!m.id||seen.has(m.id)||!m.content||!m.author)throw Error('缺少消息或消息 ID 重复');
    seen.add(m.id);
  }
  if(map.size)throw Error('存在未连通的历史分页');
  return {conversation:{id,title:latest.title||id},records:messages,messages:messages.filter(visibleMessage)};
}

function evidence(snapshot){
  const doc=parseDocument(snapshot?.dom||'');
  const find=(top,test)=>DomUtils.findAll(test,top.children);
  const radios=[],segments=[],checkboxes=[];
  const checked=n=>n.attribs['aria-checked']==='true'?true:n.attribs['aria-checked']==='false'?false:null;
  for(const group of find(doc,n=>n.attribs.role==='radiogroup')){
    let parent=group;
    while(parent&&parent.attribs?.['data-d-component']!=='segmented-control')parent=parent.parent;
    const items=find(group,n=>n.attribs.role==='radio');
    const states=items.map(checked);
    (parent?segments:radios).push({size:states.length,selected:states.includes(null)||states.filter(Boolean).length>1?null:states.indexOf(true)});
  }
  for(const n of find(doc,n=>n.attribs.role==='checkbox'||n.name==='input'&&n.attribs.type==='checkbox'))checkboxes.push(checked(n));
  const native=snapshot?.controls?.filter(c=>c.role==='checkbox'||c.type==='checkbox')||[];
  if(native.length===checkboxes.length)native.forEach((c,i)=>{
    if(checkboxes[i]===null&&['true','false'].includes(c.checked))checkboxes[i]=c.checked==='true';
  });
  const selects=find(doc,n=>n.attribs['data-d-component']==='select').map(n=>DomUtils.textContent(n).trim());
  const numbers=snapshot?.controls?.filter(c=>c.type==='number').map(c=>c.value)||[];
  const sliders=find(doc,n=>n.attribs.role==='slider').map(n=>n.attribs['aria-valuenow']);
  const pictures=find(doc,n=>n.name==='img'&&n.attribs['data-d-component']!=='svg'||n.attribs['aria-label']==='Image unavailable').map(n=>{
    let grid=n.parent;
    while(grid&&grid.attribs?.['data-d-component']!=='grid'){
      if(grid.attribs?.['data-d-component']==='favicon')return null;
      grid=grid.parent;
    }
    return {alt:n.attribs.alt||'',unavailable:n.name!=='img',grid};
  }).filter(Boolean);
  if(snapshot?.positions?.length===pictures.length){
    pictures.forEach((p,i)=>{p.source=snapshot.positions[i]?.source});
  }
  const badges=find(doc,n=>n.attribs['data-d-component']==='favicon').map(node=>{
    while(node&&node.attribs?.['data-d-component']!=='badge')node=node.parent;
    return node?DomUtils.textContent(node).trim():'';
  });
  return {radios,segments,checkboxes,selects,numbers,sliders,pictures,badges};
}

// Template references can be conditional, repeated in loops, or expanded
// into several carousel images. Bind only against the rendered sequence.
function images(pack,id,pictures,nodes){
  const items=[];
  for(const img of pack.images?.[id]||[]){
    if(typeof img.data!=='string'||!/^data:image\/(?:jpeg|webp|png|gif|avif);base64,[a-zA-Z0-9+/]+=*$/.test(img.data))continue;
    if(items.some(item=>item.src===img.data&&item.alt===img.alt&&item.source===img.source))continue;
    items.push({alt:String(img.alt||''),src:img.data,source:img.source});
  }
  const pool=[...items],ordered=[];
  for(const p of pictures){
    if(p.unavailable){ordered.push(p);continue;}
    const matches=img=>p.source?img.source===p.source:img.alt===p.alt&&p.alt;
    const i=pool.findIndex(matches);
    const img=i>=0?pool.splice(i,1)[0]:items.find(matches);
    if(img||p.source||p.alt)ordered.push({...p,img});
  }
  const targets=nodes.filter(n=>n.tag==='asyncimage'||n.tag==='asyncimagegroup');
  if(!targets.length)return {items,bindings:[]};
  const bindings=[];
  let i=0;
  for(const n of targets){
    const queries=[n.attrs.query].flat();
    let length=queries.length;
    if(n.tag==='asyncimagegroup'&&ordered[i]?.grid){
      let end=i+1;
      while(end<ordered.length&&ordered[end].grid===ordered[i].grid)end++;
      length=end-i;
    }
    const group=ordered.slice(i,i+length);
    bindings.push({key:JSON.stringify(n.attrs.query),images:group.map(v=>v.img||null),unavailable:group.map(v=>!!v.unavailable)});
    i+=length;
  }
  if(i===ordered.length)return {items:pool,bindings};
  // Older snapshots may have no usable alt. A single candidate is unambiguous.
  if(targets.length===1&&items.length===1&&targets[0].tag==='asyncimage')
    return {items:[],bindings:[{key:JSON.stringify(targets[0].attrs.query),images:items}]};
  return {items,bindings:[]};
}

function elements(blocks){
  const result=[];
  function visit(node){
    if(!node)return;
    if(node.tag)result.push(node);
    node.children?.forEach(visit);
  }
  blocks.forEach(b=>visit(b.component));
  return result;
}
function observedState(nodes,e){
  const observed={radios:[],checkboxes:[],initial:Object.create(null)};
  for(const [tag,groups] of [['radio-group',e.radios],['segmented-control',e.segments]]){
    const inputs=nodes.filter(n=>n.tag===tag);
    if(inputs.length!==groups.length)continue;
    inputs.forEach((n,i)=>{
      const values=tag==='radio-group'?n.children.filter(c=>c.tag==='radio').map(c=>c.attrs.value):
        (Array.isArray(n.attrs.options)?n.attrs.options:[]).map(o=>o?.value??o);
      const g=groups[i];
      if(values.length!==g.size||g.selected===null)return;
      const value=values[g.selected]??null;
      if(tag==='radio-group')observed.radios[n._index]=value;
      if(!n._decision)seed(n,value);
    });
  }
  const checks=nodes.filter(n=>n.tag==='checkbox');
  if(checks.length===e.checkboxes.length){
    observed.checkboxes=e.checkboxes;
    checks.forEach((n,i)=>seed(n,e.checkboxes[i]));
  }
  function seed(n,value){
    const steps=n._action?.steps;
    if(value!=null&&steps?.length===1&&steps[0].expression===undefined)observed.initial[steps[0].name]=value;
  }
  for(const [tag,values] of [['select',e.selects],['slider',e.sliders],['input',e.numbers]]){
    const inputs=nodes.filter(n=>n.tag===tag&&(tag!=='input'||n.attrs.inputType==='number'));
    if(inputs.length!==values.length)continue;
    inputs.forEach((n,i)=>{
      let v=values[i];
      if(tag==='select'){
        const options=Array.isArray(n.attrs.options)?n.attrs.options:[];
        const matches=options.filter(o=>String(o?.label??o)===v);
        if(matches.length!==1)return;
        v=matches[0]?.value??matches[0];
      }
      if(tag==='slider'&&v!=null)v=Number(v);
      seed(n,v);
    });
  }
  return observed;
}

// Keep the source intact. Only accept a static prefix if its entire visible
// text agrees with the captured page and the server recorded interruption.
export function recoverInterrupted(m,row,snapshot){
  const finish=row?.metadata?.finish_details
  if(finish?.type!=='interrupted'||m.role!=='assistant'||!m.projection?.fallback)return
  m.interruption=finish.reason==='client_stopped'?'client_stopped':'interrupted'
  if(!snapshot?.text?.trim()||!snapshot.dom)return
  const recovery={}
  const partial=updateMessage(m,{},recovery)
  if(!recovery.cut||partial.projection.fallback||partial.projection.unresolved.length)return
  const allowed=new Set(['card','row','box','grid','grid-item','title','caption','spacer','divider','text','badge','icon','br'])
  const nodes=elements(partial.blocks)
  if(!nodes.length||nodes.some(n=>!allowed.has(n.tag)))return
  const compact=s=>s.replace(/[\s\u200b]/g,'')
  const expected=snapshot.text.replace(/^ChatGPT 说：\s*/,'')
  if(!compact(expected)||compact(partial.blocks.map(blockText).join(''))!==compact(expected))return
  const tags=[...snapshot.dom.matchAll(/data-d-component="([^"]+)"/g)].map(match=>match[1])
  if(!tags.length||tags.some(t=>!allowed.has(t)))return
  const layout=tags.filter(t=>['card','row','box','grid','grid-item','spacer','divider'].includes(t))
  if(layout.join(',')!==nodes.map(n=>n.tag).filter(t=>['card','row','box','grid','grid-item','spacer','divider'].includes(t)).join(','))return
  m.blocks=partial.blocks
  m.projection={...partial.projection,partial:true}
  delete m.fallbackText
}

export function importConversation(raw){
  if(raw?.version!==3)return projectConversation(raw);
  const source=ordered(raw);
  const data=projectConversation(source);
  bindFiles(data.messages,source.messages,raw.files);
  if(!data.messages.length)throw Error('没有可展示的消息');
  data.schemaVersion=3;
  const projects=new Set(source.messages.map(m=>m.metadata?.gizmo_id).filter(v=>typeof v==='string'&&v.startsWith('g-p-')));
  if(projects.size===1)data.projectId=[...projects][0];
  const byId=new Map(source.messages.map(m=>[m.id,m]));
  for(const m of data.messages){
    if(raw.networkOnly?.includes(m.id))m.networkOnly=true;
    const text=raw.snapshots?.[m.id]?.text;
    if(m.role==='assistant'&&typeof text==='string'&&text.trim())m.snapshotText=text;
    const e=evidence(raw.snapshots?.[m.id]);
    const nodes=elements(m.blocks);
    m.interaction.observed=observedState(nodes,e);
    const media=images(raw,m.id,e.pictures,nodes);
    m.media=media.items;
    m.unmatched=m.media.length>0&&m.role!=='user';
    m.interaction.observed.images=media.bindings;
    const valid=data=>typeof data==='string'&&/^data:image\/(?:jpeg|webp|png|gif|avif);base64,[a-zA-Z0-9+/]+=*$/.test(data);
    for(const b of raw.branchImages?.[m.id]||[]){
      if(valid(b.data)&&typeof b.query==='string'&&!media.bindings.some(v=>v.key===JSON.stringify(b.query)))
        media.bindings.push({key:JSON.stringify(b.query),images:[{src:b.data,alt:b.query}]});
    }
    m.interaction.observed.icons=(raw.siteIcons?.[m.id]||[]).filter(i=>i&&typeof i.label==='string'&&Array.isArray(i.refs))
      .map(i=>valid(i.data)?i:{host:i.host,label:i.label,refs:i.refs});
    if(e.badges.length){
      const citations=archiveImageModel(byId.get(m.id)).citations;
      const icons=m.interaction.observed.icons;
      // A single host can supply several different labels and repeat them.
      if(citations.length===e.badges.length){
        const ordered=citations.map(({host,refs},i)=>{
          const found=icons.find(v=>v.host===host&&v.label===e.badges[i]&&refs.every(r=>v.refs.includes(r)));
          return found&&{...found,refs};
        });
        if(ordered.every(Boolean))m.interaction.observed.icons=ordered;
      }
    }
    if(m.role==='assistant'&&!m.projection.fallback&&['text','multimodal_text'].includes(m.type))
      Object.assign(m,updateMessage(m,{}));
    if(m.media?.length)m.source=m.details.content.parts?.filter(v=>typeof v==='string').join('\n\n')||'';
    recoverInterrupted(m,byId.get(m.id),raw.snapshots?.[m.id])
    if(m.projection.fallback&&raw.snapshots?.[m.id]?.text?.trim())m.fallbackText=raw.snapshots[m.id].text;
  }
  return data;
}

