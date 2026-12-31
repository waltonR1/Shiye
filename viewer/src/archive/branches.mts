import type {Conversation,Message,Checkpoint} from './archive-model.mjs'
import {retainResources} from './archive-model.mjs'

type SavedBase={prefix?:number,count?:number,health?:Conversation['health'],point:Checkpoint,ids:string[],records?:Conversation['records'],diagnostics?:unknown}
export type Branched=Conversation & {
  seenFiles?:string[],paths?:string[][], bases?:SavedBase[], diagnostics?:unknown
}
const all=(d:Conversation)=>[...d.messages,...d.hidden||[]]
const ids=(d:Conversation)=>d.messages.map(m=>m.id)
const check=(ok:unknown)=>{if(!ok)throw Error('分支关系不完整或同一消息内容冲突，已保留原会话')}
export function messageTree(d:Branched){
 const index=new Map(all(d).map(m=>[m.id,m]))
 check(index.size===all(d).length)
 const children=new Map<string,string[]>(),parent=new Map<string,string>()
 function link(id:string,p=''){
  check(id&&index.has(id)&&(!p||index.has(p)))
  if(parent.has(id)){check(parent.get(id)===p);return}
  parent.set(id,p)
  if(!children.has(p))children.set(p,[])
  children.get(p)!.push(id)
 }
 const main=ids(d)
 if(d.platform==='deepseek'){
  const order=new Map(d.point&&'records' in d.point?d.point.records.map(([id],i)=>[id,i]):[])
  const rows=[...index.values()]
  rows.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity))
  for(const m of rows)link(m.id,m.deepseek?.parent??'')
 }else{
  // These are consecutive visible turns on observed paths, not raw parent IDs.
  for(const path of d.paths||[main])path.forEach((id,i)=>link(id,path[i-1]))
 }
 const seen=new Set<string>(),stack=[...(children.get('')||[])]
 while(stack.length){
  const id=stack.pop()!
  check(!seen.has(id));seen.add(id)
  for(const child of children.get(id)||[])stack.push(child)
 }
 check(seen.size===index.size&&main.every((id,i)=>parent.get(id)===(main[i-1]||'')))
 const leaves=[...index.keys()].filter(id=>!children.has(id))
 const siblings=(id:string)=>children.get(parent.get(id)!)||[]
 const defaults=new Map(main.map((id,i)=>[main[i-1]||'',id]))
 function path(choices:Map<string,string>,target=''){
  const force=new Map<string,string>()
  if(target)check(index.has(target))
  for(let id=target;id;id=parent.get(id)!)force.set(parent.get(id)!,id)
  const list:Message[]=[]
  let p=''
  while(children.has(p)){
   const options=children.get(p)!
   const choice=force.get(p)||choices.get(p)
   const id:string=choice&&options.includes(choice)?choice:defaults.get(p)||options[0]
   if(options.length>1)choices.set(p,id)
   list.push(index.get(id)!)
   p=id
  }
  return list
 }
 return {leaves,siblings,path,main,index,parent}
}
export function selected(id:string){
 try{return new Map<string,string>(JSON.parse(localStorage.getItem('archive.branch.v1/'+id)||'[]'))}
 catch{return new Map<string,string>()}
}
export function findBase(d:Branched,key?:string):Branched{
 if(!key)return d
 if(d.point?.key===key){
  if(!d.hidden?.length||!('records' in d.point))return d
  const ids=new Set(d.point.records.map(([id])=>id))
  return {...d,hidden:d.hidden.filter(m=>ids.has(m.id))}
 }
 const saved=d.bases?.find(b=>b.point.key===key)
 if(!saved)return d
 const b=materialize(d,saved)
 const index=new Map(all(d).map(m=>[m.id,m]))
 const visible=new Set(b.ids)
 const messages=b.ids.map(id=>index.get(id)!)
 const hidden=b.point.records.filter(([id])=>!visible.has(id)&&index.has(id)).map(([id])=>index.get(id)!)
 return {...d,point:b.point,health:b.health,records:b.records,diagnostics:b.diagnostics,messages,hidden,paths:undefined,bases:undefined}
}
// For a linear history store only prefix lengths. Materialize a former
// checkpoint before switching to a path that no longer contains the prefix.
function materialize(d:Branched,b:SavedBase):SavedBase{
 if(!b.prefix)return b
 if(!d.point||!('records' in d.point))throw Error('历史检查点缺失')
 return {...b,prefix:undefined,ids:ids(d).slice(0,b.count),records:d.records?.slice(0,b.prefix),
   point:{...b.point,records:d.point.records.slice(0,b.prefix)}}
}
export function combine(previous:Branched,next:Branched):Branched{
 check(previous.id===next.id&&(previous.platform||'chatgpt')===next.platform)
 const prior=all(previous),current=all(next)
 const byId=new Map(current.map(m=>[m.id,m]))
 const ds=next.platform==='deepseek'
 const shared=prior.filter(m=>byId.has(m.id))
 check(shared.length||ds||previous.messages[0].role===next.messages[0].role)
 for(const m of shared){
  const n=byId.get(m.id)!
  check(n.role===m.role&&n.source===m.source&&JSON.stringify(m.details?.content)===JSON.stringify(n.details?.content))
  if(ds){
   check(n.deepseek?.parent===m.deepseek?.parent&&n.deepseek?.thought===m.deepseek?.thought)
   for(const f of m.files||[])if(f.status==='saved'){
    const ref=n.files?.find(x=>x.fileId===f.fileId&&x.name===f.name)
    check(ref&&(ref.status!=='saved'||ref.sha256===f.sha256||f.preview&&!ref.preview))
    if(ref&&ref.status!=='saved')Object.assign(ref,f)
   }
   if(m.media?.length&&!n.media?.length)n.media=m.media
  }else if(n.versionOnly&&!m.versionOnly)Object.assign(n,m,{versionOnly:false})
  else retainResources(next.platform,m,n)
 }
 const merged:Branched={...next,seenFiles:[...new Set([...previous.seenFiles||[],...next.seenFiles||[]])],hidden:[...next.hidden||[],...prior.filter(m=>!byId.has(m.id))]}
 if(!ds){
  const paths=[...previous.paths||[ids(previous)],...next.paths||[],ids(next)]
  merged.paths=paths.filter((a,i)=>!paths.some((b,j)=>i!==j&&(b.length>a.length||b.length===a.length&&j>i)&&a.every((id,k)=>b[k]===id)))
 }
 const tree=messageTree(merged)
 const currentId=next.messages.at(-1)!.id
 if(!ds&&!tree.leaves.includes(currentId)){
  // Replaying an older, shorter prefix must never make it the active tip.
  const bases=[...previous.bases||[]]
  if(previous.point&&next.point&&'records' in next.point&&'records' in previous.point){
   if(!bases.some(b=>b.point.key===next.point?.key)){
    bases.push({point:next.point,records:next.records,ids:ids(next),diagnostics:next.diagnostics,health:next.health})
   }
  }
  // A shorter snapshot may be the first one to supply historical replies.
  const keep=new Set(previous.messages.map(m=>m.id))
  const hidden=all(merged).filter(m=>!keep.has(m.id))
  const latest=previous.messages.at(-1)!.id
  return {...previous,bases,seenFiles:merged.seenFiles,paths:merged.paths,hidden,
    branches:[latest,...tree.leaves.filter(id=>id!==latest)]}
 }
 merged.branches=[currentId,...tree.leaves.filter(id=>id!==currentId)]
 const a=previous.point,b=next.point
 const extendsPath=a&&b&&'records' in a&&'records' in b&&
  a.records.every(([id,h],i)=>b.records[i]?.[0]===id&&b.records[i][1]===h)&&
  previous.messages.every((m,i)=>next.messages[i]?.id===m.id)
 const bases=(previous.bases||[]).map(item=>extendsPath?item:materialize(previous,item))
 if(previous.point&&'records' in previous.point&&previous.point.key!==next.point?.key&&!bases.some(b=>b.point.key===previous.point?.key)){
  const meta={diagnostics:previous.diagnostics,health:previous.health}
  bases.push(extendsPath?{...meta,prefix:previous.point.records.length,count:previous.messages.length,point:{...previous.point,records:[]},ids:[]}:
   {...meta,point:previous.point,records:previous.records,ids:ids(previous)})
 }
 merged.bases=bases.filter(b=>b.point.key!==next.point?.key)
 return merged
}
