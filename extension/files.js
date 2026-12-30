// Keep this module usable in the offline importer and the MV3 isolated world.
function archiveFiles(messages){
  const files=new Map();
  for(const m of messages){
    const meta=m.metadata||{};
    const refs=[...(meta.content_references||[]).filter(r=>r?.type==='file'),...(meta.attachments||[])];
    for(const r of refs){
      if(!r?.id||typeof r.name!=='string'||!r.name||/[\\/\0]/.test(r.name))continue;
      const key=JSON.stringify([m.id,r.id]);
      const upload=m.author?.role==='user'&&Number.isSafeInteger(r.size)&&r.size>0;
      files.set(key,{messageId:m.id,library:r.library_file_id,fileId:r.id,name:r.name,status:'missing',
        ...(upload?{upload:true,expectedSize:r.size,mime:r.mime_type}:{})});
    }
    for(const part of m.content?.parts||[]){
      if(typeof part!=='string')continue;
      for(const [,path] of part.matchAll(/\]\(sandbox:(\/[^)\n]+)\)/g)){
        let name=path.split('/').pop();
        try{name=decodeURIComponent(name)}catch{}
        if(!name||refs.some(r=>r.name===name)||/[\\/\0]/.test(name))continue;
        files.set(JSON.stringify([m.id,path]),{messageId:m.id,fileId:'sandbox:'+path,name,status:'missing'});
      }
    }
  }
  return [...files.values()];
}
function sensitiveAttachment(binary){
  return /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|Bearer\s+[\w.~-]{24,}|(?:accessToken|sessionToken|refresh_token|__Secure-next-auth\.session-token)[^\w]{1,20}[\w.-]{24,}/i.test(binary);
}
globalThis.sensitiveAttachment=sensitiveAttachment;
if(typeof module!=='undefined')module.exports=archiveFiles;
globalThis.archiveFiles=archiveFiles;
