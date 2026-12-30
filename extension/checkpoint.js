// Shared by the isolated collector, the viewer and the local bundle builder.
globalThis.archiveCheckpoint=(()=>{
  async function hash(value){
    const bytes=new TextEncoder().encode(JSON.stringify(value));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  }
  const signature=m=>hash([m.id,m.author.role,m.author.name,m.channel,m.recipient,m.create_time,m.status,
    m.content,m.metadata?.parent_id,!!m.metadata?.is_visually_hidden_from_conversation,
    m.metadata?.attachments,m.metadata?.genui_components]);
  async function build(id,rows,visible,base){
    const records=[...(base?.records||[]),...await Promise.all(rows.map(async m=>[m.id,await signature(m)]))];
    const tail=[...(base?.tail||[]),...visible].slice(-2);
    return {id,records,tail,key:await hash([id,records,tail])};
  }
  async function match(base,net,pages){
    if(net.errors.length)throw Error('分页异常');
    if(net.unlinked||!net.orderedIds.length)return;
    const byId=new Map(pages.flatMap(p=>p.messages.map(m=>[m.id,m])));
    const rows=net.orderedIds.map(id=>byId.get(id)),old=new Map(base.records);
    const latest=pages.find(p=>!p.before);
    if(latest.current_node&&latest.current_node!==rows.at(-1).id)throw Error('末节点不一致');
    const start=base.records.findIndex(([id])=>id===rows[0].id);
    if(start<0){
      if(net.oldest||rows.some(m=>old.has(m.id)))throw Error('历史分支不一致');
      return;
    }
    const common=base.records.length-start;
    if(net.oldest!==(start===0)||common>rows.length||
      rows.slice(0,common).some((m,i)=>m.id!==base.records[start+i][0])||
      rows.slice(common).some(m=>old.has(m.id)))throw Error('历史顺序改变');
    if(!base.tail.every(id=>byId.has(id)))return;
    const hashes=await Promise.all(rows.slice(0,common).map(signature));
    if(hashes.some((v,i)=>v!==base.records[start+i][1]))throw Error('历史正文或元数据改变');
    const extra=rows.slice(common);
    if(extra.some(m=>m.status==='in_progress')||extra.length&&extra.at(-1).status!=='finished_successfully')
      throw Error('新消息尚未结束');
    return {extra,common,latest};
  }
  return {build,match};
})();