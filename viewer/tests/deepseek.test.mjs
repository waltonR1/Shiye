import test from 'node:test'
import assert from 'node:assert/strict'
import {loadArchive,inspectArchive} from '../src/archive/archive-model.mjs'
import {markdown,messageText} from '../src/render/markdown.mjs'
import {deepseek} from '../src/adapters/deepseek-adapter.mjs'
const ds=globalThis.shiyeDeepSeek
function turn(id,parent,text){
  return {message_id:id,parent_id:parent,role:id%2?'USER':'ASSISTANT',status:'FINISHED',inserted_at:123,
    fragments:[{type:id%2?'REQUEST':'RESPONSE',content:text}]}
}
function page(rows){
  return {chat_session:{id:'sample',title:'Example',current_message_id:rows.at(-1).message_id},chat_messages:rows}
}
const first=turn(1,null,'Question'),second=turn(2,1,'## Title\n\nAnswer [citation:1]')
test('DeepSeek routes, session validation and platform isolation',()=>{
  const {resolve,accepts}=globalThis.shiyePlatforms
  const origin='https://chat.deepseek.com',url=origin+'/a/chat/s/sample'
  assert.equal(resolve(url).id,'deepseek.sample')
  assert.equal(resolve('https://chatgpt.com/c/sample').id,'sample')
  assert(accepts({tab:{},frameId:0,origin,url},'deepseek.sample'))
  assert(!accepts({tab:{},frameId:0,origin,url},'sample'))
  for(const a of [origin,origin+'/a/chat/s/sample/test',origin+'.example.com/a/chat/s/sample','http://chat.deepseek.com/a/chat/s/sample'])assert(!resolve(a))
})
test('DeepSeek Markdown, thinking, offline references and attachment boundaries',async()=>{
  const a=structuredClone(first),b=structuredClone(second)
  a.fragments.push({type:'FILE',files:[{id:8,file_name:'sample.md',signed_path:'private-token'}]})
  b.fragments.unshift({type:'THINK',content:'analysis text'},{type:'SEARCH',results:[
    {title:'Source',cite_index:1,url:'https://example.org/path',snippet:'description'},
    {url:'javascript:alert(1)'},{url:'https://example.org/a?token=private-token'}]})
  b.fragments.push({type:'RESPONSE',content:'<script>unsafe()</script> ![image](https://example.org/img)'})
  const raw=await ds.pack(page([a,b]))
  assert(!JSON.stringify(raw).includes('private-token'))
  const data=await loadArchive(raw)
  assert.equal(data.id,'deepseek.sample')
  assert.equal(data.health.fileCount,1)
  assert.equal(data.messages[0].files[0].status,'missing')
  const m=data.messages[1]
  assert.match(m.blocks[0].html,/<h2>Title/)
  assert.doesNotMatch(m.blocks[0].html,/<script|<img/)
  assert.equal(m.deepseek.sources[1].url,undefined)
  assert.match(markdown(data).text,/\[citation:1\]/)
  assert.match(messageText(m),/analysis text/)
  assert.match(messageText(m),/description/)
  assert.throws(()=>inspectArchive({...raw,conversationId:'sample'}))
})
test('DeepSeek active path, hidden branches and rejected incomplete trees',async()=>{
  const raw=await ds.pack(page([first,second,turn(4,1,'alternate')]))
  const data=await loadArchive(raw)
  assert.deepEqual(data.messages.map(x=>x.id),['1','4'])
  assert.equal(data.records[1].visible,false)
  assert.equal(data.health.otherRecords,1)
  for(const rows of [[second],[first,first],[turn(1,2,'x'),second],[first,{...second,status:'WIP'}]]){
    await assert.rejects(ds.pack(page(rows)))
  }
  await assert.rejects(ds.pack({...page([first]),has_more:true}))
  await assert.rejects(ds.pack({...page([first]),cache_control:'MERGE'}))
})
test('DeepSeek linear append, replay, branch change and independent compaction',async()=>{
  const p=page([first,second]),raw=await ds.pack(p),base=await loadArchive(raw)
  assert.equal(await ds.pack(p,base.point),null)
  const updated=page([first,second,turn(3,2,'Question 2'),turn(4,3,'Answer 2')])
  const delta=await ds.pack(updated,base.point)
  assert.equal(delta.messages.length,2)
  const result=await loadArchive(delta,base)
  assert.equal(await loadArchive(delta,result),result)
  await assert.rejects(loadArchive({...delta,nextKey:'a'.repeat(64)},base))
  const merged=await loadArchive(deepseek.maintenance.extend(raw,delta))
  assert.deepEqual(merged.messages,result.messages)
  assert.deepEqual(merged.records,result.records)
  assert.equal(merged.point.key,result.point.key)
  const branch=await ds.pack(page([first,second,turn(4,1,'new')]),base.point)
  assert.equal(inspectArchive(branch).type,'full')
})

