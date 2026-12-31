<script setup lang="ts">
import {computed,onMounted,ref,shallowRef} from 'vue'
import {Archive,ChevronDown} from '@lucide/vue'
import {preferences,setPreferences,manageArchive,type Review,type ArchiveOptions} from '../storage/extension.mjs'
defineProps<{items:{id:string,data:{title:string}}[],busy:boolean}>()
const options=ref<ArchiveOptions>(),report=shallowRef<Review>(),working=ref(false),confirming=ref(false)
const note=ref('')
const rows=computed(()=>report.value?.rows||[])
const total=(k:'count'|'size'|'remove'|'reclaim')=>rows.value.reduce((n,r)=>n+r[k],0)
const format=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB'
onMounted(async()=>{try{options.value=await preferences()}catch{note.value='设置读取失败'}})
async function toggle(k:keyof ArchiveOptions){
 if(!options.value)return
 working.value=true
 const value={...options.value,[k]:!options.value[k]}
 try{await setPreferences(value);options.value=value}catch{note.value='无法保存设置'}
 finally{working.value=false}
}
async function scan(apply=false){
 working.value=true;confirming.value=false;note.value=''
 try{
   if(apply&&report.value){
     const done=await manageArchive(report.value)
     note.value=done.rows.some(r=>r.issue)?'部分操作未完成，请核对下方结果。':'已整理 '+done.rows.length+' 个会话。'
   }
   report.value=await manageArchive()
   if(!report.value.rows.length&&!note.value)note.value='此目录还没有采集包。'
 }catch(e){report.value=undefined;note.value=e instanceof Error?e.message:'无法检查归档'}
 finally{working.value=false}
}
</script>
<template>
 <details class="organizer">
  <summary><Archive :size="17"/>归档管理<ChevronDown :size="15"/></summary>
  <div v-if="options" class="rules">
   <button type="button" role="switch" :aria-checked="options.dedup" :disabled="working" @click="toggle('dedup')">自动去重<span/></button>
   <button type="button" role="switch" :aria-checked="options.compact" :disabled="working" @click="toggle('compact')">自动合并增量<span/></button>
  </div>
  <p>采集后检查重复包。增量达到 20 个或全量包大小的 50% 时合并。校验通过后直接移除被覆盖的旧包，不经过回收站。</p>
  <div v-if="report" class="stats">
   <div>会话<strong>{{rows.length}}</strong></div><div>采集包<strong>{{total('count')}}</strong></div>
   <div>占用<strong>{{format(total('size'))}}</strong></div><div>可减少<strong>{{format(total('reclaim'))}}</strong></div>
  </div>
  <div v-if="rows.length" class="results">
   <div v-for="r in rows" :key="r.id">
    <strong>{{items.find(x=>x.id===r.id)?.data.title||r.id}}</strong>
    <small>{{format(r.size)}} · 全量 {{r.count-r.deltas}} · 增量 {{r.deltas}}</small>
    <small>{{r.issue||(!r.remove?'无需整理':(r.merged?'合并增量，':'')+'移除 '+r.remove+' 个旧包，可减少 '+format(r.reclaim))}}</small>
   </div>
  </div>
  <p role="status">{{working?'正在校验归档…':note}}</p>
  <p v-if="confirming">将直接移除 {{total('remove')}} 个旧包，含独立采集的时间和诊断记录。此操作无法撤销，请先备份。</p>
  <div class="ops">
   <button class="shelf-action" :disabled="working||busy" @click="confirming?confirming=false:scan()">{{confirming?'取消':'检查归档'}}</button>
   <button v-if="total('remove')" class="solid" :disabled="working||busy" @click="confirming?scan(true):confirming=true">{{confirming?'确认整理':'立即整理'}}</button>
  </div>
 </details>
</template>
<style scoped>
.organizer{border-top:1px solid var(--edge)}
.organizer[open]{padding-bottom:12px}
.organizer[open]>:not(summary){margin-inline:12px}
summary,.rules button,.ops{display:flex;align-items:center;gap:10px}
summary{cursor:pointer;min-height:44px;padding:0 13px}
summary:hover{background:color-mix(in srgb,currentColor 4%,transparent)}
summary svg:last-child{margin-left:auto;color:var(--muted)}
details[open] summary svg:last-child{transform:rotate(180deg)}
.rules button{font:inherit;color:inherit;background:none;border:0;width:100%;padding:8px 10px;cursor:pointer}
.rules span{margin-left:auto;width:32px;padding:3px;border-radius:20px;background:#888;box-sizing:border-box}
.rules span:before{display:block;content:"";width:14px;height:14px;border-radius:50%;background:white}
.rules [aria-checked=true] span{background:#098361}
.rules [aria-checked=true] span:before{transform:translateX(12px)}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px;background:color-mix(in srgb,currentColor 5%,transparent);border-radius:12px;font-size:12px}
.stats strong{display:block;font-size:15px}
.results{max-height:180px;overflow:auto;overflow-wrap:anywhere}
.results div{padding:9px 4px}
small{display:block;opacity:.8}
.ops{justify-content:flex-end;margin-bottom:5px}
.ops button{width:auto;padding:7px 12px}
</style>
