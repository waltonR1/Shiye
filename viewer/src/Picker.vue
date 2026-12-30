<script setup lang="ts">
import {computed,ref,nextTick,onUnmounted,watch} from 'vue'
import {Check,ChevronDown,Sun,Moon,Monitor} from '@lucide/vue'

defineOptions({inheritAttrs:false})
type Choice={label:string,value:string,disabled?:boolean}
const props=defineProps<{modelValue:string,options:Choice[],label:string,disabled?:boolean,compact?:boolean,placeholder?:string}>()
const emit=defineEmits<{'update:modelValue':[value:string]}>()
const button=ref<HTMLButtonElement>(),menu=ref<HTMLElement>(),host=ref<HTMLElement>()
const expanded=ref(false),active=ref(-1),id='picker-'+crypto.randomUUID()
const style=ref<Record<string,string>>({})
const selected=computed(()=>props.options.find(o=>o.value===props.modelValue))
const icons:Record<string,typeof Sun>={light:Sun,dark:Moon,system:Monitor}
function place(){
 const anchor=button.value
 if(!anchor||!expanded.value)return
 const r=anchor.getBoundingClientRect()
 const parent=host.value?.tagName==='DIALOG'&&!host.value.classList.contains('search-modal')?host.value.getBoundingClientRect():null
 const top=Math.max(0,parent?.top||0)+8,edge=Math.min(innerHeight,parent?.bottom||innerHeight)-8
 const left=Math.max(0,parent?.left||0)+8,right=Math.min(innerWidth,parent?.right||innerWidth)-8
 const width=Math.min(right-left,Math.max(r.width,props.compact?160:180))
 const above=r.top-top,below=edge-r.bottom,up=below<Math.min(256,props.options.length*39+16)&&above>below
 style.value={width:width+'px',left:Math.max(left,Math.min(right-width,props.compact?r.right-width:r.left))+'px',
  maxHeight:Math.max(36,Math.min(296,(up?above:below)-6))+'px',
  ...(up?{bottom:innerHeight-r.top+5+'px'}:{top:r.bottom+5+'px'})}
}
function outside(e:Event){
 if(!(e.target instanceof Node)||menu.value?.contains(e.target)||button.value?.contains(e.target))return
 close()
}
function close(){
 expanded.value=false
 document.removeEventListener('pointerdown',outside,true)
 document.removeEventListener('focusin',outside,true)
 document.removeEventListener('scroll',outside,true)
 window.removeEventListener('resize',place)
}
function focusItem(i:number){
 active.value=i
 nextTick(()=>{const el=menu.value?.children[i] as HTMLElement
 if(el&&menu.value){
  if(el.offsetTop<menu.value.scrollTop)menu.value.scrollTop=el.offsetTop
  else if(el.offsetTop+el.offsetHeight>menu.value.scrollTop+menu.value.clientHeight)menu.value.scrollTop=el.offsetTop+el.offsetHeight-menu.value.clientHeight
 }})
}
function open(){
 if(props.disabled||!button.value)return
 host.value=button.value.closest('dialog')||document.body
 expanded.value=true
 place()
 const i=props.options.findIndex(o=>o.value===props.modelValue&&!o.disabled)
 focusItem(i<0?props.options.findIndex(o=>!o.disabled):i)
 document.addEventListener('pointerdown',outside,true)
 document.addEventListener('focusin',outside,true)
 document.addEventListener('scroll',outside,true)
 window.addEventListener('resize',place)
}
function pick(i:number){
 const choice=props.options[i]
 if(!choice||choice.disabled)return
 close()
 button.value?.focus({preventScroll:true})
 emit('update:modelValue',choice.value)
}
let prefix='',stamp=0
function key(e:KeyboardEvent){
 if(e.key==='Tab'){close();return}
 if(e.key==='Escape'&&expanded.value){e.stopPropagation();e.preventDefault();close();return}
 if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
 const nav=['ArrowDown','ArrowUp','Home','End'].includes(e.key)
 if(!nav&&e.key!=='Enter'&&e.key!==' '&&e.key.length!==1)return
 e.stopPropagation();e.preventDefault()
 if(e.key==='Enter'||e.key===' '){expanded.value?pick(active.value):open();return}
 if(!expanded.value)open()
 if(!nav){
  prefix=(Date.now()-stamp>600?'':prefix)+e.key.toLowerCase()
  stamp=Date.now()
  const i=props.options.findIndex(o=>!o.disabled&&o.label.toLowerCase().startsWith(prefix))
  if(i>=0)focusItem(i)
  return
 }
 const n=props.options.length,step=e.key==='ArrowUp'||e.key==='End'?-1:1
 let i=e.key==='Home'?-1:e.key==='End'?n:active.value
 for(let j=0;j<n;j++){
  i=(i+step+n)%n
  if(!props.options[i].disabled){focusItem(i);break}
 }
}
watch(()=>props.disabled,v=>{if(v)close()})
onUnmounted(close)
</script>
<template>
<button v-bind="$attrs" ref="button" type="button" class="pick-trigger" :class="{'pick-compact':compact}" role="combobox"
 :aria-label="label" :aria-expanded="expanded" :aria-controls="expanded?id:undefined" aria-haspopup="listbox"
 :aria-activedescendant="expanded&&active>=0?id+'-'+active:undefined" :disabled="disabled||!options.length"
 @click.stop="expanded?close():open()" @keydown="key">
 <component v-if="compact" :is="icons[modelValue]" :size="16"/>
 <span>{{selected?.label||placeholder||label}}</span><ChevronDown class="pick-caret" :size="15"/>
</button>
<Teleport v-if="expanded&&host" :to="host">
 <div class="pick-menu" :style="style" role="listbox" :id="id" :aria-label="label" ref="menu" @mousedown.prevent @click.stop>
  <div v-for="(o,i) in options" :key="i" role="option" :id="id+'-'+i" :aria-selected="o.value===modelValue"
    :aria-disabled="!!o.disabled" :class="{highlight:active===i}" @pointermove="!o.disabled&&(active=i)" @click="pick(i)">
   <component v-if="compact" :is="icons[o.value]" :size="16"/><span>{{o.label}}</span><Check v-if="o.value===modelValue" :size="16"/>
  </div>
 </div>
</Teleport>
</template>