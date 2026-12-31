import test from 'node:test'
import assert from 'node:assert/strict'
import {filename,markdown} from '../src/render/markdown.mjs'

const a={role:'assistant',type:'text',id:'a',snapshotText:'A. 方案一\nB. 方案二\n推荐 B，理由是成本较低。',blocks:[{component:{children:[{html:'<p>A. 方案一</p><p>B. 方案二</p><p>推荐 B，理由是成本较低。</p>'}]}}]}
const u={role:'user',id:'u',details:{content:{parts:['我选择 A。\n补充说明。']}}}
const data={id:'conv',schemaVersion:3,title:'项目',messages:[a,u]}
test('按合并顺序保留回答和推荐，排除本地值',()=>{
 const result=markdown({...data,messages:[{...a,source:'临时试选'},u,{...a,id:'a2',snapshotText:'下一题'}]})
 assert.equal(result.count,3)
 assert.equal(result.fallback,0)
 assert(!result.text.includes('临时试选'))
 assert(result.text.includes(a.snapshotText))
 assert(result.text.includes(u.details.content.parts[0]))
 assert(result.text.indexOf('我选择 A')<result.text.indexOf('下一题'))
 assert.throws(()=>markdown({...data,messages:[u,u]}))
})
test('旧库快照或转换，标明来源',()=>{
 const old={...data,messages:[{...a,snapshotText:undefined},u]}
 const result=markdown(old)
 assert.equal(result.fallback,1)
 assert(result.text.includes('A. 方案一\nB. 方案二\n推荐 B'))
 assert.equal(markdown(old,new Map([['a',a.snapshotText]])).text,markdown(data).text)
})
test('附件与非法文件名',()=>{
 const result=markdown({...data,messages:[{...u,details:{attachments:[{name:'example.pdf'}],content:{parts:[]}}}]})
 assert(result.text.includes('example.pdf'))
 assert.equal(filename('A/B:测试'),'A_B_测试.md')
 assert.equal(filename('CON'),'_CON.md')
})
import {messageText} from '../src/render/markdown.mjs'
import {updateMessage,applyStateAction} from '../src/render/project-conversation.mjs'
import history from '../../extension/history.js'
test('循环选项按展开后的值核验，保留零和未知',()=>{
 const parts=['<card><radio-group>{#each [0,2] as x}<radio value={String(x)}>{x}</radio>{/each}</radio-group></card>']
 for(const [value,expected] of [[0,'0'],['2','2'],[null,null],['invalid',null]]){
  const m={id:'m',details:{content:{content_type:'text',parts}},interaction:{observed:{radios:[value]}}}
  assert.equal(updateMessage(m,{}).blocks[0].component.children[0]._original,expected)
 }
})
test('截短快照不能遮蔽网络响应中的交互选项和推荐理由',()=>{
 const m={...a,snapshotText:'前文内容已保存',blocks:[{html:'前文内容已保存'},{component:{tag:'pressable',_localChoice:0,children:[{html:'方案乙'}]}},{html:'推荐理由在这里'}]}
 const result=markdown({...data,messages:[m]})
 assert.equal(result.fallback,1)
 assert.equal(result.text.split('前文内容已保存').length,2)
 assert.match(result.text,/方案乙[\s\S]*推荐理由在这里/)
 assert.match(messageText(m),/方案乙/)
 assert.equal(markdown({...data,messages:[{...m,snapshotText:'前文内容已保存 方案乙 推荐理由在这里'}]}).fallback,0)
})
test('无关按钮不能代替缺少的选项卡',()=>{
 const h=history('x'),snap={styles:[{component:'button'}],controls:[{role:'button'}]}
 h.add({id:'x',messages:[{id:'a',author:{role:'assistant'},content:{parts:['<pressable onClick={()=>GenUI.issueNewTurn("demo")}>选项</pressable>']}}],page_info:{start_cursor:'a',end_cursor:'a',has_previous_page:false,has_next_page:false}})
 assert.deepEqual(h.missingControls(new Map([['a',snap]]),true),['a'])
 snap.styles.push({component:'pressable'})
 assert.deepEqual(h.missingControls(new Map([['a',snap]]),true),[])
})

