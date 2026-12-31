import {deepseek} from '../adapters/deepseek-adapter.mjs'
import '../../../extension/platforms.js'
import {chatgpt} from '../adapters/chatgpt-adapter.mjs'

// Model version and provider payload versions are independent. Existing ChatGPT
// keys must remain stable in folders, checkpoints, projects and local overrides.
export const modelVersion=1
export const {validKey,key:storageKey}=globalThis.shiyePlatforms
export function createRegistry(adapters){
  const byId=new Map()
  for(const a of adapters){
    if(!a.name||![a.describe,a.decode,a.records].every(fn=>typeof fn==='function'))throw Error('平台适配器不完整')
    storageKey(a.id,'test')
    if(byId.has(a.id))throw Error('重复的平台适配器')
    byId.set(a.id,a)
  }
  function adapter(id){
    const a=byId.get(id)
    if(!a)throw Error('不支持此归档平台，原文件已保留')
    return a
  }
  function inspect(raw){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('请选择会话归档')
    if(raw.archiveVersion!==undefined&&raw.archiveVersion!==modelVersion)throw Error('不支持此归档模型版本')
    const platform=raw.platform===undefined&&raw.archiveVersion===undefined?'chatgpt':raw.platform
    const a=adapter(platform),meta=a.describe(raw)
    if(!['legacy','full','delta','files'].includes(meta.type))throw Error('归档类型无效')
    const id=storageKey(platform,meta.sourceId)
    return {...meta,id,platform,modelVersion}
  }
  async function load(raw,base){
    const meta=inspect(raw),a=adapter(meta.platform)
    const {platform,sourceId,id,type}=meta
    if(type==='delta'||type==='files'){
      if(!base||base.id!==id||(base.platform??'chatgpt')!==platform)throw Error('缺少同平台的基础会话')
      if(base.modelVersion!==undefined&&base.modelVersion!==modelVersion)throw Error('本地归档模型版本不兼容')
    }
    const result=await a.decode(raw,meta,base)
    if(base&&result===base)return base
    if(result.id!==id||!Array.isArray(result.messages)||!result.messages.length)throw Error('归档会话不匹配')
    const ids=new Set()
    for(const m of result.messages){
      if(!m.id||typeof m.id!=='string'||ids.has(m.id)||typeof m.role!=='string'||
        typeof m.source!=='string'||!Array.isArray(m.blocks))throw Error('消息模型异常或编号重复')
      ids.add(m.id)
    }
    // Keep relationships and hidden records without duplicating the provider payload.
    // A pre-v0.15 library may know only checkpoint IDs; do not invent missing parents.
    const prior=base?.records??base?.point?.records?.map(([id])=>({id,visible:ids.has(id)}))??[]
    const records=type==='files'?prior:[...(type==='delta'?prior:[]),...a.records(raw,meta)]
    if(new Set(records.map(r=>r.id)).size!==records.length)throw Error('原始消息编号重复')
    if(result.point&&(result.point.id!==id||records.length!==result.point.records.length||
      records.some((r,i)=>r.id!==result.point.records[i][0]||r.visible!==ids.has(r.id))))throw Error('记录索引与增量位置不符')
    return {...result,platform,sourceId,modelVersion,records}
  }
  return Object.freeze({inspect,load,adapter})
}
export const registry=createRegistry([chatgpt,deepseek])
export const inspectArchive=registry.inspect
export const loadArchive=registry.load
export function platformName(id){
  try{return registry.adapter(id??'chatgpt').name}catch{return '未知平台'}
}
export function retainResources(platform,old,next){
  registry.adapter(platform??'chatgpt').retainResources?.(old,next)
}
