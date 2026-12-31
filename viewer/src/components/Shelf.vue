<script setup lang="ts">
import ArchiveManager from './ArchiveManager.vue'
import {platformName} from '../archive/archive-model.mjs'
import Picker from './Picker.vue'
import {computed,ref} from 'vue'
import {Search,Folder,FolderOpen,FolderPlus,Ellipsis,Settings2,ChevronDown,ChevronRight,FileText,Download,Upload,X,PanelLeftClose,HardDrive,FolderSync,FolderInput,ArchiveRestore} from '@lucide/vue'
import {conflict,stateProblem,stateStatus,resolvePersonal,saveNow} from '../storage/auto-personal'
import {layout,localTitle,change,backup,inspectBackup,replaceBackup} from '../storage/personal'
type Item={id:string,ids?:string[],data:{title:string,platform?:string,branches?:string[],health?:any,point?:unknown}}
const props=defineProps<{embedded:boolean,folder:string,busy:boolean,items:Item[],active:string,remove:(id:string)=>Promise<void>,exportMarkdown:(id:string,ids?:string[],name?:string,allPaths?:boolean)=>Promise<string>}>()
const emit=defineEmits<{connect:[change?:boolean,rescan?:boolean],select:[id:string],close:[],search:[]}>()
const version=(globalThis as any).chrome?.runtime?.getManifest?.().version||'0.18.1'
const connected=computed(()=>props.folder.startsWith('已连接'))
const directoryName=computed(()=>props.folder.replace(/^(已连接|重新授权) · /,'').trim()||'本地目录')
const manual=props.embedded&&typeof Reflect.get(window,'showDirectoryPicker')!=='function'
const statusLabel=computed(()=>!props.embedded?'本地预览':manual?'手动导入':connected.value?'目录已连接':props.folder.startsWith('重新')?'重新授权目录':'选择归档目录')
function directoryAction(change=false,rescan=false){
 modal.value?.close()
 emit('connect',change,rescan)
}
const projectOf=(id:string)=>layout.value.assignments[id]??layout.value.sources[id]??''
const hidden=computed(()=>props.items.filter(i=>layout.value.hidden.includes(i.id)))
const groups=computed(()=>[...layout.value.projects,{id:'',name:'未分组'}].map(p=>({...p,
 folded:layout.value.folded.includes(p.id),rows:props.items.filter(i=>!layout.value.hidden.includes(i.id)&&projectOf(i.id)===p.id)
 .sort((a,b)=>localTitle(a).localeCompare(localTitle(b),'zh-CN',{numeric:true}))})).filter(g=>g.id||g.rows.length))
