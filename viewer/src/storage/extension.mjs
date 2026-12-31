import {inspectArchive,validKey} from '../archive/archive-model.mjs'
import {organize,equivalent} from './organize.mjs'
import '../../../extension/local.js';

export const embedded=location.protocol==='chrome-extension:';
const mode={mode:'readwrite'};
const read=()=>archiveSetting('directory');
const allowed=async dir=>dir&&(await dir.queryPermission(mode))==='granted';
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
export async function directoryStatus(){
  const dir=await read();
  return !dir?'选择归档目录':await allowed(dir)?'已连接 · '+dir.name:'重新授权 · '+dir.name;
}
export async function chooseDirectory(change=false){
  let dir=change?null:await read();
  if(!dir){
    if(typeof window.showDirectoryPicker!=='function')
      throw Error('此浏览器不支持目录授权。请手动导出采集包并用「导入会话」打开。')
    try{dir=await window.showDirectoryPicker({...mode,id:'archive'})}
    catch(e){
      if(e.name==='AbortError')throw Error('已取消选择目录，原设置保持不变')
      if(e.name==='SecurityError'||e.name==='NotAllowedError')
        throw Error('浏览器未允许访问目录，请检查权限或手动导出采集包')
      throw e
    }
  }
  if(!await allowed(dir)&&await dir.requestPermission(mode)!=='granted')throw Error('目录未获得写入授权');
  await navigator.locks.request('shiye-personal',()=>archiveSetting('directory',dir));
}
export async function restore(importFiles,lookup,incremental=false){
  return navigator.locks.request('archive-apply',()=>restoreLocked(importFiles,lookup,incremental))
}
async function restoreLocked(importFiles,lookup,incremental){
  const dir=await read()
  if(!await allowed(dir))throw Error('请先授权归档目录')
  const errors=[]
  let count=0
  for await(const folder of dir.values()){
    if(folder.kind!=='directory'||!validKey(folder.name))continue
    try{
      const packages=[]
      if(incremental&&!await lookup(folder.name))continue
      for await(const f of folder.values()){
        if(incremental&&!f.name.startsWith('delta-'))continue
        if(f.kind!=='file'||!/^(capture|delta)-[a-f0-9]{64}\.json$/.test(f.name))continue
        try{
          const file=await f.getFile()
          if(!file.name.includes(await hash(await file.arrayBuffer())))throw Error('校验失败')
          const raw=JSON.parse(await file.text())
          const meta=inspectArchive(raw),full=meta.type==='full'
          if(meta.id!==folder.name||full!==f.name.startsWith('capture-'))throw Error('会话或文件类型不一致')
          if(!meta.recoverable)throw Error('缺少消息或控件')
          packages.push({file,full,t:Date.parse(meta.exportedAt)||0,n:meta.platform==='deepseek'?meta.orderedIds.length:meta.visibleIds.length,base:meta.baseKey,next:meta.nextKey,ids:meta.orderedIds})
        }catch(e){errors.push(f.name.slice(0,18)+'… '+e.message)}
      }
      if(!packages.length)continue
      let state=await lookup(folder.name),changed=false
      // A shorter path can contain unique turns. Replay sibling deltas too.
      const known=()=>new Set([state?.point?.key,...(state?.bases||[]).map(b=>b.point.key)])
      const full=packages.filter(p=>p.full).sort((a,b)=>a.t-b.t)
      const deltas=packages.filter(p=>!p.full).sort((a,b)=>a.t-b.t)
      async function apply(p){
        if(await importFiles([p.file],true,true)){
          changed=true;state=await lookup(folder.name)
        }else errors.push(p.file.name.slice(0,18)+'… 未合并，请核对原始包')
      }
      while(full.length||deltas.length){
        const keys=known()
        const i=deltas.findIndex(p=>keys.has(p.base)&&!keys.has(p.next))
        if(i>=0&&(!full.length||deltas[i].t<=full[0].t)){
          await apply(deltas.splice(i,1)[0]);continue
        }
        const p=full.shift()
        if(!p)break
        if(state?.digest===p.file.name||state?.seenFiles?.includes(p.file.name))continue
        await apply(p)
      }
      const keys=known(),records=new Set([state?.point,...(state?.bases||[]).map(b=>b.point)].flatMap(p=>p?.records?.map(r=>r[0])||[]))
      for(const p of deltas)if(!keys.has(p.next)&&!p.ids.every(id=>records.has(id)))errors.push(p.file.name.slice(0,18)+'… 缺少前序版本')
      if(changed)count++
    }catch(e){errors.push(folder.name.slice(0,8)+' '+e.message)}
  }
  return {count,errors}
}
export async function migrateState(){
  const old=await archiveSetting('legacy');
  if(!old)return '';
  const previous=await archiveSetting('migration');
  if(previous?.time===old.time)return '';
  const entries=old.entries.filter(([key])=>/^archive\.(active$|v2\/|demo\.v1\/|press\.v1\/)/.test(key));
  let skipped=0;
  for(const [key,value] of entries){
    const current=localStorage.getItem(key);
    if(current!==null&&current!==value){skipped++;continue}
    localStorage.setItem(key,value);
    if(localStorage.getItem(key)!==value)throw Error('本地状态未完整迁移');
  }
  const message=skipped?'有 '+skipped+' 项设置与旧版不同，已保留当前设置。':'';
  await archiveSetting('migration',{skipped,time:old.time});
  return message;
}
async function saveFile(root,pkg,dedup){
  if(!validKey(pkg.id))throw Error('非法会话编号');
  const text=pkg.parts.join('');
  const raw=JSON.parse(text);
  const meta=inspectArchive(raw)
  if(!['full','delta'].includes(meta.type)||meta.id!==pkg.id||await hash(new TextEncoder().encode(text))!==pkg.digest)throw Error('传输校验失败');
  const dir=await root.getDirectoryHandle(pkg.id,{create:true});
  if(dedup){
    const prior=await equivalent(dir,raw)
    if(prior)return {file:prior,raw,reused:true}
  }
  const name=(meta.type==='delta'?'delta-':'capture-')+pkg.digest+'.json';
  const handle=await dir.getFileHandle(name,{create:true});
  const prior=await handle.getFile();
  if(!prior.size){
    const stream=await handle.createWritable();
    try{await stream.write(text);await stream.close()}catch(e){await stream.abort().catch(()=>{});throw e}
  }
  const file=await handle.getFile();
  if(await hash(await file.arrayBuffer())!==pkg.digest)throw Error('文件回读校验失败，未覆盖已有数据');
  return {file,raw};
}
export function commit(point){
  return chrome.runtime.sendMessage({type:'archive-commit',point});
}
export function drain(importFiles,entries,status){
  return navigator.locks.request('archive-apply',async()=>{
    const ids=await archiveQueue('readonly',s=>s.getAllKeys());
    if(!ids.length)return;
    const dir=await read();
    if(!await allowed(dir)){status('有待保存的采集包，请授权目录');return 'permission'}
    const items=[];let failed=0;
    for(const id of ids){
      const p=await archiveQueue('readonly',s=>s.get(id));
      items.push({id,time:p.time||0});
    }
    for(const {id} of items.sort((a,b)=>a.time-b.time)){
      const pkg=await archiveQueue('readonly',s=>s.get(id));
      let file,reused
      const options=await preferences()
      try{({file,reused}=await saveFile(dir,pkg,options.dedup))}catch{failed++;continue}
      const ok=await importFiles([file],true);
      const data=await entries(pkg.id);
      if(ok&&data?.point){
        const result=await commit(data.point);
        if(!result?.ok)throw Error('采集位置尚未同步');
        status((reused?'已复用归档「':'已更新「')+data.title+'」'+(data.health?.warning?' · 有资源缺项，详见会话设置':''),true);
      }else status('已落盘，未合并，请核对缺项或历史版本');
      await archiveSetting('receipt/'+id,{saved:true,ok:!!ok,count:data?.n,warning:data?.health?.warning});
      await archiveQueue('readwrite',s=>s.delete(id));
      if(ok&&data?.point&&!(data.branches?.length>1)&&(options.dedup||options.compact)){
        try{
          const folder=await dir.getDirectoryHandle(pkg.id)
          const r=await organize(folder,{...options,automatic:true,apply:true,point:data.point.key})
          if(r.issue)status('已保存 · 归档整理待检查 · '+r.issue)
          else if(r.remove)status('已保存并整理归档 · 移除 '+r.remove+' 个旧包',true)
        }catch{status('已保存 · 请在本地数据中检查归档')}
      }
    }
    if(failed)throw Error(failed+' 个采集包写入失败，已保留待重试')
  });
}
export function listen(run,migrate){
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==chrome.runtime.id)return;
    if(m.type==='archive-migrate'){migrate();return}
    if(m.type!=='archive-drain')return;
    run().then(async reason=>reply(await archiveSetting('receipt/'+m.digest)||
      {pending:true,reason:reason||'busy'})).catch(e=>reply({pending:true,reason:e?.name==='NotAllowedError'?'permission':'write'}));
    return true;
  });
}