import {indexCapture,health} from '../src/storage/increment.mjs'
import {importConversation} from '../src/archive/import-capture.mjs'
test('仅缺页面动作时核对网络选项，保留缺项标识，不放过缺失控件或不可读选项',async()=>{
 const action='<pressable onClick={()=>GenUI.issueNewTurn("example")}>测试选项</pressable>'
 const testPack=async source=>{
  const m={id:'a',author:{role:'assistant'},status:'finished_successfully',content:{content_type:'text',parts:[source]}}
  const page={id:'c',before:null,messages:[m],page_info:{start_cursor:'a',end_cursor:'a',has_previous_page:false,has_next_page:false}}
  const raw={version:3,conversationId:'c',completion:{state:'partial'},network:{complete:true,orderedIds:['a'],visibleIds:['a']},pages:[page],
   snapshots:{a:{text:'前文',dom:'<p>前文</p>',styles:[],controls:[]}},missingControls:['a']}
  const data=await indexCapture(raw,importConversation(raw))
  assert.deepEqual(raw.missingControls,['a'])
  return {data,report:health(raw,data)}
 }
 const ok=await testPack(action)
 assert.ok(ok.data.point)
 assert.deepEqual(ok.report.optionMessages,['a'])
 assert.equal(ok.report.controls,false)
 assert.equal(ok.report.warning,true)
 for(const invalid of [action.replace('测试选项',''),action+'<checkbox>测试</checkbox>',action+'<textarea/>','无动作']){
  assert.equal((await testPack(invalid)).data.point,undefined)
 }
})

test('定向补扫保留真实缺项，原文只能替代可读的静态动作',()=>{
 const h=history('sample')
 const action='<pressable onClick={()=>GenUI.issueNewTurn("A")}>选项 A</pressable>'
 const messages=[action,action+'<textarea/>',action.replace('选项 A',''),action,'图片','附件','图标',action].map((source,i)=>({
  id:String(i),author:{role:'assistant'},content:{parts:[source]},status:i===7?'in_progress':'finished_successfully'
 }))
 h.add({id:'sample',messages,page_info:{start_cursor:'0',end_cursor:'7',has_previous_page:false,has_next_page:false}})
 const s=new Map(messages.slice(1).map(m=>[m.id,{text:'首段',dom:'<p>首段</p>',styles:[],controls:[]}]))
 const a={network:h.check(),missingSnapshots:['0'],missingControls:h.missingControls(s,true),missing:{4:{}}}
 const plan=h.repairPlan(a,s,{'6':[{data:null}]},[{messageId:'5',status:'unmounted'}])
 assert.deepEqual(plan,{todo:['0','1','2','4','5','6','7'],network:['3']})
 assert.ok(a.missingControls.includes('3'))
})

test('直读只接受已完成的静态文字和字面选项，导入端重新核对',async()=>{
 const action='<pressable onClick={()=>GenUI.issueNewTurn("A")}>选项 A</pressable>'
 const load=async (text,meta={},status='finished_successfully')=>{
  const m={id:'a',author:{role:'assistant'},status,metadata:meta,content:{content_type:'text',parts:[text]}}
  const page={id:'c',before:null,messages:[m],page_info:{start_cursor:'a',end_cursor:'a',has_previous_page:false,has_next_page:false}}
  const raw={version:3,conversationId:'c',completion:{state:'coverage-only'},network:{complete:true,orderedIds:['a'],visibleIds:['a']},pages:[page],
    snapshots:{},networkOnly:['a'],missingControls:[]}
  return indexCapture(raw,importConversation(raw))
 }
 for(const text of [action,'## 正文']){
  const data=await load(text)
  assert.ok(data.point)
  assert.equal(markdown(data).fallback,0)
  assert.ok(markdown(data).text.includes(text===action?'选项 A':'正文'))
 }
 for(const text of ['<checkbox/>','<textarea/>','<AsyncImage query="x"/>','![图](x)','<Unknown/>',action+'<slider/>',action.replace('选项 A','{value}')]){
  assert.ok(!(await load(text)).point)
 }
 assert.ok(!(await load('附件',{attachments:[{name:'a'}]})).point)
 assert.ok(!(await load('还在写',{},'in_progress')).point)
})

