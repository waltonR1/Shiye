function archiveHistory(id,skip=new Set()){
  const pages=[],errors=new Set(),byBefore=new Map(),visible=new Set(),slots=new Map(),controls=new Set();
  const records=new Map(),attachments=[],controlCounts=new Map();
  function candidates(key,items){
    // A refreshed preview URL may refer to the same bytes on later passes.
    // Preserve multiple declared slots and all distinct images.
    const result=[];
    for(const img of items){
      if(slots.get(key)?.length===1&&img.data&&result.some(old=>
        old.data===img.data&&old.alt===img.alt&&old.width===img.width&&old.height===img.height))continue;
      result.push(img);
    }
    return result;
  }
  const actions=new Map();
  function actionGap(id,snapshot){
    const expected=actions.get(id)
    if(!expected)return false
    const labels=snapshot?.styles||[]
    return Object.entries(expected).some(([tag,n])=>labels.filter(c=>c.component===tag).length<n)
  }
  function missingControls(snapshots,includeActions=false){
    const ids=includeActions?new Set([...controls,...actions.keys()]):controls
    return [...ids].filter(id=>{
      if(includeActions&&actionGap(id,snapshots.get(id)))return true
      if(!controls.has(id))return false
      const actual=snapshots.get(id)?.controls||[];
      return !actual.length||Object.entries(controlCounts.get(id)).some(([role,n])=>
        actual.filter(c=>c.role===role||c.type===role).length<n);
    });
  }
  // Skip a second traversal only for literal, readable response actions.
  // The viewer independently verifies the full projection before accepting it.
  function networkChoice(key,snap){
    const expected=actions.get(key),m=records.get(key)
    if(snap&&(!snap.text?.trim()||!snap.dom)||!expected||!actionGap(key,snap)||m?.status!=='finished_successfully')return false
    const src=m.content.parts.filter(p=>typeof p==='string').join('\n')
    const cards=[...src.matchAll(/<(pressable|button)\b[^<]*?onClick\s*=\s*\{\(\)\s*=>\s*GenUI\.issueNewTurn\(\s*"[^"\n]+"\s*\)\s*\}[^<>]*>([\s\S]*?)<\/\1>/gi)]
    if(!cards.length||cards.some(c=>!c[2].replace(/<[^>]*>|[\s*]/g,'')||/[{}]/.test(c[2].replace(/=\{\d+\}/g,''))))return false
    if(Object.entries(expected).some(([tag,n])=>cards.filter(c=>c[1].toLowerCase()===tag).length!==n))return false
    for(const tag of ['radio-group','radio','checkbox','input','textarea','select','segmented-control','slider']){
      const count=(src.match(new RegExp('<'+tag+'(?=\\\\s|/?>)','gi'))||[]).length
      if(count>(snap?.styles||[]).filter(x=>x.component===tag).length)return false
    }
    return true
  }
  function repairPlan(a,snaps,icons,files){
    const hard=new Set(missingControls(snaps)),network=[],todo=new Set([...a.missingSnapshots,...Object.keys(a.missing)])
    for(const key of a.missingControls){
      if(snaps.has(key)&&!hard.has(key)&&networkChoice(key,snaps.get(key)))network.push(key)
      else todo.add(key)
    }
    for(const [key,s] of snaps){
      const group=icons[key]||[]
      if(group.some(i=>!i.data)||(!group.length&&s.styles?.some(x=>x.component==='favicon')))todo.add(key)
    }
    for(const f of files)if(!(f.readCount>=2)&&['missing','unconfirmed','failed','unmounted'].includes(f.status))todo.add(f.messageId)
    return {todo:a.network.visibleIds.filter(key=>todo.has(key)),network}
  }
  // A network-only message is not a DOM snapshot. Recompute this allowlist
  // independently at import. Unknown widgets and any mutable state need DOM.
  const readable=new Set();
  function staticText(m){
    const meta=m.metadata||{},parts=m.content.parts;
    if(m.status!=='finished_successfully'||m.content.content_type!=='text'||
       !Array.isArray(parts)||parts.length!==1||typeof parts[0]!=='string'||!parts[0].trim()||
       meta.attachments?.length||meta.genui_components?.length||meta.content_references?.length||
       meta.citations?.length||meta.files?.length||slots.has(m.id)||controls.has(m.id))return false;
    const s=parts[0];
    if(/sandbox:|!\[|【|[\uE000-\uF8FF]|https?:|data:image|file-service:/i.test(s))return false;
    if(!s.includes('<'))return true;
    if(m.author.role!=='assistant'||!actions.has(m.id))return false;
    const n=actions.get(m.id).pressable;
    if(!n||(s.match(/<pressable\b/g)||[]).length!==n)return false;
    const tags=[...s.matchAll(/<\/?([\w-]+)/g)];
    if(tags.some(([,tag])=>! /^(?:pressable|box|card|caption|title|text|badge|icon|spacer|row|divider|grid|grid-item|list|list-item)$/.test(tag)))return false;
    const rest=s.replace(/onClick\s*=\s*\{\(\)\s*=>\s*GenUI\.issueNewTurn\(\s*"[^"\n]+"\s*\)\s*\}/g,'');
    return !/GenUI|useState|on[A-Z]\w*\s*=|checked|selected|aria-|\.map\(|\{(?!\d+\})/.test(rest)&&
      networkChoice(m.id);
  }
  function add(p){
    if(p.id!==id||p.conversation_id&&p.conversation_id!==id||!Array.isArray(p.messages)||!p.page_info)return;
    const info=p.page_info, key=p.before||null;
    if(!p.messages.length||p.messages.some(m=>typeof m?.id!=='string'||!m.id||!m.author||!m.content)||
      info.start_cursor!==p.messages[0]?.id||info.end_cursor!==p.messages.at(-1)?.id||
      typeof info.has_previous_page!=='boolean'||typeof info.has_next_page!=='boolean'){
      errors.add('无法校验分页边界');return;
    }
    if(byBefore.has(key)){
      const old=byBefore.get(key);
      if(JSON.stringify(old.messages.map(m=>[m.id,m.content]))===JSON.stringify(p.messages.map(m=>[m.id,m.content]))&&
        JSON.stringify(old.page_info)===JSON.stringify(info))return;
      errors.add('同一游标返回不同内容');
    }
    pages.push(p);byBefore.set(key,p);
    for(const m of p.messages){
      if(records.has(m.id))errors.add('跨页重复 ID '+m.id);
      records.set(m.id,m);
      if(skip.has(m.id))continue;
      const role=m.author.role;
      if(m.metadata?.attachments?.length)attachments.push({id:m.id,items:m.metadata.attachments});
      if(m.metadata?.is_visually_hidden_from_conversation||!(role==='user'||role==='assistant'&& !['thoughts','reasoning_recap'].includes(m.content.content_type)&&
        (!m.channel||m.channel==='final')&&(!m.recipient||m.recipient==='all')))continue;
      visible.add(m.id);
      const list=[];
      for(const part of m.content.parts||[]){
        if(part?.content_type==='image_asset_pointer')list.push({pointer:part.asset_pointer});
        if(typeof part!=='string'||role!=='assistant')continue;
        // Count static actions, not unrelated buttons, and never execute handlers.
        for(const match of part.matchAll(/<(pressable|button)\b(?:(?!<\/?(?:pressable|button)\b)[\s\S])*?\bonClick\s*=\s*\{[^{}]*?GenUI\.issueNewTurn\s*\(/gi)){
          const tag=match[1].toLowerCase(),counts=actions.get(m.id)||{}
          counts[tag]=(counts[tag]||0)+1
          actions.set(m.id,counts)
        }
        if(/<(?:RadioGroup|Checkbox|Button|Choice|Select|Slider|SegmentedControl|Radio|Switch)\b/i.test(part)){
          controls.add(m.id);
          const counts=controlCounts.get(m.id)||{radio:0,checkbox:0};
          for(const tag of part.matchAll(/<(radio|checkbox)(?=\s|>)/gi))counts[tag[1].toLowerCase()]++;
          controlCounts.set(m.id,counts);
        }
        for(const tag of part.matchAll(/<AsyncImage(Group)?\b[^>]*>/gi)){
          const q=tag[0].match(/\bquery\s*=\s*(?:"([^"]*)"|'([^']*)'|\{(\[[\s\S]*?\])\})/);
          try{
            const values=q?.[3]?JSON.parse(q[3]):[q?.[1]??q?.[2]];
            if(!values.length||values.some(v=>typeof v!=='string'))throw Error();
            for(const query of values)list.push({query,group:!!tag[1]});
          }catch{list.push({unknown:true});}
        }
      }
      if(list.length)slots.set(m.id,list);
      if(staticText(m))readable.add(m.id);
    }
  }
  function check(){
    const chain=[],visited=new Set();
    let cursor=null,oldest=false;
    while(byBefore.has(cursor)){
      if(visited.has(cursor)){errors.add('游标循环');break;}
      visited.add(cursor);
      const p=byBefore.get(cursor);
      if(p.page_info.has_next_page!==(cursor!==null))errors.add('分页方向异常');
      chain.unshift(p);
      if(!p.page_info.has_previous_page){oldest=true;break;}
      cursor=p.page_info.start_cursor;
    }
    const ids=chain.flatMap(p=>p.messages.map(m=>m.id));
    return {complete:oldest&&chain.length===pages.length&&!errors.size,oldest,
      missingBefore:oldest?undefined:cursor,errors:[...errors],orderedIds:ids,
      visibleIds:ids.filter(i=>visible.has(i)),records:records.size,unlinked:pages.length-chain.length};
  }
  return {readable,pages,add,check,repairPlan,visible,slots,controls,controlCounts,missingControls,actionGap,actionCounts:id=>actions.get(id),candidates,attachments,errors};
}
if(typeof module!=='undefined')module.exports=archiveHistory;
globalThis.archiveHistory=archiveHistory;