export async function loadProjects(apply){
  try{
    const dir=await read();
    if(!await allowed(dir))return;
    const file=await (await dir.getFileHandle('projects.json')).getFile();
    if(file.size>1024*1024)return;
    const {sources,projects,version}=JSON.parse(await file.text());
    if(version===1&&Array.isArray(projects))apply(sources,projects);
  }catch{/* The optional local index may not exist. */}
}

// Older libraries did not retain the snapshot text. Supplement only exact matches.
export async function legacyText(data){
  return legacyRows(data,data.messages.filter(m=>m.role==='assistant'&&!m.networkOnly&&!m.snapshotText&&!m.fallbackText),
    (raw,row)=>raw.snapshots?.[row.id]?.text?.trim()?raw.snapshots[row.id].text:null)
}
export function legacySources(data,needed){
  return legacyRows(data,needed,(raw,row)=>{
    const records=raw.records||raw.pages.slice().reverse().flatMap(p=>p.messages)
    return {row,records,snapshot:raw.snapshots?.[row.id]}
  })
}
async function legacyRows(data,rows,extract){
  const result=new Map()
  const needed=new Map(rows.map(m=>[m.id,m]))
  if((data.platform??'chatgpt')!=='chatgpt'||!embedded||!needed.size||!validKey(data.id))return result
  try{
    const root=await read()
    if(!await allowed(root))return result
    const folder=await root.getDirectoryHandle(data.id)
    const files=[]
    for await(const f of folder.values()){
      if(f.kind==='file'&&/^(capture|delta)-[a-f0-9]{64}\.json$/.test(f.name))files.push(await f.getFile())
    }
    for(const file of files.sort((a,b)=>Number(b.name===data.health?.digest)-Number(a.name===data.health?.digest)||b.lastModified-a.lastModified)){
      try{
        if(!file.name.includes(await hash(await file.arrayBuffer())))continue
        const raw=JSON.parse(await file.text())
        if(inspectArchive(raw).id!==data.id)continue
        for(const row of raw.records||raw.pages.flatMap(p=>p.messages)){
          const m=needed.get(row.id)
          if(m&&row.author?.role===m.role&&
              JSON.stringify(m.details?.content)===JSON.stringify(row.content)){
            const value=extract(raw,row)
            if(value){result.set(row.id,value);needed.delete(row.id)}
          }
        }
      }catch{continue}
      if(!needed.size)break
    }
  }catch{/* A disconnected archive still has the stored component tree. */}
  return result
}

export async function forgetPoint(id){
 const result=await chrome.runtime.sendMessage({type:'archive-forget',id})
 if(!result?.ok)throw Error('采集位置未清除')
}

export async function preferences(){
  return {dedup:true,compact:true,...await archiveSetting('organizeOptions')}
}
export async function setPreferences(value){
  return archiveSetting('organizeOptions',{dedup:!!value.dedup,compact:!!value.compact})
}
export async function manageArchive(preview){
  return navigator.locks.request('archive-apply',async()=>{
    const root=await read()
    if(!await allowed(root))throw Error('请重新授权归档目录')
    if(preview&&!await root.isSameEntry(preview.root))throw Error('目录已更换，请重新检查')
    const rows=[]
    for await(const dir of root.values()){
      if(dir.kind!=='directory'||!validKey(dir.name))continue
      const old=preview?.rows.find(r=>r.id===dir.name)
      if(preview&&!old?.remove)continue
      const row=await organize(dir,{apply:!!preview,preview:old?.token})
      if(row.count||row.issue)rows.push(row)
    }
    return {root,rows}
  })
}
