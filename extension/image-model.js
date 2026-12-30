// No network or DOM dependencies. Counts represent three different things:
// template references, rendered image positions, and stored resources.
function archiveImageModel(message){
  const meta=message.metadata?.genui_components||[];
  const source=(message.content?.parts||[]).filter(v=>typeof v==='string').join('\n');
  const tags=[...source.matchAll(/<AsyncImage\b[^>]*>/gi)];
  const singles=meta.filter(c=>c.type==='async_image');
  const inline=singles.flatMap((c,i)=>{
    if(tags.length!==singles.length)return [];
    const query=tags[i][0].match(/\bquery\s*=\s*["']([^"']+)["']/)?.[1];
    const urls=(c.safe_urls||[]).map(u=>u.url).filter(u=>/^https:\/\/images\.openai\.com\/static-rsc-\d+\/[\w-]+\?purpose=inline$/.test(u));
    return query&&urls.length===1?[{query,url:urls[0],source:urls[0].split('?')[0]}]:[];
  });
  const citations=meta.filter(c=>c.type==='cite').map(c=>{
    let host='';
    try{const u=new URL(c.safe_urls[0].url);if(u.protocol==='https:'&&/^[\w.-]+\.[a-z]+$/i.test(u.hostname))host=u.hostname}catch{}
    return {host,refs:(c.entities||[]).map(e=>e.ref).filter(Boolean)};
  });
  return {inline,citations};
}
function auditImagePositions(positions,images,templates,metadata=[]){
  const stored=images.filter(i=>i.data&&!i.error);
  const used=new Set(),missing=[],unavailable=[];
  for(const [index,pos] of positions.entries()){
    if(pos.unavailable){unavailable.push(index+1);continue}
    const candidates=stored.filter(i=>pos.source?i.source===pos.source:pos.alt&&pos.alt===i.alt);
    let match=candidates[0];
    if(!pos.source&&candidates.length>1){
      // Legacy DOM strips src. Only resolve duplicate captions when the full set
      // occurs once per position and its order is supported by component URLs.
      const urls=metadata.filter(c=>c.type==='async_image_group').flatMap(c=>(c.safe_urls||[]).map(u=>u.url.split('?')[0]));
      const indexes=candidates.map(i=>urls.indexOf(i.source));
      if(positions.filter(p=>p.alt===pos.alt).length!==candidates.length||indexes.some((v,i)=>v<0||i&&v<=indexes[i-1]))match=null;
      else match=candidates.find(i=>!used.has(i));
    }
    if(!match){missing.push(index+1);continue}
    used.add(match);
  }
  return {templates,positions:positions.length,resources:used.size,repeats:positions.length-missing.length-unavailable.length-used.size,missing,unavailable,unplaced:stored.length-used.size};
}
globalThis.archiveImageModel=archiveImageModel;
globalThis.auditImagePositions=auditImagePositions;
