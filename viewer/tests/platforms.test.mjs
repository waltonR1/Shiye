import test from 'node:test'
import assert from 'node:assert/strict'
import {createRegistry,inspectArchive,loadArchive,storageKey,validKey} from '../src/archive/archive-model.mjs'
import {chatgpt} from '../src/adapters/chatgpt-adapter.mjs'

const {resolve,accepts}=globalThis.shiyePlatforms
const user={id:'msg',author:{role:'user'},content:{content_type:'text',parts:['**hello**']},metadata:{parent_id:'hidden'},status:'finished_successfully'}
const hidden={...user,id:'hidden',author:{role:'system'},metadata:{}}
const legacy={conversation:{id:'sample',title:'Test'},messages:[user],records:[hidden,user]}

test('capture allowlist covers regular and project chats, never grants another origin',()=>{
  for(const url of ['https://chatgpt.com/c/sample','https://chatgpt.com/g/demo/c/sample/?x=1']){
    assert.equal(resolve(url).id,'sample')
    const sender={url,tab:{id:1},frameId:0,origin:'https://chatgpt.com'}
    assert(accepts(sender,'sample'))
    assert(!accepts(sender,'wrong'))
    assert(!accepts({...sender,frameId:1},'sample'))
    assert(!accepts({...sender,origin:'https://example.org'},'sample'))
  }
  for(const url of ['https://chatgpt.com','https://chatgpt.com.example.org/c/sample',
    'https://claude.ai/chat/sample','https://gemini.google.com/app/sample','https://chat.deepseek.com/a/chat/s/',
    'http://chatgpt.com/c/sample','https://chatgpt.com/z/c/sample','https://user@chatgpt.com/c/sample','bad url'])
    assert.equal(resolve(url),undefined)
})
test('legacy and explicitly tagged archives preserve identity, message order and parentage',async()=>{
  const data=await loadArchive(legacy)
  assert.equal(data.id,'sample')
  assert.equal(data.platform,'chatgpt')
  assert.equal(data.modelVersion,1)
  assert.deepEqual(data.records.map(r=>[r.id,r.visible]),[['hidden',false],['msg',true]])
  assert.equal(data.records[1].parentId,'hidden')
  const mixed=await loadArchive({conversation:legacy.conversation,messages:[hidden,user]})
  assert.deepEqual(mixed.records,data.records)
  assert.deepEqual(mixed.messages.map(m=>m.id),['msg'])
  assert.equal(data.messages[0].source,'**hello**')
  assert.deepEqual(await loadArchive({...legacy,platform:'chatgpt',archiveVersion:1}),data)
  assert.equal(inspectArchive({kind:'archive-files-v1',conversationId:'sample',files:[]}).type,'files')
})
test('unknown platforms and incompatible models fail closed',async()=>{
  for(const r of [{platform:'unknown'},{archiveVersion:1},{platform:'chatgpt',archiveVersion:2},{platform:null}]){
    await assert.rejects(loadArchive({...legacy,...r}))
  }
  assert.throws(()=>createRegistry([chatgpt,chatgpt]))
  for(const id of ['../test','..','demo.sample','__proto__','a/b','a\\b',''])assert.throws(()=>storageKey('chatgpt',id))
})
test('a second adapter with unrelated payload shape gets independent storage and updates',async()=>{
  const dummy={
    id:'example',name:'Fixture',
    describe:r=>({type:r.append?'delta':'full',sourceId:r.thread}),
    decode:(r,meta,base)=>({id:meta.id,title:'Fixture',messages:[...(base?.messages||[]),
      {id:r.turn,role:'assistant',source:r.text,blocks:[]}]}),
    records:r=>[{id:r.turn,visible:true}]
  }
  const api=createRegistry([chatgpt,dummy])
  const one=await api.load(legacy)
  const r={archiveVersion:1,platform:'example',thread:'sample',turn:'msg',text:'hello'}
  const two=await api.load(r)
  assert.equal(two.id,'example.sample')
  assert(validKey(two.id))
  assert.notEqual(one.id,two.id)
  const next={...r,append:true,turn:'second'}
  await assert.rejects(api.load(next,one))
  await assert.rejects(api.load({...next,thread:'different'},two))
  const combined=await api.load(next,two)
  assert.deepEqual(combined.records.map(x=>x.id),['msg','second'])
  assert.equal(combined.messages.length,2)
  await assert.rejects(loadArchive(r))
})