const modal=ref<HTMLDialogElement>(),mode=ref(''),name=ref(''),id=ref(''),group=ref(''),error=ref('')
const current=computed(()=>props.items.find(e=>e.id===id.value))
const health=computed(()=>current.value?.data.health)
const problems=computed(()=>{
 const h=health.value
 if(!h)return []
 const items=[h.unavailable&&`原页不可用 ${h.unavailable} 处`,h.failed&&`读取失败 ${h.failed} 处`,h.missing&&`待核对 ${h.missing} 处`,
  h.fileCount>h.saved&&`缺少 ${h.fileCount-h.saved} 个附件`,h.versionGaps&&`${h.versionGaps} 处历史版本未核对`].filter(Boolean)
 return !items.length&&h.note?['部分资源待核对']:items
})
const projectItems=computed(()=>props.items.filter(e=>projectOf(e.id)===id.value&&!layout.value.hidden.includes(e.id)).sort((a,b)=>localTitle(a).localeCompare(localTitle(b),'zh-CN',{numeric:true})))
const deleting=ref(false)
async function erase(){
 try{await props.remove(id.value);modal.value?.close()}catch{error.value='移除失败，请重新打开会话'}
}
const exporting=ref(false),notice=ref('')
async function download(allPaths=false){
 const target=id.value
 exporting.value=true;notice.value='';error.value=''
 try{const message=await (mode.value==='项目设置'?props.exportMarkdown(target,projectItems.value.map(e=>e.id),name.value,allPaths):props.exportMarkdown(target,undefined,undefined,allPaths));if(target===id.value)notice.value=message}
 catch(e){if(target===id.value)error.value=e instanceof Error?e.message:'导出失败'}
 finally{exporting.value=false}
}
const pending=ref<Record<string,string>|null>(null)
function open(kind:string,target='',title=''){
 deleting.value=false;mode.value=kind;id.value=target;name.value=title;group.value=projectOf(target)
 notice.value='';pending.value=null;error.value='';modal.value?.showModal()
}
function save(){
 try{
  const label=name.value.trim()
  if(!label)throw Error('请输入名称')
  change(x=>{
   if(mode.value==='会话设置'){
    x.names[id.value]=label;x.assignments[id.value]=group.value
    x.folded=x.folded.filter(p=>p!==group.value)
   }else{
    if(x.projects.some(p=>p.name===label&&p.id!==id.value))throw Error('已有同名项目')
    const project=x.projects.find(p=>p.id===id.value)
    if(project)project.name=label
    else x.projects.push({id:crypto.randomUUID(),name:label})
   }
  })
  modal.value?.close()
 }catch(e){error.value=String(e)}
}
function dissolve(){
 change(x=>{
  x.projects=x.projects.filter(p=>p.id!==id.value)
  for(const [k,v] of Object.entries(x.assignments))if(v===id.value)x.assignments[k]=''
  for(const [k,v] of Object.entries(x.sources))if(v===id.value){delete x.sources[k];x.assignments[k]??=''}
 })
 modal.value?.close()
}
function toggle(field:'folded'|'hidden',value:string){
 change(x=>{x[field]=x[field].includes(value)?x[field].filter(i=>i!==value):[...x[field],value]})
}
async function load(e:Event){
 const input=e.target as HTMLInputElement
 pending.value=null;error.value=''
 try{if(input.files?.[0])pending.value=await inspectBackup(input.files[0])}
 catch{error.value='文件无效或校验失败，现有数据未改动。'}
 finally{input.value=''}
}
function restore(){
 try{if(pending.value)replaceBackup(pending.value)}catch{error.value='恢复失败，请检查浏览器存储空间。'}
}
</script>
<template>
<div class="brand"><img src="../../../extension/icons/shiye.svg" width="28" height="28" alt="">拾页<button class="icon-btn" aria-label="收起会话栏" @click="emit('close')"><PanelLeftClose :size="19"/></button></div>
<button class="shelf-action" aria-label="搜索对话" @click="emit('search')"><Search :size="18"/>搜索对话<kbd>Ctrl K</kbd></button>
<slot name="import"/>
<button class="shelf-action" @click="open('新建项目')"><FolderPlus :size="18"/>新建项目</button>
<nav class="local-list" aria-label="已保存对话">
 <div v-for="g in groups" :key="g.id" class="project">
  <div class="shelf-row heading" v-if="g.id">
   <button class="shelf-action" :aria-expanded="!g.folded" @click="toggle('folded',g.id)">
    <Folder v-if="g.folded" :size="17"/><FolderOpen v-else :size="17"/><span>{{g.name}}</span>
    <small class="group-count" :aria-label="g.rows.length+' 个可见会话'">{{g.rows.length}}</small>
    <ChevronRight v-if="g.folded" :size="13"/><ChevronDown v-else :size="13"/>
   </button>
   <button class="icon-btn" :aria-label="'管理项目 '+g.name" @click="open('项目设置',g.id,g.name)"><Ellipsis :size="17"/></button>
  </div>
  <div v-else class="sidebar-caption">未分组 · {{g.rows.length}}</div>
  <div v-show="!g.folded" class="group-list">
   <div v-for="e in g.rows" :key="e.id" class="shelf-row">
    <button class="conversation-link" :title="localTitle(e)" :aria-current="active===e.id?'true':undefined" @click="emit('select',e.id)">
     <FileText v-if="!g.id" :size="16"/><span>{{localTitle(e)}}</span>
    </button>
    <button class="icon-btn" :aria-label="'管理会话 '+localTitle(e)" @click="open('会话设置',e.id,localTitle(e))"><Ellipsis :size="17"/></button>
   </div>
   <small v-if="!g.rows.length">在会话设置中移入对话</small>
  </div>
 </div>
