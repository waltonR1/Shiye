<script setup lang="ts">
import {startPersonal,watchPersonal,flushPersonal,stateProblem,stateStatus} from './auto-personal'
import {savePersonal} from './personal'
import Picker from './Picker.vue'
import {computed, watch, nextTick, onMounted, onUnmounted, provide, ref, shallowRef} from 'vue';
import {zip} from './zip.mts'
import SearchDialog from './Search.vue'
import Shelf from './Shelf.vue';
import {localTitle,rememberSources,track,pauseReading,resume,layout} from './personal';
import {FileText, PanelLeftOpen, Plus, ArrowDown, X, Check, Search, Minus, PlusCircle, ChevronLeft, ChevronRight} from '@lucide/vue';
import DslNode from './DslNode.vue';
import {libraryStore} from './library';
import {markdown,filename} from './markdown.mjs';
import {forgetPoint,legacyText,legacySources,loadProjects,embedded,directoryStatus,chooseDirectory,restore,migrateState,commit,drain,listen} from './extension.mjs';
import {recoverInterrupted} from './import-capture.mjs';
import {branchMessages,checkReplacement} from './deepseek-adapter.mjs'
import {inspectArchive,loadArchive,retainResources,type ArchiveMeta,type Conversation,type Message,type DNode,type Block,type Citation} from './archive-model.mjs';
import {withArchivedFile} from './file-citations.mjs'
import {verifiedBytes,type Attachment} from './attachments.mjs';
import {applyStateAction,projectConversation,updateMessage} from './project-conversation.mjs';

function publish(data:Conversation){
  if(embedded){if(data.point)void commit(data.point);return}
  if(data.point)window.dispatchEvent(new CustomEvent('archive-commit',{detail:JSON.stringify(data.point)}));
}
type Entry = {ids?:string[],revision?:string,id:string;data:Conversation;featured?:boolean;file?:string};

const conversation = shallowRef<Conversation|null>(null);
const library = shallowRef<Entry[]>([]);
const active = ref('');
const showSidebar = ref(true);
const mobileSidebarOpen = ref(false);
const importError = ref('');
const importNote = ref('');
const importing = ref(false);
const conversationError = ref('');
const folder=ref('选择归档目录'),migration=ref(''),saving=ref(false),syncNote=ref('');
let noticeTimer:number|undefined;
function notifySync(text:string,temporary=false){
  window.clearTimeout(noticeTimer);
  syncNote.value=text;
  if(temporary)noticeTimer=window.setTimeout(()=>{syncNote.value=''},5000);
}
onUnmounted(()=>window.clearTimeout(noticeTimer));
async function receive(){
  try{
    folder.value=await directoryStatus();
    return await drain(importFiles,lookup,notifySync);
  }catch(e){notifySync('待重试 · '+(e instanceof Error?e.message:'目录不可写'));throw e}
}
async function connect(change=false,rescan=false){
  saving.value=true;
  try{
    if(!rescan)await chooseDirectory(change);
    folder.value=await directoryStatus();
    const restored=await startPersonal()
    if(restored)setTheme(localStorage.getItem('archive.theme')||'system')
    notifySync('正在检查归档目录…');
    await loadProjects(rememberSources);
    importError.value=''
    const {count,errors}=await restore(importFiles,lookup);
    if(errors.length)importError.value=errors.length+' 项未恢复 · '+errors.slice(0,3).join('；')
    notifySync(count?'已恢复或更新 '+count+' 个会话':'已检查归档目录',true);
    const last=localStorage.getItem('archive.active');
    if((restored||!active.value)&&library.value.length)await select(library.value.find(e=>e.id===last)?.id||library.value[0].id);
    if(!importing.value)await receive();
    await flushPersonal()
  }catch(e){notifySync(e instanceof Error?e.message:'未完成授权')}
  finally{saving.value=false}
}