test('离线条件联动与逐行拆分只应用已识别的状态更新',()=>{
 const render=handler=>updateMessage({id:'m',details:{content:{content_type:'text',parts:[
  '{@body const [lines,setLines]=DIL.useState([])}\n{@body const [enabled,setEnabled]=DIL.useState(false)}\n<button onClick={'+handler+'}>应用</button>'
 ]}}},{}).blocks[0].component
 const button=render('v=>{const rows=v.split(/\\n/).map(x=>x.trim()).filter(Boolean);setLines(rows);if(rows.length>1)setEnabled(true)}')
 assert.deepEqual({...applyStateAction(button._action,{},' a \n\nb ')},{lines:['a','b'],enabled:true})
 assert.deepEqual({...applyStateAction(button._action,{},'a')},{lines:['a']})
 assert.equal(render('()=>GenUI.copy("本地副本")')._copyText,'本地副本')
 assert.equal(render('()=>GenUI.copy("内容");fetch("x")')._copyText,undefined)
 assert.equal(render('()=>{setEnabled(true);unknown()}')._action,undefined)
})
test('没有图标数据的来源保留名称，不渲染外部图片',()=>{
 const m={id:'m',details:{content:{content_type:'text',parts:['来源<Cite ref="r"/>']}},interaction:{observed:{icons:[{refs:['r'],label:'示例来源'}]}}}
 const html=updateMessage(m,{}).blocks[0].html
 assert.match(html,/示例来源/)
 assert.doesNotMatch(html,/<img/)
})

test('组件里的实体与周围文字共同解析 Markdown 并转义名称',()=>{
 const source='<box gap=1>\n  **<Entity value="A & B" category="software"/>**\n\n  简介\n</box>'
 const {blocks}=updateMessage({id:'m',details:{content:{content_type:'text',parts:[source]}}},{})
 const html=blocks[0].component.children[0].html
 assert.match(html,/<strong><span class="ds-entity">A &amp; B<\/span><\/strong>/)
 assert.match(html,/<p>简介<\/p>/)
 assert.doesNotMatch(html,/\*\*/)
})

