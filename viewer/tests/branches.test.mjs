import test from 'node:test'
import assert from 'node:assert/strict'
import {loadArchive} from '../src/archive/archive-model.mjs'
import {combine,findBase,messageTree} from '../src/archive/branches.mts'

const snapshot={dom:'<p>test</p>',controls:[],positions:[],styles:[]}
function fields(ids){
 return {conversationId:'test',completion:{state:'coverage-only'},images:{},siteIcons:{},branchImages:{},files:[],
  saved:0,iconsSaved:0,extraSaved:0,network:{orderedIds:ids,visibleIds:ids,complete:true},
  snapshots:Object.fromEntries(ids.map(id=>[id,snapshot]))}
}
function row(id){
 return {id,author:{role:'user'},content:{content_type:'text',parts:[id]},status:'finished_successfully',metadata:{}}
}
function full(...ids){
 return loadArchive({...fields(ids),version:3,pages:[{id:'test',title:'test',before:null,messages:ids.map(row),
  page_info:{start_cursor:ids[0],end_cursor:ids.at(-1),has_previous_page:false,has_next_page:false}}]})
}
async function delta(base,id){
 const next=await archiveCheckpoint.build(base.id,[row(id)],[id],base.point)
 return {...fields([id]),version:4,kind:'archive-delta-v1',records:[row(id)],baseKey:base.point.key,nextKey:next.key}
}
const list=d=>d.messages.map(m=>m.id)
test('forked checkpoints retain both deltas and continue either path',async()=>{
 const start=await full('a')
 const left=await delta(start,'b'),right=await delta(start,'c')
 const first=combine(start,await loadArchive(left,start))
 assert.equal(first.bases[0].point.records.length,0)
 const second=combine(first,await loadArchive(right,findBase(first,start.point.key)))
 const old=findBase(second,left.nextKey)
 assert.deepEqual(list(old),['a','b'])
 const third=combine(second,await loadArchive(await delta(old,'d'),old))
 const tree=messageTree(third)
 assert.deepEqual(tree.leaves.sort(),['c','d'])
 assert.deepEqual(tree.path(new Map(),'c').map(m=>m.id),['a','c'])
 assert.deepEqual(list(third),['a','b','d'])
 assert.deepEqual(list(findBase(third,start.point.key)),['a'])
 await assert.rejects(loadArchive({...right,nextKey:'invalid'},start))
})
test('a shorter fork survives reimport, conflicting messages and reconvergence are rejected',async()=>{
 const a=await full('a','b','c'),b=await full('a','x')
 const merged=combine(a,b)
 assert.deepEqual(merged.hidden.map(m=>m.id),['b','c'])
 assert.deepEqual(messageTree(combine(merged,b)).leaves.sort(),['c','x'])
 const invalid=await full('a','y','c')
 assert.throws(()=>combine(merged,invalid))
 const conflict=structuredClone(b)
 conflict.messages[0].source='changed'
 assert.throws(()=>combine(merged,conflict))
})
test('nested edits remember child choices independently and reject missing parent or cycle',()=>{
 const data={platform:'deepseek',messages:[{id:'a'},{id:'b',deepseek:{parent:'a'}},{id:'c',deepseek:{parent:'b'}}],
 hidden:[{id:'d',deepseek:{parent:'b'}},{id:'e',deepseek:{parent:'a'}}]}
 const g=messageTree(data),state=new Map()
 g.path(state,'d');g.path(state,'e')
 assert.equal(g.path(state,'b').at(-1).id,'d')
 data.hidden[0].deepseek.parent='missing'
 assert.throws(()=>messageTree(data))
 data.hidden[0].deepseek.parent='d'
 assert.throws(()=>messageTree(data))
})
test('version responses keep identical text, checkpoint and current continuation separate',async()=>{
 const ids=['q','a','follow']
 const answer=id=>({...row(id),author:{role:'assistant'},content:{content_type:'text',parts:['**identical**']}})
 const raw={...fields(ids),version:3,pages:[{id:'test',title:'test',before:null,messages:[
   {...row('q'),metadata:{has_versions:true,branching_from_conversation_id:'parent'}},answer('a'),row('follow')],
   page_info:{start_cursor:'q',end_cursor:'follow',has_previous_page:false,has_next_page:false}}]}
 const plain=await loadArchive(raw)
 raw.versionHistory={groups:[{anchor:'q',versions:['first','second'].map(id=>[row('q'),{...row('sys'),author:{role:'system'}},answer(id)])}],issues:[]}
 const versions=await loadArchive(raw)
 assert.equal(versions.health.origin.id,'parent')
 assert.equal(versions.point.key,plain.point.key)
 assert.equal(versions.hidden.length,2)
 assert.match(versions.hidden[0].blocks[0].html,/strong/)
 const d=combine(plain,versions)
 assert.deepEqual(messageTree(d).siblings('a'),['first','second','a'])
 const base=findBase(d,d.point.key)
 const updated=combine(d,await loadArchive(await delta(base,'more'),base))
 const tree=messageTree(updated)
 assert.deepEqual(tree.path(new Map(),'second').map(m=>m.id),['q','second'])
 assert.deepEqual(tree.path(new Map()).map(m=>m.id),[...ids,'more'])
 assert.equal(updated.health.origin.id,'parent')
 const longer=combine(plain,await loadArchive(await delta(plain,'more'),plain))
 const restored=combine(longer,versions)
 assert.deepEqual(list(restored),list(longer))
 assert.equal(messageTree(restored).leaves.length,3)
 raw.versionHistory.groups[0].versions[0][0]=row('wrong')
 const partial=await loadArchive(raw)
 assert.equal(partial.health.versionGaps,1)
 assert.deepEqual(partial.hidden.map(m=>m.id),['second'])
})