const search=ref<InstanceType<typeof SearchDialog>>()
const start=ref(0),end=ref(0),busy=ref(false)
const branch=ref('')
const branchPath=shallowRef<Message[]|null>(null)
const branchChoices=computed(()=>(conversation.value?.branches||[]).map((value,i)=>({value,label:i?'分支 '+(i+1)+' · #'+value:'采集时 · #'+value})))
async function switchBranch(leaf:string){
 const entry=library.value.find(e=>e.id===active.value)
 if(!entry||busy.value||leaf===branch.value)return
 if(leaf===entry.data.branches?.[0])return select(entry.id)
 const ticket=++selection
 busy.value=true
 try{
  const {data}=await full(entry)
  if(ticket!==selection)return
  const path=branchMessages(data,leaf)
  pauseReading()
  branch.value=leaf
  branchPath.value=path
  start.value=Math.max(0,path.length-size)
  end.value=path.length
  conversation.value={...entry.data,messages:path.slice(start.value)}
  await nextTick()
  if(ticket===selection)window.scrollTo({top:document.documentElement.scrollHeight})
 }catch{importError.value='无法切换分支，请检查归档是否完整。'}
 finally{if(ticket===selection){busy.value=false;measure()}}
}
const total=computed(()=>branchPath.value?.length||library.value.find(e=>e.id===active.value)?.ids?.length||0)
const size=12,cap=36
let selection=0
async function lookup(id:string){
 const store=await libraryStore(),head=await store.summary(id)
 if(!head)return
 return {...await store.info(id),n:head.ids.length,digest:head.data.health?.digest,time:Date.parse(head.data.health?.date)||0}
}
async function full(head:Entry){
 return migrate(await (await libraryStore()).load(head.id,0,Number.MAX_SAFE_INTEGER,head.revision) as Entry)
}
function anchor(){
 const list=Array.from(document.querySelectorAll<HTMLElement>('.thread .turn'))
 const el=list.find(n=>n.getBoundingClientRect().bottom>74)
 return el&&{id:el.id,top:el.getBoundingClientRect().top}
}
async function select(id:string,target='',query=''){
 const entry=library.value.find(e=>e.id===id)
 if(!entry?.ids)return
 const ticket=++selection
 busy.value=true
 try{
  pauseReading()
  let saved=''
  try{saved=JSON.parse(localStorage.getItem('archive.read.v1/'+id)||'null')?.id?.slice(8)||''}catch{}
  const index=Math.max(0,entry.ids.indexOf(target||saved))
  const from=Math.max(0,index-4),until=Math.min(entry.ids.length,Math.max(index+size,from+size))
  const v=await migrate(await (await libraryStore()).load(id,from,until,entry.revision) as Entry)
  if(ticket!==selection)return
  branchPath.value=null;branch.value=v.data.branches?.[0]||''
  active.value=id
  try{savePersonal('archive.active',id)}catch{}
  conversationError.value='';mobileSidebarOpen.value=false
  start.value=from;end.value=until
  conversation.value=v.data;live.value={};restoreDemos(v.data,id)
  await nextTick()
  if(ticket!==selection)return
  resume(id)
  if(target){
    const el=document.getElementById('message-'+target)
    el?.scrollIntoView({block:'start'})
    if(el&&query){
      const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
      let n
      while((n=walk.nextNode())){
        const k=n.textContent?.toLowerCase().indexOf(query.toLowerCase())??-1
        if(k>=0){
          n.parentElement?.scrollIntoView({block:'center'})
          const range=new Range();range.setStart(n,k);range.setEnd(n,k+query.length)
          window.getSelection()?.removeAllRanges();window.getSelection()?.addRange(range);break
        }
      }
      el.animate([{backgroundColor:'#f8d88055'},{backgroundColor:'transparent'}],{duration:1800})
    }
  }
 }catch(e){if(ticket===selection){importError.value='读取失败，请检查归档目录。'+String(e);if(active.value)resume(active.value)}}
 finally{if(ticket===selection){busy.value=false;measure()}}
}
async function extend(direction:number){
 const entry=library.value.find(e=>e.id===active.value)
 if(!entry||busy.value||!conversation.value)return
 const a=direction<0?Math.max(0,start.value-size):end.value
 const b=direction<0?start.value:Math.min(total.value,end.value+size)
 if(b<=a)return
 const ticket=selection
 busy.value=true
 try{
  const v=branchPath.value?{data:{...entry.data,messages:branchPath.value.slice(a,b)}}:await migrate(await (await libraryStore()).load(entry.id,a,b,entry.revision) as Entry)
  if(ticket!==selection)return
  const old=anchor(),m=conversation.value.messages,add=v.data.messages
  let list=direction<0?[...add,...m]:[...m,...add]
  const index=list.findIndex(x=>'message-'+x.id===old?.id)
  if(direction<0){
    start.value=a
    list=list.slice(0,Math.max(cap,index+4))
    end.value=a+list.length
  }else{
    end.value=b
    list=list.slice(Math.min(Math.max(0,list.length-cap),Math.max(0,index-2)))
    start.value=b-list.length
  }
  conversation.value={...v.data,messages:list}
  live.value={};restoreDemos(conversation.value,entry.id)
  await nextTick()
  if(old&&ticket===selection){
    const el=document.getElementById(old.id)
    if(el)window.scrollBy(0,el.getBoundingClientRect().top-old.top)
  }
 }catch(e){importError.value='分段加载失败，请重新打开会话。'}
 finally{if(ticket===selection){busy.value=false;measure()}}
}
function onScroll(){
 measure()
 if(busy.value||!total.value)return
 if(scrollY<480&&start.value>0)void extend(-1)
 else if(document.documentElement.scrollHeight-innerHeight-scrollY<660&&end.value<total.value)void extend(1)
}
function download(blob:Blob,name:string){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
async function exportMarkdown(id:string,group?:string[],name?:string){
 if(importing.value||saving.value)throw Error('会话正在更新，请稍后重试。')
 const heads=(group||[id]).map(key=>library.value.find(e=>e.id===key))
 const files:{name:string,text:string}[]=[]
 let count=0,fallback=0
 for(const head of heads){
  if(!head)throw Error('找不到会话，请刷新后重试。')
  const entry=await full(head)
  if(!group&&head.id===active.value&&branchPath.value)entry.data.messages=branchMessages(entry.data,branch.value)
  const result=markdown(entry.data,await legacyText(entry.data))
  const prefix=group?String(files.length+1).padStart(3,'0')+' - ':''
  files.push({name:prefix+filename(localTitle(entry)),text:result.text})
  count+=result.count;fallback+=result.fallback
 }
 if(importing.value||heads.some(h=>!library.value.includes(h!)))throw Error('会话已更新，请重新导出。')
 if(group)download(zip(files),filename(name||'项目').slice(0,-3)+'.zip')
 else download(new Blob([files[0].text],{type:'text/markdown;charset=utf-8'}),files[0].name)
 return '已生成 '+files.length+' 份 Markdown，共 '+count+' 条消息'+(fallback?'，其中 '+fallback+' 条由归档内容转换。':'。')
}
async function remove(id:string){
 const head=library.value.find(e=>e.id===id)
 if(!head?.revision)return
 if(embedded)await forgetPoint(id)
 await (await libraryStore()).remove(id,head.revision)
 changes?.postMessage(id)
 await refresh(id)
}
async function refresh(id:string){
 const updated=await (await libraryStore()).summary(id)
 library.value=[...(updated?[updated]:[]),...library.value.filter(e=>e.id!==id)]
 if(active.value!==id)return
 if(updated)return select(id)
 ++selection;pauseReading();conversation.value=null;branchPath.value=null;active.value='';busy.value=false
 if(library.value.length)await select(library.value[0].id)
 else conversationError.value='请导入会话或从目录恢复。'
}
function staleRadio(node:DNode & {_observed?:boolean,_original?:unknown}):boolean {
  return (node.tag==='radio-group'&&!!node._observed&&node._original==null)||!!node.children?.some(staleRadio)
}
async function migrate(entry:Entry):Promise<Entry> {
  if(entry.data.platform&&entry.data.platform!=='chatgpt')return entry
  const missing=entry.data.messages.filter(m=>m.role==='assistant'&&m.details?.content&&(
    (!m.fileCites&&/<filecite\b|\ue200genui\ue202/i.test(m.source))||
    (m.projection?.fallback&&!m.interruption&&m.fallbackText)))
  if(missing.length){
    const matches=await legacySources(entry.data,missing)
    for(const m of missing){
      const match=matches.get(m.id)
      if(m.projection?.fallback){
        if(match)recoverInterrupted(m,match.row,match.snapshot)
        continue
      }
      if(match){
        const data=projectConversation({conversation:{id:entry.id},messages:[match.row],records:match.records}) as Conversation
        m.fileCites=data.messages[0]?.fileCites
      }
      const updated=updateMessage(m,{}) as Message
      if(!updated.projection?.fallback&&updated.fileCites){
        m.blocks=updated.blocks
        m.fileCites=updated.fileCites
      }
    }
  }
  if(entry.data.schemaVersion===3){
    for(const m of entry.data.messages){
      if(m.role==='assistant'&&m.details?.content&&(/GenUI\.copy\(|;\s*if\s*\(|<textarea\b|=>\{const\s/.test(m.source)||m.blocks.some(b=>'component' in b?staleRadio(b.component):'html' in b&&/<span class="ds-inline-icon"[^>]*>◆|<(?:span class="ds-(?:badge|inline-[^"]+)"[^>]*|s)><\//.test(b.html)))){
        const result=updateMessage(m,{}) as Pick<Message,'projection'|'blocks'>;
        if(!result.projection?.fallback)m.blocks=result.blocks;
      }
    }
    return entry;
  }
  if (entry.data.schemaVersion === 2 && entry.data.messages.some(message => message.blocks.some(block => 'component' in block))) return entry;
  try {
    const raw = {
      conversation:{id:entry.id,title:entry.data.title},
      messages:entry.data.messages.map(message => ({
        id:message.id,author:{role:message.role},channel:message.channel,create_time:message.time,
        content:message.details?.content,
        metadata:{attachments:message.details?.attachments || []}
      }))
    };
    const data=projectConversation(raw) as Conversation
    // Legacy projections retain content but no longer have the original citation metadata.
    for(const [i,m] of entry.data.messages.entries()){
      if(m.fileCites?.length)data.messages[i]=m
    }
    return {...entry,data};
  } catch { return entry; }
}
async function importLocal(event:Event) {
  const input=event.target as HTMLInputElement;
  const files=[...(input.files||[])];
  try{await importFiles(files)}finally{input.value=''}
}
async function importFiles(files:File[],automatic=false,background=false) {
  if(importing.value){
    if(!automatic){importError.value='正在处理另一批会话，请稍后导入。';return false}
    await new Promise<void>(resolve=>{const stop=watch(importing,v=>{if(!v){stop();resolve()}})})
    return importFiles(files,automatic,background)
  }
  importing.value=true;
  importNote.value='';
  const errors:string[] = [];
  const pending:{file:File;raw:any;meta:ArchiveMeta}[]=[]
  for(const file of files){
    try{
      const raw=JSON.parse(await file.text())
      pending.push({file,raw,meta:inspectArchive(raw)})
    }catch(e){errors.push(file.name+' · '+(e instanceof SyntaxError?'无法读取 JSON':e instanceof Error?e.message:'格式错误'))}
  }
  const rank={legacy:0,full:0,delta:1,files:2}
  pending.sort((a,b)=>rank[a.meta.type]-rank[b.meta.type])
  while(pending.length){
    const i=pending[0].meta.type==='delta'?pending.findIndex(({meta})=>meta.type==='delta'&&
      library.value.some(e=>e.id===meta.id&&(e.data.point as {key?:string})?.key===meta.baseKey)):0
    const [{file,raw,meta}]=pending.splice(Math.max(i,0),1)
    try {
      const delta=meta.type==='delta'
      const base=delta||meta.type==='files'?library.value.find(e=>e.id===meta.id):undefined
      const prior=base?(await full(base)).data:undefined
      const data=await loadArchive(raw,prior) as Conversation
      if(data===prior){if(!background)await select(meta.id);importNote.value='这批消息已经导入';continue}
      if(!delta&&meta.platform!=='deepseek')for(const f of data.messages.flatMap(m=>m.files||[])){
        if(f.status==='saved'&&crypto.subtle)try{await verifiedBytes(f)}catch{f.status='corrupt'}
      }
      if(meta.type==='full'&&meta.platform!=='deepseek'){
        const files=data.messages.flatMap(m=>m.files||[])
        data.health={...data.health,saved:files.filter(f=>f.status==='saved').length,digest:file.name}
      }
      if(!data.point&&meta.type==='full'&&library.value.some(e=>e.id===data.id&&e.data.point))throw Error('分页或控件校验失败，已保留当前版本')
      if(automatic&&!data.point)throw Error('原始包已保存，消息或控件尚不完整');
      if(data.projectId)rememberSources({[data.id!]:data.projectId});
      const entry:Entry = {id:data.id!,data,featured:false};
      const old=library.value.find(item=>item.id===entry.id);
      if(old && meta.type!=='files'&&!delta){
        const previous=(await full(old)).data
        if((previous.platform??'chatgpt')!==meta.platform)throw Error('归档来源不一致')
        if(meta.platform==='deepseek')checkReplacement(previous,data)
        else if(previous.schemaVersion===3||previous.point){
          if(meta.type!=='full'||!meta.recoverable||(!data.point&&meta.controlsMissing)||
            previous.messages.some((m,i)=>{
              const n=data.messages[i]
              return !n||n.id!==m.id||n.role!==m.role||(meta.platform!=='chatgpt'&&n.source!==m.source)||JSON.stringify(m.details?.content)!==JSON.stringify(n.details?.content)
            }))throw Error('历史记录不匹配或采集不全，已保留原会话')
          previous.messages.forEach((m,i)=>retainResources(data.platform,m,data.messages[i]))
          const files=data.messages.flatMap(m=>m.files||[])
          data.health.saved=files.filter(f=>f.status==='saved').length
          data.health.fileCount=files.length
        }
      }
      const summary=await (await libraryStore()).save(entry,old?.revision)
      library.value=old?library.value.map(item=>item===old?summary:item):[...library.value,summary]
      publish(data)
      if(!automatic&&!background)importNote.value=delta?'已合并增量，共 '+data.messages.length+' 条消息':''
      if(!background||active.value===entry.id)await select(entry.id)
      if(embedded)changes?.postMessage(entry.id);
    } catch (error) { errors.push(file.name + ' · ' + (error instanceof Error ? error.message : '导入失败')); }
  }
  importError.value = errors.join('；');
  if(embedded&&(automatic||background))importNote.value='';
  importing.value=false;
  return !errors.length;
}
const changes=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('archive-updated'):null
if(changes)changes.onmessage=e=>refresh(e.data)
const fileStatus:Record<string,string>={mismatch:'文件编号不符',path:'文件链接格式异常',protected:'疑似包含凭证，仅保留引用',ambiguous:'同一消息内同名，未确认版本',expired:'链接失效或文件已移除',denied:'访问受限',failed:'读取失败',unmounted:'未找到文件卡',oversize:'超出采集大小限制',corrupt:'文件校验失败',missing:'未采集本体',unconfirmed:'未确认下载结果'};
const damaged=ref(new Set<Attachment>());
function fileLabel(f:Attachment){
  if(f.status==='saved'&&f.preview&&!damaged.value.has(f)&&crypto.subtle)return '仅预览 · 下载预览图'
  if(f.status==='saved'&&!crypto.subtle)return '无法校验，请用本机地址打开';
  return damaged.value.has(f)?fileStatus.corrupt:f.status==='saved'?((f.size||0)/1024).toFixed(1)+' KiB · 下载':fileStatus[f.status]||'未采集本体';
}
async function downloadFile(f:Attachment){
  if(f.status!=='saved'||!crypto.subtle||damaged.value.has(f))return;
  try{
    const bytes=await verifiedBytes(f);
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    a.download=(f.downloadName||f.name).replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'_');
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }catch{damaged.value.add(f)}
}
function bindLinks(el:HTMLElement,{value}:{value:Attachment[]|undefined}){
  for(const bar of el.querySelectorAll<HTMLElement>('.md-code-actions[aria-hidden]')){
    bar.removeAttribute('aria-hidden')
    bar.innerHTML='<button type="button" aria-pressed="false">自动换行</button><button type="button">复制代码</button>'
  }
  if(!value?.length)return;
  for(const a of el.querySelectorAll<HTMLAnchorElement>('a:not([href])')){
    const matches=value.filter(f=>f.name===a.textContent?.trim());
    if(matches.length!==1)continue;
    const f=matches[0];
    a.title=fileLabel(f);
    if(f.status==='saved'&&crypto.subtle){
      a.setAttribute('role','button');a.tabIndex=0;
      a.onclick=()=>downloadFile(f);
      a.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();downloadFile(f)}};
    }else a.dataset.failure=a.title;
  }
}
const vFiles={mounted:bindLinks,updated:bindLinks};
const canVerify=!!crypto.subtle;
const displayed = computed(() => (conversation.value?.messages || []).filter(message =>
  message.role === 'user' || (message.role === 'assistant' && (conversation.value?.modelVersion===1||conversation.value?.schemaVersion===3||message.type === 'text') && (message.channel === 'final' || !message.channel))));
const scopeId = computed(() => conversation.value?.id || active.value || 'local');
const live = shallowRef<Record<string,{blocks:Block[];state:Record<string,unknown>}>>({});
function liveKey(messageId:string) {return JSON.stringify([scopeId.value,messageId]);}
const demoStorageKey=(scope:string)=>'archive.demo.v1/'+scope;
function restoreDemos(data:Conversation,id:string) {
  const scope=data.id||id;
  try {
    const saved=JSON.parse(localStorage.getItem(demoStorageKey(scope))||'{}') as Record<string,Record<string,unknown>>;
    const restored={...live.value};
    for(const message of data.messages) {
      const state=saved[message.id];
      if(!state) continue;
      const {blocks}=updateMessage(message,state) as {blocks:Block[]};
      restored[JSON.stringify([scope,message.id])]={blocks,state};
    }
    live.value=restored;
  } catch { /* Unavailable local storage leaves the archived view usable. */ }
}
provide('archive-demo-action',(messageId:string,action:unknown,value:unknown)=>{
  const message=conversation.value?.messages.find(item=>item.id===messageId);
  if(!message) return false;
  const key=liveKey(messageId);
  try {
    const state=applyStateAction(action,live.value[key]?.state||{},value);
    const {blocks}=updateMessage(message,state) as {blocks:Block[]};
    live.value={...live.value,[key]:{blocks,state}};
    try {
      const key=demoStorageKey(scopeId.value);
      const saved=JSON.parse(localStorage.getItem(key)||'{}');
      savePersonal(key,JSON.stringify({...saved,[messageId]:state}));
    } catch { /* The current session still retains the new state. */ }
    return true;
  } catch {return false;}
});
const firstTime = computed(() => {
  const value = displayed.value[0]?.time;
  if (!value) return '';
  const date = new Date(value * 1000);
  const today = new Date();
  const day = (d:Date) => Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
  const age = (day(today)-day(date))/86400000;
  const weekday = '日一二三四五六'[date.getDay()];
  const prefix = age>=0 && age<7 ? '星期'+weekday :
    (date.getFullYear()===today.getFullYear()?'':date.getFullYear()+'年')+
    (date.getMonth()+1)+'月'+date.getDate()+'日周'+weekday;
  return prefix+' '+date.getHours()+':'+String(date.getMinutes()).padStart(2,'0');
});
const visibleCount = computed(() => {
  const messages = displayed.value;
  return {user:messages.filter(message => message.role === 'user').length,assistant:messages.filter(message => message.role === 'assistant').length};
});

const theme=ref(localStorage.getItem('archive.theme')||'system')
function setTheme(value:string){
 theme.value=value;document.documentElement.dataset.theme=value==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):value
 savePersonal('archive.theme',value)
}
setTheme(theme.value)
const scheme=matchMedia('(prefers-color-scheme: dark)')
const themeChanged=()=>{if(theme.value==='system')setTheme('system')}
scheme.addEventListener('change',themeChanged)
onUnmounted(()=>scheme.removeEventListener('change',themeChanged))
const zoom=ref(1),gallery=shallowRef<HTMLImageElement[]>([]),page=ref(0)
function step(dir:number){
 const n=gallery.value.length
 if(!n)return
 page.value=(page.value+dir+n)%n
 image.value=gallery.value[page.value];zoom.value=1
}
const preview=ref<HTMLDialogElement>(),image=ref<HTMLImageElement>(),below=ref(false),copied=ref('');
function closeShelf(){if(matchMedia('(max-width:760px)').matches)mobileSidebarOpen.value=false;else showSidebar.value=false}
function measure(){below.value=end.value<total.value||document.documentElement.scrollHeight-innerHeight-scrollY>220}
async function bottom(){
 const last=library.value.find(e=>e.id===active.value)?.ids?.at(-1)
 if(branchPath.value&&conversation.value){
  end.value=branchPath.value.length;start.value=Math.max(0,end.value-size)
  conversation.value={...conversation.value,messages:branchPath.value.slice(start.value)}
  await nextTick()
 }else if(end.value<total.value&&last)await select(active.value,last)
 window.scrollTo({top:document.documentElement.scrollHeight})
}
if(embedded)onUnmounted(watchPersonal())
const untrack=track()
const resize=new ResizeObserver(measure)
onMounted(()=>{resize.observe(document.body);window.addEventListener('scroll',onScroll,{passive:true})})
onUnmounted(()=>{resize.disconnect();untrack();window.removeEventListener('scroll',onScroll)})
const citation=shallowRef<Citation>()
const citationDialog=ref<HTMLDialogElement>()
async function interact(e:MouseEvent){
 const n=e.target as HTMLElement
 const ref=n.closest<HTMLButtonElement>('button[data-ds-ref]')
 if(ref){
  const list=ref.closest('.turn')?.querySelector<HTMLDetailsElement>('details.ds-results')
  const item=list?.querySelectorAll<HTMLElement>('.ds-result')[Number(ref.dataset.dsRef)]
  if(list&&item){list.open=true;item.focus({preventScroll:true});item.scrollIntoView({block:'center'})}
  return
 }
 const chip=n.closest<HTMLElement>('button.ds-filecite')
 if(chip){
  e.preventDefault()
  const id=chip.closest('article.turn')?.id.slice(8)
  const message=displayed.value.find(m=>m.id===id)
  const file=message?.fileCites?.[Number(chip.dataset.filecite)]
  if(file){
   const entry=library.value.find(e=>e.id===active.value)
   let selected=file
   if(file.fileId&&entry&&(!file.start||!file.end||file.rows.length!==file.end-file.start+1)){
    try{
      const store=await libraryStore()
      const rows=(await store.load(entry.id,0,Number.MAX_SAFE_INTEGER,entry.revision) as Entry).data.messages
      selected=await withArchivedFile(file,rows.flatMap(m=>m.files||[]))
    }catch{/* Retain the citation even when the local library is unavailable. */}
    if(entry.id!==active.value)return
   }
   citation.value=selected
   await nextTick()
   citationDialog.value?.showModal()
  }
  return
 }
 if(n.matches('.md-code-actions button')){
  const block=n.closest('.md-code-block')!
  if(n.hasAttribute('aria-pressed'))n.setAttribute('aria-pressed',String(block.classList.toggle('wrap')))
  else{
   try{await navigator.clipboard.writeText(block.querySelector('pre')?.textContent||'');n.textContent='已复制'}
   catch{n.textContent='复制失败'}
   setTimeout(()=>n.textContent='复制代码',1600)
  }
 }
 if(n instanceof HTMLImageElement&&!n.closest('.ds-source,button,a')&&n.src.startsWith('data:image/')){
  gallery.value=Array.from(document.querySelectorAll<HTMLImageElement>('.thread img')).filter(i=>!i.closest('.ds-source,button,a')&&i.src.startsWith('data:image/'))
  page.value=gallery.value.indexOf(n);step(0);preview.value?.showModal()
 }
}
async function copyMessage(message:Message){
 const el=document.getElementById('message-'+message.id)?.cloneNode(true) as HTMLElement
 if(!el)return
 el.querySelectorAll('.assistant-actions,.ds-state-bar,.file-list,.ds-note-local').forEach(n=>n.remove())
 const original=document.getElementById('message-'+message.id)!
 el.style.cssText='position:fixed;top:0;left:-99999px;width:'+original.offsetWidth+'px'
 el.removeAttribute('id');document.body.append(el)
 const text=el.innerText;el.remove()
 try{await navigator.clipboard.writeText(text);copied.value=message.id;setTimeout(()=>copied.value='',1600)}
 catch{importError.value='复制失败，请选择文字后复制。'}
}

onMounted(async () => {
  window.addEventListener('archive-blocked',()=>importError.value='请关闭旧版查看器标签以完成升级。')
  if(embedded){
    migration.value=await migrateState()
    if(await startPersonal())setTheme(localStorage.getItem('archive.theme')||'system')
    await loadProjects(rememberSources)
  }
  try {
    const store=await libraryStore()
    if(store.failed.length)importError.value=store.failed.length+' 个旧会话迁移失败，原数据已保留。'
    library.value=await store.read()
  }catch{importError.value='无法读取已保存的本地会话。'}
  let last='';
  try{last=localStorage.getItem('archive.active')||'';}catch{}
  if(!active.value&&library.value.length)await select(library.value.find(e=>e.id===last)?.id||library.value[0].id);
  if(!library.value.length)conversationError.value=embedded?'请在左侧选择归档目录，自动恢复已保存的会话。':'请从左侧打开本地采集包。';
  if(embedded){
    listen(receive,async()=>{migration.value=await migrateState()});
    await receive().catch(()=>{});
    if(folder.value.startsWith('已连接')){
      if(!library.value.length||library.value.some(e=>e.data.schemaVersion===3&&!e.data.health))await connect(false,true)
      else try{
        const {errors}=await restore(importFiles,lookup,true)
        if(errors.length)importError.value=errors.slice(0,3).join('；')
      }catch{notifySync('增量检查未完成，请检查目录权限。')}
    }
    return;
  }

  window.dispatchEvent(new Event('archive-ready'));
});
</script>

<template>
  <SearchDialog ref="search" :items="library" :active="active" @jump="select"/>
  <div class="app-shell" :class="{'sidebar-hidden':!showSidebar}">
    <div v-if="mobileSidebarOpen" class="shade" @click="mobileSidebarOpen=false"></div>
    <aside v-if="showSidebar||mobileSidebarOpen" @keydown.esc="mobileSidebarOpen=false" class="sidebar" :class="{open:mobileSidebarOpen}" aria-label="本地会话">
      <Shelf :embedded="embedded" :folder="folder" :busy="saving||importing" @connect="connect" :remove="remove" @search="search?.open()" :export-markdown="exportMarkdown" :items="library" :active="active" @select="select" @close="closeShelf">
       <template #import><label class="open-file"><Plus :size="18"/><span>导入会话</span><input type="file" multiple accept=".json,application/json" @change="importLocal"></label></template>
      <p v-if="importError" class="sidebar-error" role="alert">{{importError}}</p>
      <p v-else-if="importNote||importing" role="status" style="padding:0 12px;font-size:13px">{{importing?'正在校验归档…':importNote}}</p>
      <p v-if="stateProblem" class="sidebar-error" role="alert">{{stateStatus}}</p>
      <div v-if="syncNote||migration" class="storage-notice">
        <p v-if="syncNote" role="status">{{syncNote}}</p>
        <p v-if="migration">{{migration}}</p>
      </div>
      </Shelf>
    </aside>

    <div class="main-shell" :class="{full:!showSidebar}">
      <header class="topbar">
        <button type="button" v-if="!showSidebar" class="desktop-sidebar-toggle" :aria-label="showSidebar?'收起会话栏':'展开会话栏'" @click="showSidebar=!showSidebar">
          <PanelLeftOpen :size="18"/>
        </button>
        <button type="button" class="mobile-sidebar-toggle" aria-label="打开本地会话" @click="mobileSidebarOpen=!mobileSidebarOpen"><PanelLeftOpen :size="20"/></button>
        <strong>{{layout.names[active] || conversation?.title || '拾页'}}</strong>
        <Picker v-if="branchChoices.length>1" compact class="branch-picker" label="切换分支" :disabled="busy" :model-value="branch" :options="branchChoices" @update:model-value="switchBranch"/>
        <Picker compact class="theme" label="主题" :model-value="theme" @update:model-value="setTheme" :options="[{value:'system',label:'跟随系统'},{value:'light',label:'浅色'},{value:'dark',label:'深色'}]"/>
        <button class="find-btn" aria-label="搜索当前会话" title="搜索当前会话 Ctrl+F" @click="search?.open(true)"><Search :size="18"/></button>
      </header>

      <main @click="interact" class="thread" aria-label="对话正文">
        <p v-if="conversationError&&!conversation" class="load-error" role="alert">{{conversationError}}</p>
        <template v-if="conversation">
          <button v-if="start>0" :disabled="busy" class="more-turns" @click="extend(-1)">加载更早的消息</button>
          <article v-for="(message,index) in displayed" :key="active+'/'+message.id" :id="'message-'+message.id"
            class="turn" :class="message.role==='user'?'user-message':'assistant-message'" :data-role="message.role" v-files="message.files">
            <template v-if="message.role==='user'">
              <time v-if="!start && index===0 && firstTime" class="thread-date">{{firstTime}}</time>
              <figure v-for="image in message.media" class="archive-upload"><img :src="image.src" :alt="image.alt"></figure>
              <div v-if="message.source" class="user-bubble"><div class="user-plain">{{message.source}}</div></div>
            </template>
            <template v-else>
              <details v-if="message.deepseek?.thought" class="ds-evidence"><summary>思考过程</summary><div class="prose md-prose" v-html="message.deepseek.thoughtHtml"></div></details>
              <div v-if="message.thinkingLabel" class="thinking-label">{{message.thinkingLabel}}</div>
              <div v-if="message.projection?.fallback&&!message.interruption" class="archive-warning">组件未能完整解析。以下保留可读取的归档内容。</div>
              <div v-if="message.fallbackText" class="user-plain">{{message.fallbackText}}</div>
              <template v-for="(block,blockIndex) in message.fallbackText?[]:live[liveKey(message.id)]?.blocks || message.blocks" :key="blockIndex">
                <div v-if="'html' in block" class="prose md-prose" v-html="block.html"></div>
                <DslNode v-else-if="'component' in block" :node="block.component" :scope-id="scopeId" :message-id="message.id"/>
                <span v-else-if="'unresolved' in block" class="ds-unresolved" :title="block.unresolved.reason">〔动态内容未恢复〕</span>
              </template>
              <details v-if="message.deepseek?.sources.length" class="ds-evidence ds-results">
                <summary>搜索来源 · {{message.deepseek.sources.length}}</summary>
                <div v-for="(source,i) in message.deepseek.sources" :key="i" tabindex="-1" class="ds-result">
                  <span v-if="source.index!=null">[{{source.index}}] </span>
                  <a v-if="source.url" :href="source.url" target="_blank" rel="noopener noreferrer">{{source.title}}</a><span v-else>{{source.title}}</span>
                  <p>{{source.snippet}}</p>
                </div>
              </details>
              <small v-if="message.deepseek?.unsupported.length" class="archive-warning">未完整还原 · {{message.deepseek.unsupported.join('、')}}</small>
              <small v-if="message.interruption" class="archive-interruption">原回复生成中断{{message.interruption==='client_stopped'?'（客户端停止）':''}}，仅显示已返回的内容。</small>
              <details v-if="(message.fallbackText||message.interruption)&&message.source" class="archive-tail"><summary>查看网络原文及中断位置</summary><pre>{{message.source}}</pre><small>归档原文到此结束</small></details>
              <small v-if="message.unmatched">本消息的图片候选，图位未确认</small>
              <figure v-for="image in message.media" class="archive-upload"><img :src="image.src" :alt="image.alt"></figure>
              <div v-if="message.blocks.length" class="assistant-actions" aria-label="消息动作">
                <button type="button" aria-label="复制消息" title="复制本地文本" @click="copyMessage(message)">
                  <Check v-if="copied===message.id" :size="17"/><svg v-else viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>

              </div>
            </template>
            <div v-if="message.files?.length" class="file-list" aria-label="本地附件">
              <button v-for="file in message.files" :key="file.fileId" class="archive-file" type="button"
                :title="[file.name,file.fileId,file.sha256 && 'SHA-256 '+file.sha256].filter(Boolean).join('\n')"
                :disabled="file.status!=='saved'||!canVerify||damaged.has(file)" @click="downloadFile(file)">
                <FileText :size="19"/><span>{{file.name}}</span><small>{{fileLabel(file)}}</small>
              </button>
            </div>
            <template v-for="file in message.files?.length?[]:message.details?.attachments">
              <div v-if="!message.media?.some(img=>img.alt===file.name)" class="archive-file"><FileText :size="20"/>{{file.name}} · 仅附件引用</div>
            </template>
          </article>
          <button v-if="end<total" :disabled="busy" class="more-turns" @click="extend(1)">加载后续消息</button>
        </template>
        <p v-else-if="!conversationError" class="loading">正在载入对话…</p>
      </main>

      <button v-if="below" class="down" aria-label="跳到底部" @click="bottom"><ArrowDown :size="19"/></button>
      <dialog ref="citationDialog" class="citation-preview" aria-labelledby="citation-title" @click.self="citationDialog?.close()" @close="citation=undefined">
        <section v-if="citation">
          <header><FileText :size="18"/><strong id="citation-title">{{citation.name}}</strong>
            <button aria-label="关闭引用预览" @click="citationDialog?.close()"><X :size="18"/></button>
          </header>
          <p>{{[citation.range,citation.status].filter(Boolean).join(' · ')}}</p>
          <div class="citation-links" v-if="citation.links?.length">
            <a v-for="site in citation.links" :key="site.url" :href="site.url" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">{{site.title}}<small>{{site.url}}</small></a>
          </div>
          <div v-else-if="citation.rows.length" tabindex="0" class="citation-lines">
            <div v-for="row in citation.rows" :key="row.number"><span>{{row.number}}</span><code>{{row.text}}</code></div>
          </div>
          <pre v-else-if="citation.excerpt">{{citation.excerpt}}</pre>
          <p v-else>请核对原始文件或重新导入含文件引用的采集包。</p>
        </section>
      </dialog>
      <dialog ref="preview" class="photo" @click.self="preview?.close()" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)" @close="gallery=[];image=undefined">
        <div class="photo-tools"><button aria-label="上一张" @click="step(-1)"><ChevronLeft/></button>{{page+1}} / {{gallery.length}}
        <button aria-label="下一张" @click="step(1)"><ChevronRight/></button>
        <button aria-label="缩小" @click="zoom=Math.max(.5,zoom-.25)"><Minus/></button>{{Math.round(zoom*100)}}%
        <button aria-label="放大" @click="zoom=Math.min(4,zoom+.25)"><PlusCircle/></button>
        <button aria-label="关闭图片" @click="preview?.close()"><X/></button></div>
        <img v-if="image" :src="image.src" :alt="image.alt" :style="{zoom}" @click="zoom=zoom===1?2:1"/>
      </dialog>
    </div>
  </div>
</template>

