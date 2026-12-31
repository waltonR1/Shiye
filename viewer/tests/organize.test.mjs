import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {organize,equivalent,rebuild} from '../src/storage/organize.mjs'
import {mergeDelta} from '../src/storage/increment.mjs'

const hash=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex')
const settings=new Map()
globalThis.archiveSetting=async(k,v)=>v===undefined?settings.get(k):settings.set(k,v)

function memory(name){
  const files=new Map()
  function handle(key){
    return {kind:'file',name:key,getFile:async()=>new File([files.get(key)],key),
      createWritable:async()=>({write:async text=>files.set(key,text),close:async()=>{}})}
  }
  return {files,name,values:()=>Array.from(files.keys(),handle),isSameEntry:async d=>d.files===files,
    getFileHandle:async(key,{create}={})=>{
      if(!files.has(key)){
        if(!create)throw new DOMException('absent','NotFoundError')
        files.set(key,'')
      }
      return handle(key)
    },
    removeEntry:async key=>{assert(files.delete(key))},
    put(r){
      const text=JSON.stringify(r),key=(r.version===3?'capture-':'delta-')+hash(text)+'.json'
      files.set(key,text)
      return key
    },
    full(){return JSON.parse([...files].find(([k])=>k.startsWith('capture-'))[1])}}
}
function row(id){
  return {id,author:{role:'user',name:null},content:{content_type:'text',parts:['test '+id]},status:'finished_successfully',metadata:{},recipient:'all',channel:null}
}
const snapshot={dom:'<p>test</p>',text:'test',controls:[],positions:[],styles:[]}
const baseFields={completion:{state:'coverage-only'},images:{},siteIcons:{},branchImages:{},files:[],saved:0,iconsSaved:0,extraSaved:0}
function initial(){
  const id='fixture'
  return {...baseFields,conversationId:id,version:3,exportedAt:'2026-01-01',network:{orderedIds:['a'],visibleIds:['a'],complete:true},
    snapshots:{a:snapshot},pages:[{id,title:'Example',before:null,messages:[row('a')],page_info:{start_cursor:'a',end_cursor:'a',has_previous_page:false,has_next_page:false}}]}
}
async function delta(base,id){
  const records=[row(id)],next=await archiveCheckpoint.build(base.id,records,[id],base.point)
  return {...baseFields,version:4,kind:'archive-delta-v1',title:base.title,conversationId:base.id,exportedAt:'2027-01-01',
    baseKey:base.point.key,nextKey:next.key,records,network:{orderedIds:[id],visibleIds:[id]},snapshots:{[id]:snapshot}}
}
test('same content ignores capture time, protects different controls and resources',async()=>{
  const raw=initial(),dir=memory(raw.conversationId)
  dir.put(raw)
  const other={...raw,exportedAt:'2026-02-01',trace:[{}]}
  assert(await equivalent(dir,other))
  dir.put(other)
  assert.equal((await organize(dir)).remove,1)
  assert.equal(dir.files.size,2)
  assert.equal((await organize(dir,{apply:true})).remove,1)
  for(const change of [{snapshots:{a:{...snapshot,controls:[{checked:true}]}}},{images:{a:[{data:'one'}]}},{files:[{fileId:'other'}]}]){
    const altered={...raw,...change}
    assert(!await equivalent(dir,altered))
    const key=dir.put(altered)
    assert((await organize(dir,{apply:true})).issue)
    assert.equal(dir.files.size,2)
    dir.files.delete(key)
  }
})
test('threshold, interrupted retirement, repeated cleanup and next increment',async()=>{
  const raw=initial(),dir=memory(raw.conversationId)
  dir.put({...raw,trace:['x'.repeat(60000)]})
  let d=await rebuild(raw)
  for(let i=0;i<20;i++){
    const part=await delta(d,'m'+i)
    dir.put(part)
    d=await mergeDelta(d,part)
    if(i===18)assert.equal((await organize(dir,{automatic:true,point:d.point.key})).remove,0)
  }
  const review=await organize(dir,{automatic:true,point:d.point.key})
  assert.equal(review.issue,'')
  assert.equal(review.remove,21)
  const broken={...dir,removeEntry:async()=>{throw Error('interrupt')}}
  assert.match((await organize(broken,{apply:true})).issue,/interrupt/)
  assert.equal(dir.files.size,22)
  const retry=await organize(dir,{apply:true})
  assert.equal(retry.issue,'')
  assert.equal(dir.files.size,1)
  const after=await rebuild(dir.full())
  assert.equal(after.point.key,d.point.key)
  assert.equal(hash(after.messages),hash(d.messages))
  const next=await delta(after,'final')
  assert.equal((await mergeDelta(after,next)).messages.length,22)
})
test('conflicts, changed inventory and damage never retire sources',async()=>{
  const raw=initial(),dir=memory(raw.conversationId),data=await rebuild(raw)
  dir.put(raw);dir.put(await delta(data,'b'))
  const preview=await organize(dir)
  const conflict=dir.put(await delta(data,'c'))
  assert((await organize(dir,{apply:true,preview:preview.token})).issue)
  assert((await organize(dir,{apply:true})).issue)
  dir.files.set(conflict,'broken')
  assert((await organize(dir,{apply:true})).issue)
  assert.equal(dir.files.size,3)
})