</nav>
<slot/>
<section class="directory" :class="{connected}">
 <button type="button" class="storage-summary" :title="folder" :disabled="busy" @click="connected||manual||!embedded?open('本地数据'):directoryAction()">
  <span class="drive"><HardDrive :size="18"/><i v-if="embedded"/></span>
  <span><strong>本地归档</strong><small>{{busy?'正在处理…':statusLabel}} · {{items.length}} 个会话</small></span>
 </button>
 <button class="icon-btn storage-settings" title="本地数据与设置" aria-label="本地数据" @click="open('本地数据')"><Settings2 :size="18"/></button>
</section>
<dialog ref="modal" class="shelf-modal" :class="{'data-modal':mode==='本地数据','conversation-modal':mode==='会话设置'}" aria-labelledby="shelf-title" @click.self="modal?.close()">
 <div class="modal-inner">
 <header><span id="shelf-title">{{mode}}</span><button aria-label="关闭" class="icon-btn" @click="modal?.close()"><X :size="18"/></button></header>
 <template v-if="mode==='本地数据'">
  <p v-if="manual">此浏览器不支持目录授权。采集结束后请手动导出 JSON，保留原文件，再通过「导入会话」打开。</p>
  <section v-else-if="embedded" class="storage-actions">
   <div class="folder-info">
    <span class="folder-symbol"><FolderOpen :size="21"/></span>
    <div><small>归档目录</small><strong>{{folder.includes(' · ')?directoryName:'尚未选择'}}</strong></div>
    <span class="link-state" :class="{online:connected}">{{connected?'已连接':folder.startsWith('重新')?'待授权':'未连接'}}</span>
   </div>
   <p v-if="stateStatus" class="personal-status" :role="stateProblem?'alert':'status'">{{stateStatus}}</p>
   <div v-if="conflict" class="restore-warning">
    <button class="shelf-action" @click="resolvePersonal(true)">使用目录中的修改</button>
    <button class="shelf-action" @click="resolvePersonal(false)">保留浏览器中的修改</button>
   </div>
   <div class="folder-tools">
    <button v-if="connected&&!conflict" aria-label="立即保存个人修改" :disabled="busy" @click="saveNow()"><FolderSync :size="16"/>立即保存</button>
    <button v-if="!connected" :disabled="busy" @click="directoryAction()"><FolderInput :size="16"/>{{statusLabel}}</button>
    <button v-if="connected||folder.startsWith('重新')" :disabled="busy" @click="directoryAction(true)"><FolderInput :size="16"/>更换目录</button>
   </div>
  </section>
  <div class="archive-tools" v-if="connected&&embedded&&!manual">
   <button class="shelf-action" :disabled="busy" @click="directoryAction(false,true)"><ArchiveRestore :size="17"/>检查并恢复会话<ChevronRight :size="15"/></button>
   <ArchiveManager :items="items" :busy="busy"/>
  </div>
  <section class="backup-tools">
   <h3>个人修改备份</h3>
   <p>包含项目分类、分支选择、选态、备注和阅读位置。<br>{{connected?'迁移全部会话时，请复制整个归档目录。':'未连接目录时，修改只保存在浏览器中。'}}</p>
   <div class="folder-tools">
    <button @click="backup().catch(()=>error='备份失败')"><Download :size="16"/>备份本地修改</button>
    <label class="restore-file"><Upload :size="16"/>从备份恢复<input type="file" accept=".json" @change="load"></label>
   </div>
  </section>
  <div v-if="pending" class="restore-warning">
   <p>已校验 {{Object.keys(pending).length}} 项。恢复将替换全部本地设置和修改，原始会话不受影响。建议先备份当前修改。</p>
   <button class="solid" @click="restore">确认替换并刷新</button>
  </div>
  <template v-if="hidden.length"><h4>已隐藏的会话</h4>
   <button class="shelf-action" v-for="e in hidden" :key="e.id" @click="toggle('hidden',e.id)"><ArchiveRestore :size="16"/>显示 {{localTitle(e)}}</button>
  </template>
  <div class="app-version">拾页 Shiye · {{version}}</div>
 </template>
 <form v-else @submit.prevent="save">
  <template v-if="mode==='项目设置'">
   <button class="shelf-action export-md" type="button" :disabled="busy||exporting||!projectItems.length" @click="download()"><Download :size="17"/>{{busy?'正在更新会话…':exporting?'正在打包…':'导出项目 Markdown · ZIP'}}</button>
   <button v-if="projectItems.some(e=>(e.data.branches?.length||0)>1)" type="button" class="shelf-action" :disabled="busy||exporting" @click="download(true)"><Download :size="17"/>导出全部路径 · ZIP</button>
   <p>共 {{projectItems.length}} 个会话，默认每个会话一份文件。导出全部路径时，每条路径一份。已隐藏的会话不导出。</p>
   <p role="status" v-if="notice">{{notice}}</p>
  </template>
  <template v-if="mode==='会话设置'">
   <div class="details">
    <div class="source-line"><b>{{platformName(current?.data.platform)}}</b><span v-if="health?.date">最近采集 {{new Date(health.date).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}}</span></div>
    <div class="stats"><span><b>{{current?.ids?.length}}</b>消息</span><span><b>{{current?.data.branches?.length||1}}</b>路径</span>
     <span v-if="health"><b>{{health.images??0}}</b>正文图片</span><span v-if="health"><b>{{health.saved??0}} / {{health.fileCount??0}}</b>附件</span>
    </div>
    <div class="check-line" :class="{checked:current?.data.point}">{{current?.data.platform==='deepseek'?'采集时路径':current?.data.point?(health?.optionMessages?.length?'分页已核对':'分页及控件已核对'):'未完成校验'}}<span v-if="health?.branches"> · 其他图像 {{health.branches}}</span><span v-if="health?.icons"> · 图标 {{health.icons}}</span></div>
    <template v-if="health">
     <div v-if="health.optionMessages?.length" class="caution">页面快照不完整。第 {{health.optionMessages.map((id:string)=>(current?.ids?.indexOf(id)??-1)+1).join('、')}} 条消息的选项由网络原文还原，实际回答请看用户消息。</div>
     <div v-if="problems.length" class="caution">{{problems.join(" · ")}}</div>
    </template>
   </div>
   <button class="shelf-action export-md" type="button" :disabled="busy||exporting" @click="download()"><Download :size="17"/>{{busy?'正在更新会话…':exporting?'正在生成…':'导出 Markdown'}}</button>
   <button v-if="(current?.data.branches?.length||0)>1" type="button" class="shelf-action" :disabled="busy||exporting" @click="download(true)"><Download :size="17"/>导出全部路径 · ZIP</button>
   <p role="status" v-if="notice">{{notice}}</p>
  </template>
  <label>名称<input required maxlength="180" autofocus v-model="name"/></label>
  <div v-if="mode==='会话设置'" class="project-field">所属项目<Picker label="所属项目" v-model="group" :options="[{value:'',label:'未分组'},...layout.projects.map(p=>({value:p.id,label:p.name}))]"/></div>
  <p v-if="mode==='会话设置'">名称和分类仅在本地生效。隐藏后可在「本地数据」恢复。</p>
  <p v-if="mode==='项目设置'">解散项目后，项目中的会话会移至未分组。</p>
  <template v-if="mode==='会话设置'">
   <button type="button" class="remove-local" @click="deleting=!deleting">{{deleting?'取消移除':'从本地库移除…'}}</button>
   <div v-if="deleting"><p>将移除浏览器中的会话与搜索索引。磁盘文件和个人设置保留。请确认已保留可恢复的原始包。</p><button type="button" class="solid" @click="erase">确认移除</button></div>
  </template>
  <footer><button v-if="mode==='会话设置'" type="button" @click="toggle('hidden',id);modal?.close()">从侧栏隐藏</button>
  <button v-if="mode==='项目设置'" type="button" @click="dissolve">解散项目</button><button class="solid">保存</button></footer>
 </form>
 <p v-if="error" role="alert">{{error}}</p>
 </div>
</dialog>
</template>