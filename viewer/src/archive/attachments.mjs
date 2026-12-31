import '../../../extension/files.js';
const key=f=>JSON.stringify([f.messageId,f.fileId]);
export function bindFiles(messages,source,files=[]){
  const refs=globalThis.archiveFiles(source);
  const known=new Map(refs.map(f=>[key(f),f]));
  const byId=new Map(messages.map(m=>[m.id,m]));
  const seen=new Set();
  for(const file of files){
    const k=key(file),ref=known.get(k);
    if(!ref||ref.name!==file.name||seen.has(k))throw Error('附件关联缺失、重复或文件名不符');
    seen.add(k);
    if(file.status==='saved'){
      if(typeof file.bytes!=='string'||file.bytes.length>28e6||!Number.isSafeInteger(file.size)||file.size<=0||
        !/^[a-f0-9]{64}$/.test(file.sha256)||!(/^[\w+/]+={0,2}$/.test(file.bytes))||file.bytes.includes('_'))throw Error('附件格式异常');
      Object.assign(ref,{size:file.size,bytes:file.bytes,sha256:file.sha256,source:file.source==='local'?'local':'capture'});
    }
    ref.status=file.status;
  }
  for(const m of messages)m.files=[];
  for(const ref of refs)byId.get(ref.messageId)?.files.push(ref);
}
export function supplement(data,pkg){
  if(pkg.kind!=='archive-files-v1'||pkg.conversationId!==data.id||!pkg.files?.length)throw Error('附件包与会话不匹配');
  const messages=data.messages.map(m=>({...m}));
  const refs=messages.flatMap(m=>m.files||[]);
  const retained=refs.filter(f=>f.status==='saved'||!pkg.files.some(p=>key(p)===key(f)));
  const index=new Map(refs.map(f=>[key(f),f]));
  const updates=[];
  for(const f of pkg.files){
    const prior=index.get(key(f));
    if(!prior||prior.name!==f.name)throw Error('附件不属于当前消息');
    if(prior.status==='saved'){
      if(f.status==='saved'&&f.sha256!==prior.sha256)throw Error('同一附件出现不同内容，请核对版本');
    }else updates.push(f);
  }
  bindFiles(messages,messages.map(m=>({id:m.id,metadata:{attachments:(m.files||[]).map(f=>({name:f.name,id:f.fileId}))}})),[...retained,...updates]);
  return {...data,messages};
}
export async function verifiedBytes(f){
  const raw=Uint8Array.from(atob(f.bytes),c=>c.charCodeAt(0));
  if(!raw.length||raw.length!==f.size)throw Error('文件长度不符');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
  if(hash!==f.sha256)throw Error('文件校验失败');
  return raw;
}