test('半透明底色继承上层文字，实色背景按亮度选择文字',async()=>{
 const {foregroundOn,textInk}=await import('../src/render/contrast.mts')
 assert.equal(foregroundOn('#32649512'),null)
 assert.equal(foregroundOn('#000000ff'),'#ffffff')
 assert.equal(foregroundOn('#ffffff'),'#0d0d0d')
 assert.equal(textInk('currentColor'),'currentColor')
 assert.match(textInk('#ffbb44'),/^light-dark\(/)
})
test('权限表中的正反标记能区分',()=>{
 const source='| 项目 | 读 | 写 |\n|---|---|---|\n| 记录 | <icon name="check" color="success"/> | <icon name="x" color="secondary"/> |'
 const {blocks}=updateMessage({id:'m',details:{content:{content_type:'text',parts:[source]}}},{})
 assert.match(blocks[0].html,/✓[\s\S]*✕/)
 assert.doesNotMatch(blocks[0].html,/◆/)
})

test('可选字段按类别和字段名独立更新，拒绝保留键',async()=>{
 const {evaluateExpression}=await import('../src/render/dsl-evaluator.mjs')
 const edit=evaluateExpression('old=>({...old,[`${kind}:${key}`]:value})',{kind:'A',key:'x',value:'新值'})
 assert.deepEqual(edit({'B:x':'原值'}),{'A:x':'新值','B:x':'原值'})
 for(const key of ['constructor','prototype','__proto__',{}]){
   assert.throws(()=>evaluateExpression('({[key]:1})',{key}))
 }
})

test('仅在同一循环模板和同一查询下标注复用，不跨图位借用',()=>{
 const query='view'
 const source='{#each [1,2] as n}<AsyncImage query="view"/>{/each}\n<AsyncImage query="view"/>'
 const message={id:'m',details:{content:{content_type:'text',parts:[source]}},
   interaction:{observed:{images:[{key:JSON.stringify(query),images:[{src:'local'}]}]}}}
 const images=updateMessage(message,{}).blocks.map(b=>b.component).filter(Boolean)
 assert.equal(images.length,3)
 assert.equal(images[1]._sharedImage,true)
 assert.equal(images[2]._images[0],null)
})


import {resolveFileCitation,withArchivedFile} from '../src/render/file-citations.mjs'
import {projectConversation as projectCites,updateMessage as redrawCites} from '../src/render/project-conversation.mjs'
function fixture(text,parts=['[L4] alpha\n[L5] beta']){
 const state={refid:'r',file_name:'notes.md',file_id:'v2',file_action_payload:{input_pointer:{message_id:'tool'}}}
 const tool={id:'tool',author:{role:'tool'},content:{parts,content_type:'multimodal_text'}}
 const reply={id:'reply',author:{role:'assistant'},content:{parts:[text],content_type:'text'},
  metadata:{model_dil_v2:{appData:{opGenui:{componentResults:{one:{state}}}}}}}
 return {conversation:{id:'notes'},messages:[tool,reply]}
}
test('文件引用只显示指定行，刷新组件与导出保留文件名及范围',()=>{
 const conversation=projectCites(fixture('示例<FileCite ref="r" line_range_start={5} line_range_end={5}/>'))
 const m=conversation.messages[1]
 assert.deepEqual(m.fileCites[0].rows,[{number:5,text:'beta'}])
 assert.deepEqual(redrawCites(m,{}).fileCites,m.fileCites)
 assert.match(m.blocks[0].html,/ds-filecite/)
 assert.match(markdown(conversation).text,/notes\.md · 第 5 行/)
})
test('无法核实的引用只保留文件名与行号，代码示例保持原文',()=>{
 const tag='<FileCite ref="r" line_range_start={9} line_range_end={11}/>'
 const m=projectCites(fixture(tag+'\n\n'+String.fromCharCode(96)+tag+String.fromCharCode(96))).messages[1]
 assert.equal(m.fileCites.length,1)
 assert.equal(m.fileCites[0].name,'notes.md')
 assert.equal(m.fileCites[0].range,'第 9–11 行')
 assert.equal(m.fileCites[0].rows.length,0)
 assert.match(m.blocks[0].html,/&lt;FileCite/)
})
test('相同行号正文冲突不拼接，文件名作为纯文本',()=>{
 const raw=fixture('<FileCite ref="r"/>',['[L1] xx\n[L1] yy'])
 raw.messages[1].metadata.model_dil_v2.appData.opGenui.componentResults.one.state.file_name='<img onerror=alert(1)>'
 const m=projectCites(raw).messages[1]
 assert.equal(m.fileCites[0].rows.length,0)
 assert.doesNotMatch(m.blocks[0].html,/<img/)
})
test('附件按 ID、名称、摘要和正文一致性核实，拒绝同名不同版本',async()=>{
 const raw=fixture('test',[])
 const cite=resolveFileCitation(raw.messages[1],raw.messages,'r',{line_range_start:1,line_range_end:2})
 const text='a\nb',sha256=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(text))).toString('hex')
 const f={fileId:'v2',name:'notes.md',status:'saved',size:3,bytes:btoa(text),sha256}
 assert.equal((await withArchivedFile(cite,[{...f,fileId:'v1'}])).rows.length,0)
 assert.equal((await withArchivedFile(cite,[{...f,sha256:'invalid'}])).rows.length,0)
 assert.equal((await withArchivedFile(cite,[f])).rows.length,2)
})
test('旧版网页引用仅显示匹配的 HTTP 来源',()=>{
 const marker='\ue200genui\ue202{"citation":{"ref":"test"}}\ue201'
 const raw=fixture('参考'+marker)
 raw.messages[1].metadata.content_references=[{matched_text:marker,type:'grouped_webpages',items:[{url:'javascript:alert(1)'},{url:'https://example.org'}]}]
 const m=projectCites(raw).messages[1]
 assert.deepEqual(m.fileCites[0].links.map(s=>s.host),['example.org'])
 assert.doesNotMatch(m.blocks[0].html,/genui|javascript:/)
})

import {recoverInterrupted} from '../src/archive/import-capture.mjs'
test('仅恢复原站明确中断、结构与文字均有快照佐证的静态部分',()=>{
 const text='# 进度\n\n<card><row><title>任务</title><spacer/><caption>0 / 3</caption></row><box height={2}/>{#each ["abc","def'
 const raw=fixture(text)
 const row=raw.messages[1]
 const snap={text:'进度\n任务\n0 / 3',dom:['title','card','row','title','spacer','caption','box'].map(t=>'<div data-d-component="'+t+'"></div>').join('')}
 const m=projectCites(raw).messages[1]
 m.fallbackText=snap.text
 recoverInterrupted(m,row,snap)
 assert.equal(m.projection.fallback,true)
 row.metadata.finish_details={type:'interrupted',reason:'client_stopped'}
 for(const invalid of [{...snap,text:snap.text+'更多'}, {...snap,dom:snap.dom.replace('box','checkbox')}]){
  recoverInterrupted(m,row,invalid)
  assert.equal(m.projection.fallback,true)
  assert.equal(m.fallbackText,snap.text)
 }
 recoverInterrupted(m,row,snap)
 assert.equal(m.interruption,'client_stopped')
 assert.equal(m.projection.partial,true)
 assert.equal(m.fallbackText,undefined)
 assert.equal(m.blocks.at(-1).component.tag,'card')
 assert.equal(m.source,text)
 assert.equal(row.content.parts[0],text)
})