test('failed write leaves all originals and the next pass can retry',async()=>{
  const raw=initial(),dir=memory(raw.conversationId),base=await rebuild(raw)
  dir.put(raw);dir.put(await delta(base,'next'))
  const keys=[...dir.files.keys()]
  const failing={...dir,async getFileHandle(key,options){
    const file=await dir.getFileHandle(key,options)
    return {...file,createWritable:async()=>{throw Error('quota')}}
  }}
  assert.match((await organize(failing,{apply:true})).issue,/quota/)
  assert(keys.every(key=>dir.files.has(key)))
  const preview=await organize(dir)
  assert.equal(preview.remove,2)
  const retry=await organize(dir,{apply:true,preview:preview.token})
  assert.equal(retry.issue,'')
  assert.equal(dir.files.size,1)
  assert.equal((await rebuild(dir.full())).messages.length,2)
})
test('a degraded recapture cannot replace an existing image',async()=>{
  const raw=initial(),dir=memory(raw.conversationId)
  const image={source:'image',data:'data:image/png;base64,AA=='}
  const rich={...raw,images:{a:[image]},saved:1}
  dir.put(rich)
  assert(await equivalent(dir,raw))
  assert(!await equivalent(dir,{...rich,images:{a:[{...image,data:'data:image/png;base64,AQ=='}]}}))
  dir.put({...raw,exportedAt:'2026-02-01'})
  const result=await organize(dir,{apply:true})
  assert(result.issue)
  assert.equal(dir.files.size,2)
})
test('automatic maintenance requires the current checkpoint and respects switches',async()=>{
  const raw=initial(),dir=memory(raw.conversationId),base=await rebuild(raw)
  dir.put(raw)
  const d=await delta(base,'new')
  d.trace=['x'.repeat(3000)]
  dir.put(d)
  const opts={automatic:true,apply:true,point:d.nextKey}
  assert.equal((await organize(dir,{...opts,compact:false})).remove,0)
  assert((await organize(dir,{...opts,point:d.baseKey})).issue)
  assert.equal(dir.files.size,2)
  assert.equal((await organize(dir,opts)).remove,2)
  assert.equal(dir.files.size,1)
})

function history(...ids){
  const versions=ids.map(id=>[row('a'),{...row(id),author:{role:'assistant'}}])
  return {groups:[{anchor:'a',versions}],issues:[]}
}
test('resolved history and exact subsets retire only after checking all local branch tips',async()=>{
  const dir=memory('fixture')
  const unresolved={...initial(),versionHistory:{groups:[],issues:[{anchor:'a',reason:'timeout'}]}}
  const partial={...initial(),versionHistory:history('one')}
  const complete={...initial(),versionHistory:history('two','one')}
  const base=await rebuild(complete)
  const opts={automatic:true,apply:true,point:base.point.key,branches:base.branches}
  dir.put(unresolved);dir.put(partial);dir.put(complete)
  assert.equal((await organize(dir,{...opts,branches:[...base.branches,'missing']})).remove,0)
  assert.equal((await organize(dir,{...opts,dedup:false})).remove,0)
  assert.equal(dir.files.size,3)
  assert.equal((await organize(dir,opts)).remove,2)
  assert.deepEqual(dir.full(),complete)
  assert(await equivalent(dir,partial))
  assert(await equivalent(dir,unresolved))
  const d=await delta(base,'append')
  d.trace=['x'.repeat(10000)]
  dir.put(d)
  const result=await organize(dir,{...opts,point:d.nextKey,branches:['append','one','two']})
  assert.equal(result.issue,'')
  assert.equal(result.remove,2)
  const fresh=await rebuild(dir.full())
  assert.deepEqual(fresh.hidden,base.hidden)
  assert.deepEqual(fresh.paths.slice(0,-1),base.paths.slice(0,-1))
  assert.equal(fresh.point.key,d.nextKey)
  assert.equal((await mergeDelta(fresh,await delta(fresh,'again'))).messages.length,3)
})
test('branch conflicts, unresolved anchors, exclusive files, images and controls block retirement',async()=>{
  const full={...initial(),versionHistory:history('one','two'),exportedAt:'2026-03-01'}
  const changed=history('one')
  changed.groups[0].versions[0][1].content.parts=['changed']
  for(const change of [
    {versionHistory:history('other')},{versionHistory:changed},
    {versionHistory:{groups:[],issues:[{anchor:'other'}]}},
    {files:[{messageId:'a',fileId:'other',name:'private.txt'}]},
    {branchImages:{a:[{data:'unique'}]}},
    {snapshots:{a:{...snapshot,controls:[{checked:true}]}}}
  ]){
    const old={...initial(),versionHistory:history('one'),...change}
    const dir=memory('fixture')
    dir.put(full)
    assert(!await equivalent(dir,old))
    dir.put(old)
    const result=await organize(dir,{apply:true,automatic:true,point:(await rebuild(full)).point.key})
    assert(result.issue)
    assert.equal(dir.files.size,2)
  }
})