test('DeepSeek tool references retain source order, group duplicate links and preserve code',async()=>{
  const a={url:'https://example.org/a',title:'First'},b={url:'https://example.org/b',title:'Next'}
  const reply=turn(2,1,'answer [reference:0][reference:1][reference:2] '+String.fromCharCode(96)+'[reference:0]'+String.fromCharCode(96))
  reply.fragments[0].references=[{id:5,type:'TOOL_OPEN'},{id:3,type:'TOOL_SEARCH',urls:[a.url]},{id:5,type:'TOOL_OPEN'}]
  reply.fragments.unshift({id:3,type:'TOOL_SEARCH',content:'query',results:[a,a,b]},
    {id:5,type:'TOOL_OPEN',result:{...b,query_indexes:[1]}})
  const p=page([first,reply]),data=await loadArchive(await ds.pack(p)),m=data.messages[1]
  assert.deepEqual(ds.row(ds.row(reply)).fragments[1].result.query_indexes,[1])
  assert.equal(m.deepseek.sources.length,2)
  assert.equal(m.deepseek.unsupported.length,0)
  assert(m.source.startsWith('answer [citation:1][citation:2]'))
  assert.equal(m.blocks[0].html.match(/data-ds-ref/g).length,2)
  assert(m.blocks[0].html.includes('[reference:0]'))
  p.chat_session.title='Renamed'
  assert.equal((await ds.pack(p,data.point)).kind,'deepseek-full-v1')
  reply.fragments.at(-1).references=[]
  assert((await loadArchive(await ds.pack(p))).health.warning)
})

test('DeepSeek file integrity, same-name uploads, branch path and non-destructive replacement',async()=>{
  const {branchMessages,checkReplacement}=await import('../src/adapters/deepseek-adapter.mjs')
  const {createHash}=await import('node:crypto')
  function upload(id){
    const buf=Buffer.from('version-'+id)
    return {id,file_name:'same.txt',file_size:buf.length,signed_path:'private',
      asset:{status:'saved',size:buf.length,bytes:buf.toString('base64'),sha256:createHash('sha256').update(buf).digest('hex')}}
  }
  const u=turn(1,null,'Question')
  u.fragments.push({type:'FILE',files:[upload(1),upload(2)]})
  const p=page([u,second,turn(4,1,'alternate')])
  const pkg=await ds.pack(p),data=await loadArchive(pkg)
  assert(!JSON.stringify(pkg).includes('private'))
  assert.equal(data.health.saved,2)
  assert.notEqual(data.messages[0].files[0].sha256,data.messages[0].files[1].sha256)
  assert.deepEqual(branchMessages(data,'2').map(m=>m.id),['1','2'])
  assert.deepEqual(data.messages.map(m=>m.id),['1','4'])
  assert.throws(()=>branchMessages(data,'1'))
  p.chat_session.current_message_id=2
  const switched=await loadArchive(await ds.pack(p,data.point))
  checkReplacement(data,switched)
  assert.equal(switched.messages.at(-1).id,'2')
  const next=page([...p.chat_messages,turn(5,2,'Follow-up')])
  const merged=await loadArchive(await ds.pack(next,switched.point),switched)
  assert.deepEqual(branchMessages(merged,'4').map(m=>m.id),['1','4'])
  assert.throws(()=>checkReplacement(data,{...switched,hidden:[]}))
  delete u.fragments.at(-1).files[1].asset
  const missing=await loadArchive(await ds.pack(p))
  assert.throws(()=>checkReplacement(data,missing))
  pkg.messages[0].fragments[1].files[1].asset.sha256='0'.repeat(64)
  await assert.rejects(loadArchive(pkg))
})
