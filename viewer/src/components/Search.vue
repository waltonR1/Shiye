<script setup lang="ts">
import Picker from './Picker.vue'
import {computed,nextTick,ref,watch,onUnmounted,onMounted} from 'vue'
import {Search,X,MessageSquare,CornerDownLeft,Folder,SearchX,ArrowUp,ArrowDown} from '@lucide/vue'
import {libraryStore} from '../storage/library'
import {layout,localTitle} from '../storage/personal'
const props=defineProps<{items:{id:string,data:{title:string}}[],active:string}>()
const emit=defineEmits<{jump:[id:string,message:string,query:string]}>()
const modal=ref<HTMLDialogElement>(),input=ref<HTMLInputElement>(),term=ref(''),scope=ref('all'),busy=ref(false),limit=ref(40)
const hits=ref<{id:string,message:string,title:string,role:string,before:string,match:string,after:string}[]>([])
const error=ref('')
const cursor=ref(0),list=ref<HTMLElement>()
const projects=computed(()=>layout.value.projects.map(p=>({value:p.id,label:p.name})))
const currentTitle=computed(()=>{const entry=props.items.find(i=>i.id===props.active);return entry?localTitle(entry):''})
const query=computed(()=>term.value.trim())
let token=0,timer:number|undefined
function reset(){
 clearTimeout(timer);token++;cursor.value=0;hits.value=[];limit.value=40;error.value=''
 if(list.value)list.value.scrollTop=0
}
function schedule(){
 reset()
 busy.value=!!query.value
 if(busy.value)timer=window.setTimeout(run,140)
 else void run()
}
function change(value:string){
 scope.value=value
 input.value?.focus({preventScroll:true})
}
function key(e:KeyboardEvent){
 if(e.isComposing||e.keyCode===229)return
 if(e.key==='Enter'){e.preventDefault();go(cursor.value);return}
 if(!['ArrowUp','ArrowDown'].includes(e.key)||!hits.value.length)return
 e.preventDefault()
 cursor.value=Math.min(hits.value.length-1,Math.max(0,cursor.value+(e.key==='ArrowDown'?1:-1)))
 if(cursor.value>=limit.value)limit.value+=40
 nextTick(()=>list.value?.querySelector('.chosen')?.scrollIntoView({block:'nearest'}))
}
function open(current=false){
 const wanted=current&&props.active?'current':'all'
 const changed=scope.value!==wanted
 scope.value=wanted
 modal.value?.showModal();input.value?.focus();input.value?.select()
 if(!changed)schedule()
}
defineExpose({open})
function shortcut(e:KeyboardEvent){
 if(!(e.ctrlKey||e.metaKey)||e.altKey||!['k','f'].includes(e.key.toLowerCase())||document.querySelector('dialog[open]:not(.search-modal)'))return
 e.preventDefault();open(e.key.toLowerCase()==='f')
}
onMounted(()=>window.addEventListener('keydown',shortcut))
onUnmounted(()=>{reset();window.removeEventListener('keydown',shortcut)})
async function run(){
 const job=++token,q=term.value.trim(),lower=q.toLowerCase()
 hits.value=[];limit.value=40;error.value='';busy.value=!!q

 try{
 const found:typeof hits.value=[]
 const lead=matchMedia('(max-width:520px)').matches?12:26
 const store=q?await libraryStore():null
 for(const item of props.items){
  if(job!==token)return
  const id=item.id,project=layout.value.assignments[id]??layout.value.sources[id]??''
  if(scope.value==='current'?id!==props.active:layout.value.hidden.includes(id)||scope.value!=='all'&&project!==scope.value)continue
  const rows=q?await store!.search(id):[]
  if(job!==token)return
  const title=localTitle(item)
  const idx=title.toLowerCase().indexOf(lower)
  if(idx>=0&&(q||scope.value!=='current'))found.push({id,message:'',title,role:'会话',before:title.slice(0,idx),match:title.slice(idx,idx+q.length),after:title.slice(idx+q.length)})
  for(const row of rows||[]){
   const pos=row.text.toLowerCase().indexOf(lower)
   if(pos<0)continue
   const end=pos+q.length
   found.push({id,message:row.id,title,role:(row.role==='user'?'你':'助手')+(row.alternate?' · 其他路径':''),
    before:(pos>lead?'…':'')+row.text.slice(Math.max(0,pos-lead),pos),
    match:row.text.slice(pos,end),after:row.text.slice(end,end+60)+(end+60<row.text.length?'…':'')})
  }
 }
 if(job===token)hits.value=found
 }catch{if(job===token)error.value='检索失败，请重试'}finally{if(job===token)busy.value=false}
}
watch([term,scope,()=>props.items],()=>{if(modal.value?.open)schedule()})
function go(i:number){const h=hits.value[i];if(h){modal.value?.close();emit('jump',h.id,h.message,term.value.trim())}}
</script>
<template>
<dialog ref="modal" class="shelf-modal search-modal" aria-label="搜索本地会话" @click.self="modal?.close()" @close="reset">
 <div class="search-body">
  <header>
   <Search :size="21"/>
   <input autofocus ref="input" type="text" aria-label="搜索会话和消息" autocomplete="off" placeholder="搜索会话、消息、选项或附件名" v-model="term" @keydown="key">
   <button v-if="term" class="wipe" aria-label="清空搜索" @click="term='';input?.focus()">清空</button>
   <button class="icon-btn" aria-label="关闭搜索" @click="modal?.close()"><X :size="19"/></button>
  </header>
  <div class="scope-line" role="group" aria-label="搜索范围">
   <button :aria-pressed="scope==='all'" @click="change('all')">全部会话</button>
   <button v-if="active" :aria-pressed="scope==='current'" @click="change('current')">当前会话</button>
   <div v-if="projects.length" class="project-filter" :class="{on:scope!=='current'&&scope!=='all'}">
    <Folder :size="15"/>
    <Picker label="搜索范围" placeholder="项目" :model-value="scope" :options="projects" @update:model-value="change"/>
   </div>
   <span v-if="scope==='current'" class="scope-title" :title="currentTitle">{{currentTitle}}</span>
  </div>
  <div role="status" class="search-status" v-if="error||busy||hits.length">{{error||(busy?'正在搜索…':query?hits.length+' 条结果':'本地会话 · '+hits.length)}}</div>
  <div v-if="!busy&&!error&&!hits.length&&(query||scope!=='current')" class="search-empty" role="status">
   <SearchX :size="26"/><strong>{{query?'没有找到匹配内容':'此范围内暂无会话'}}</strong>
   <button v-if="scope!=='all'" @click="change('all')">查看全部会话</button>
   <span v-else-if="query">试试更短的关键词</span>
  </div>
  <div class="hits" ref="list" v-if="hits.length">
   <button class="hit" v-for="(h,i) in hits.slice(0,limit)" :key="i" :class="{chosen:i===cursor}" @focus="cursor=i" @click="go(i)">
    <MessageSquare :size="17"/>
    <span class="summary"><small v-if="h.message">{{h.title}} · {{h.role}}</small><span>{{h.before}}<mark v-if="h.match">{{h.match}}</mark>{{h.after}}</span></span>
    <CornerDownLeft v-if="i===cursor" :size="15"/>
   </button>
   <button class="shelf-action" v-if="hits.length>limit" @click="limit+=40">显示更多</button>
  </div>
  <footer v-if="hits.length"><kbd><ArrowUp :size="12"/></kbd><kbd><ArrowDown :size="12"/></kbd>选择<kbd>Enter</kbd>打开<kbd>Esc</kbd>关闭</footer>
 </div>
</dialog>
</template>