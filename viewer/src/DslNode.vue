<script setup lang="ts">
import {foregroundOn,textInk,diagramInk} from './contrast.mts'
import Picker from './Picker.vue'
import {computed, inject, onMounted, onUnmounted, provide, ref} from 'vue';
import ArchiveIcon from './ArchiveIcon.vue';

type DNode = {type:string; tag?:string; attrs?:Record<string,unknown>; children?:DNode[]; html?:string; value?:string; source?:string; reason?:string;
  _images?:({src:string;alt:string}|null)[];_observed?:boolean;_localChoice?:number;
  _sharedImage?:boolean;_unavailable?:boolean[];_icon?:{data?:string;label:string};_copyText?:string;
  _index?:number; _binding?:string|null; _original?:unknown; _initial?:string|null; _decision?:boolean; _decisionButton?:boolean;
  _checklist?:{index:number;original:boolean}[]; _liveWidth?:boolean; _liveCount?:boolean; _liveReset?:boolean; _action?:unknown};
const props = withDefaults(defineProps<{node:DNode; scopeId?:string; messageId?:string; decisionForm?:boolean;
  listMarker?:string; listConnector?:string; listIndex?:number; listLength?:number}>(), {
  scopeId: 'local', messageId: 'message', decisionForm: false, listMarker: 'dot', listConnector: 'none', listIndex: 0, listLength: 1
});

const attrs = computed(() => props.node.attrs || {});
const demoAction=inject<(messageId:string,action:unknown,value:unknown)=>boolean>('archive-demo-action');
const demoError=ref(false);
const pressKey='archive.press.v1/'+JSON.stringify([props.scopeId,props.messageId]);
const pressed=ref<string|null>(null);
function pressSync(e:Event){
  const change=(e as CustomEvent).detail;
  if(change.key===pressKey)pressed.value=change.value;
}
if(props.node._localChoice!=null){
  try{pressed.value=localStorage.getItem(pressKey);}catch{}
  onMounted(()=>window.addEventListener('archive-choice',pressSync));
  onUnmounted(()=>window.removeEventListener('archive-choice',pressSync));
}
const isMarked=computed(()=>pressed.value===String(props.node._localChoice));
const copyFeedback=ref('');
let feedbackTimer:number|undefined;
onUnmounted(()=>clearTimeout(feedbackTimer));
async function press(){
  if(props.node._copyText){
    try{await navigator.clipboard.writeText(props.node._copyText);copyFeedback.value='已复制'}
    catch{copyFeedback.value='未能访问剪贴板'}
    clearTimeout(feedbackTimer);
    feedbackTimer=window.setTimeout(()=>copyFeedback.value='',1800);
    return;
  }
  if(props.node._localChoice==null){runDemo();return;}
  const value=isMarked.value?null:String(props.node._localChoice);
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:pressKey,value}}));
  try{
    if(value===null)localStorage.removeItem(pressKey);
    else localStorage.setItem(pressKey,value);
  }catch{demoError.value=true;}
}
const canInteract=computed(()=>Boolean(props.node._action&&demoAction&&!attr('disabled',false)));
function runDemo(value?:unknown) {
  if(canInteract.value) demoError.value=!demoAction?.(props.messageId,props.node._action,value);
}
function submitRow(event:KeyboardEvent) {
  if(event.isComposing || event.keyCode===229 || event.repeat || event.defaultPrevented ||
     event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
     !(event.target instanceof HTMLInputElement))return;
  const row=event.currentTarget as HTMLElement;
  const button=row.querySelector<HTMLButtonElement>(':scope > button[data-submit]:enabled');
  if(!button)return;
  event.preventDefault();
  button.click();
}
const inheritedChecklist=inject<{values:Record<number,boolean>; reset:()=>void}>('archive-checklist');
const checklistValues=ref<Record<number,boolean>>({});
const checklistPrefix='archive.v2/'+props.scopeId+'/'+props.messageId+'/checkbox/';
function setChecklist(index:number,value:boolean) {
  checklistValues.value={...checklistValues.value,[index]:value};
}
function handleChecklist(event:Event) {
  const {key,value}=(event as CustomEvent<{key:string;value:boolean|null}>).detail;
  const item=props.node._checklist?.find(entry=>key===checklistPrefix+entry.index);
  if(item) setChecklist(item.index,value ?? item.original);
}
function resetChecklist() {
  for(const item of props.node._checklist||[]) {
    const key=checklistPrefix+item.index;
    const value=item.original?false:null;
    try {
      if(value===null) localStorage.removeItem(key);
      else localStorage.setItem(key,String(value));
    } catch { checkboxProblem.value='保存失败，刷新后可能丢失勾选。'; }
    window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key,value}}));
  }
}
if(props.node._checklist) {
  for(const item of props.node._checklist) {
    let saved:null|string=null;
    try {saved=localStorage.getItem(checklistPrefix+item.index);} catch { /* Use the archived state. */ }
    setChecklist(item.index,saved===null?item.original:saved==='true');
  }
  provide('archive-checklist',{get values(){return checklistValues.value;},reset:resetChecklist});
}
const checklistTotal=computed(()=>Object.keys(inheritedChecklist?.values||{}).length);
const checklistDone=computed(()=>Object.values(inheritedChecklist?.values||{}).filter(Boolean).length);
function attr(name:string, fallback:unknown = undefined) {
  const wanted = name.toLowerCase();
  const key = Object.keys(attrs.value).find(item => item.toLowerCase() === wanted);
  return key === undefined || attrs.value[key] === undefined ? fallback : attrs.value[key];
}
const num = (value:unknown, fallback:number) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const token = (value:unknown, fallback=0) => num(value, fallback) * 4;
const px = (value:unknown, fallback:string) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'number') return value <= 16 ? token(value) + 'px' : value + 'px';
  return /^-?\d+(\.\d+)?$/.test(String(value)) ? String(value) + 'px' : String(value);
};
const palette:Record<string,string> = {
  surface:'var(--surface)', 'surface-secondary':'var(--ink-fcfcfc,#fcfcfc)', 'surface-tertiary':'var(--ink-f3f3f3,#f3f3f3)',
  secondary:'var(--muted)', success:'#008635', info:'#0285ff', warning:'#d97706', danger:'#dc2626'
};
function color(value:unknown, fallback='inherit') {
  if (!value) return fallback;
  return palette[String(value)] || String(value);
}
function radius(value:unknown) {
  return ({none:'0',sm:'4px',md:'8px',lg:'12px',xl:'16px','full':'9999px'} as Record<string,string>)[String(value || '')] || String(value || '');
}
function borderCss(value:unknown) {
  if (!value) return {};
  if (value === true) return {border:'1px solid rgba(0,0,0,.1)'};
  if (typeof value === 'object') {
    const item = value as Record<string,unknown>;
    return {border:(num(item.size,1))+'px solid '+color(item.color,'rgba(0,0,0,.1)')};
  }
  return {border:String(value)};
}
function styleFor(node:DNode) {
  const a = attrs.value;
  const style:Record<string,string|number> = {};
  const tag = node.tag;
  if (tag === 'card') style.gap = token(a.gap,3) + 'px';
  if (tag === 'row') {
    if(a.radius)style.borderRadius=radius(a.radius);
    Object.assign(style,borderCss(a.border));
    if(a.background)style.backgroundColor=color(a.background);
    if(a.flex!==undefined)style.flex=String(a.flex);
    if(a.gap!==undefined)style.gap=token(a.gap,2)+'px';
    if (a.align) style.alignItems = String(a.align);
    if (a.justify) style.justifyContent = String(a.justify);
    if (a.wrap) style.flexWrap = 'wrap';
  }
  if (tag==='row'||tag==='box'||tag==='pressable') {
    if (a.padding && typeof a.padding === 'object') {
      const p = a.padding as Record<string,unknown>;
      if (p.x !== undefined) style.paddingLeft = style.paddingRight = token(p.x,0) + 'px';
      if (p.y !== undefined) style.paddingTop = style.paddingBottom = token(p.y,0) + 'px';
      if (p.left !== undefined) style.paddingLeft = token(p.left,0) + 'px';
      if (p.right !== undefined) style.paddingRight = token(p.right,0) + 'px';
      if (p.top !== undefined) style.paddingTop = token(p.top,0) + 'px';
      if (p.bottom !== undefined) style.paddingBottom = token(p.bottom,0) + 'px';
    } else if (a.padding !== undefined) style.padding = tag==='row'?px(a.padding,'0'):token(a.padding,0)+'px';
  }
  if (tag === 'grid') {
    const cols = a.columns ?? 2;
    style.gridTemplateColumns = typeof cols === 'number' || /^\d+$/.test(String(cols))
      ? 'repeat(' + Number(cols) + ',minmax(0,1fr))' : String(cols);
    style.gap = token(a.gap,2) + 'px';
  }
  if(tag==='grid-item'&&Number(a.span)>1)style.gridColumn='span '+Number(a.span);
  if (tag === 'box'||tag==='pressable') {
    if(a.maxWidth!==undefined)style.maxWidth=px(a.maxWidth,'100%');
    if(a.wrap)style.flexWrap='wrap';
    if (a.direction) style.flexDirection = a.direction === 'row' ? 'row' : 'column';
    if (a.gap !== undefined) style.gap = token(a.gap,0) + 'px';
    if (a.radius) style.borderRadius = radius(a.radius);
    if (a.background) {
      style.backgroundColor = color(a.background,'transparent');
      if (!a.color) {
        const foreground = foregroundOn(a.background);
        if (foreground) { style.color = foreground; style.colorScheme = foreground==='#ffffff'?'dark':'light'; }
      }
    }
    Object.assign(style,borderCss(a.border));
    if (a.flex !== undefined) style.flex = typeof a.flex === 'number' ? String(a.flex) + ' 1 0%' : String(a.flex);
    if (a.width !== undefined) style.width = String(a.width) === '100%' ? '100%' : px(a.width,'auto');
    // Explicit box heights are CSS pixels. Gap and padding use spacing units.
    if (a.height !== undefined) style.height = tag==='box'&&typeof a.height==='number'?a.height+'px':px(a.height,'auto');
    if (a.size !== undefined) { style.width = px(a.size,'auto'); style.height = px(a.size,'auto'); }
    if (a.clip) style.overflow = 'hidden';
    if (a.align) style.alignItems = String(a.align);
    if (a.justify) style.justifyContent = String(a.justify);
    if (a.minHeight !== undefined) style.minHeight = px(a.minHeight,'auto');
  }
  if (tag === 'title') {
    if (a.textAlign) style.textAlign = String(a.textAlign);
    if (a.color) style.color = textInk(color(a.color));
  }
  if (tag === 'caption' || tag === 'text') {
    if (a.textAlign) style.textAlign = String(a.textAlign);
    if (a.color) style.color = textInk(color(a.color));
  }
  return style;
}
const componentStyle = computed<Record<string,string|number>>(() => ({
  ...styleFor(props.node),
  ...(props.node._liveWidth&&checklistTotal.value?{width:100*checklistDone.value/checklistTotal.value+'%'}:{})
}));

const vDiagramInk={
  mounted:diagramInk,
  updated(svg:SVGSVGElement){
    for(const label of svg.querySelectorAll('text'))label.style.removeProperty('fill');
    diagramInk(svg);
  }
};
function svgAttrs(source:Record<string,unknown>|undefined) {
  const result:Record<string,unknown> = {};
  for (const [key,value] of Object.entries(source || {})) {
    if (value === undefined) continue;
    const name = key.replace(/^xmlns:xlink$/,'xmlns:xlink')
      .replace(/^className$/,'class')
      .replace(/^textAnchor$/,'text-anchor').replace(/^fontSize$/,'font-size')
      .replace(/^fontWeight$/,'font-weight').replace(/^fontFamily$/,'font-family')
      .replace(/^fillOpacity$/,'fill-opacity').replace(/^fillRule$/,'fill-rule')
      .replace(/^strokeWidth$/,'stroke-width').replace(/^strokeOpacity$/,'stroke-opacity')
      .replace(/^strokeDasharray$/,'stroke-dasharray').replace(/^strokeLinecap$/,'stroke-linecap')
      .replace(/^strokeLinejoin$/,'stroke-linejoin').replace(/^dominantBaseline$/,'dominant-baseline')
      .replace(/^textDecoration$/,'text-decoration').replace(/^stopColor$/,'stop-color')
      .replace(/^stopOpacity$/,'stop-opacity').replace(/^clipPath$/,'clip-path')
      .replace(/^strokeMiterlimit$/,'stroke-miterlimit');
    if(!/^(on|innerhtml|outerhtml|src|style|is$|ref$|key$)/i.test(name)&&
      (!/href$/i.test(name)||/^#[\w-]+$/.test(String(value))))result[name] = value;
  }
  return result;
}

const radioOptions = computed(() => (props.node.children || []).filter(child => child.type === 'element' && child.tag === 'radio'));
const inlineOriginal = computed(()=>props.node._decision && props.node._original!=null &&
  radioLocal.value===null && !radioProblem.value && radioOptions.value.every(o=>
    o.children?.length===1 && o.children[0].type==='html' && !o.children[0].html?.includes('</p><p>')));
const radioExtras = computed(() => (props.node.children || []).filter(child => !(child.type === 'element' && child.tag === 'radio')));
const radioKey = computed(() => 'archive.v2/' + props.scopeId + '/' + props.messageId + '/radio/' + (props.node._index ?? 0));
const radioLocal = ref<string|null>(null);
const radioProblem = ref('');
if(props.node.tag==='radio-group')try {
  const saved = localStorage.getItem(radioKey.value);
  if (saved !== null && radioOptions.value.some(option => String(option.attrs?.value) === saved)) radioLocal.value = saved;
} catch { /* Storage is optional until the user changes a value. */ }
const radioSelected = computed(() => props.node._decision
  ? (radioLocal.value ?? (props.node._original == null ? null : String(props.node._original)))
  : props.node._initial);
function radioSync(event:Event) {
  const change = (event as CustomEvent<{key:string;value:string|null}>).detail;
  if (change.key === radioKey.value) radioLocal.value = change.value;
}
function radioKeydown(e:KeyboardEvent){
 if(!['ArrowDown','ArrowUp','ArrowRight','ArrowLeft','Home','End'].includes(e.key))return
 const group=e.currentTarget as HTMLElement
 const options=Array.from(group.querySelectorAll<HTMLButtonElement>(':scope > .ds-radio-option > .ds-radio-button:not(:disabled)'))
 const at=options.indexOf(e.target as HTMLButtonElement)
 if(at<0)return
 e.preventDefault()
 const n=options.length
 const target=options[e.key==='Home'?0:e.key==='End'?n-1:(at+(['ArrowUp','ArrowLeft'].includes(e.key)?n-1:1))%n]
 target.focus();target.click()
}
function labelToggle(e:MouseEvent){
 if(!(e.target as HTMLElement).closest('a,button,input,select,textarea,[role=button]')&&!window.getSelection()?.toString())toggleCheckbox()
}
function chooseRadio(value:string) {
  const original = props.node._original == null ? null : String(props.node._original);
  const next = original !== null && value === original ? null : value;
  radioLocal.value = next;
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:radioKey.value,value:next}}));
  try {
    if (next === null) localStorage.removeItem(radioKey.value);
    else localStorage.setItem(radioKey.value,next);
  } catch { radioProblem.value = '保存失败，刷新后可能丢失这次修改。'; }
}
function clearRadio() {
  radioLocal.value = null;
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:radioKey.value,value:null}}));
  try { localStorage.removeItem(radioKey.value); }
  catch { radioProblem.value = '清除失败，请重试。'; }
}

const checkboxKey = computed(() => 'archive.v2/' + props.scopeId + '/' + props.messageId + '/checkbox/' + (props.node._index ?? 0));
const checkboxLocal = ref<boolean|null>(null);
const checkboxProblem = ref('');
if(props.node.tag==='checkbox')try {
  const saved = localStorage.getItem(checkboxKey.value);
  if (saved === 'true') checkboxLocal.value = true;
  else if (saved === 'false') checkboxLocal.value = false;
} catch { /* handled when toggled */ }
const checkboxSelected = computed(() => props.node._action ? Boolean(attr('checked',props.node._original)) :
  checkboxLocal.value ?? Boolean(props.node._original));
function checkboxSync(event:Event) {
  const change = (event as CustomEvent<{key:string;value:boolean|null}>).detail;
  if (change.key === checkboxKey.value) checkboxLocal.value = change.value;
}
function toggleCheckbox() {
  if(attr("disabled",false))return;
  if(props.node._action) {runDemo(!checkboxSelected.value);return;}
  const original = Boolean(props.node._original);
  const nextValue = !checkboxSelected.value;
  const next = nextValue === original ? null : nextValue;
  checkboxLocal.value = next;
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:checkboxKey.value,value:next}}));
  try {
    if (next === null) localStorage.removeItem(checkboxKey.value);
    else localStorage.setItem(checkboxKey.value,String(next));
  } catch { checkboxProblem.value = '保存失败，刷新后可能丢失勾选。'; }
}

const textareaKey = computed(() => 'archive.v2/' + props.scopeId + '/' + props.messageId + '/textarea/' + (props.node._index ?? 0));
const noteLocal = ref<string|null>(null);
const noteProblem = ref('');
if(props.node.tag==='textarea')try { noteLocal.value = localStorage.getItem(textareaKey.value); } catch { /* optional */ }
const demoNote=computed(()=>Boolean(props.node._action&&!props.node._decision));
const noteValue = computed(() => demoNote.value?String(attr('value','')):noteLocal.value ?? (typeof props.node._original === 'string' ? props.node._original : ''));
function noteSync(event:Event) {
  const change = (event as CustomEvent<{key:string;value:string|null}>).detail;
  if (change.key === textareaKey.value) noteLocal.value = change.value;
}
function saveNote(event:Event) {
  const value = (event.target as HTMLTextAreaElement).value;
  if(demoNote.value){runDemo(value);return;}
  noteLocal.value = value;
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:textareaKey.value,value}}));
  try { localStorage.setItem(textareaKey.value,value); }
  catch { noteProblem.value = '补充意见保存失败。'; }
}
function clearNote() {
  noteLocal.value = null;
  window.dispatchEvent(new CustomEvent('archive-choice',{detail:{key:textareaKey.value,value:null}}));
  try { localStorage.removeItem(textareaKey.value); } catch { /* ignore */ }
}

function subscribe(handler:(e:Event)=>void){
  onMounted(()=>window.addEventListener('archive-choice',handler));
  onUnmounted(()=>window.removeEventListener('archive-choice',handler));
}
if(props.node._checklist)subscribe(handleChecklist);
if(props.node.tag==='radio-group')subscribe(radioSync);
if(props.node.tag==='checkbox')subscribe(checkboxSync);
if(props.node.tag==='textarea')subscribe(noteSync);

function parseMaybe(value:unknown,fallback:unknown) {
  if (typeof value !== 'string') return value ?? fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}
const segmentOptions = computed(() => {
  const raw = attr('options', parseMaybe(attr('options'), []));
  const list = Array.isArray(raw) ? raw : [];
  return list.map((item:unknown,index:number) => {
    if (item && typeof item === 'object') {
      const object = item as Record<string,unknown>;
      return {value:String(object.value ?? index),label:String(object.label ?? object.value ?? index)};
    }
    return {value:String(item),label:String(item)};
  });
});
const segmentSelected = computed(() => String(attr('value', segmentOptions.value[0]?.value ?? '')));
const selectOptions = computed(() => {
  const raw = parseMaybe(attr('options', []), []);
  return (Array.isArray(raw) ? raw : []).map((item:unknown,index:number) => {
    if (item && typeof item === 'object') {
      const object = item as Record<string,unknown>;
      return {value:String(object.value ?? index),label:String(object.label ?? object.value ?? index)};
    }
    return {value:String(item),label:String(item)};
  });
});
const pieIndex=ref<number|null>(null);
const pieColors=['#539af8','#6bc67f','#ef8b57','#f8d45d','#b897f4','#67b6d5'];
const pie=computed(()=>{
  const total=chart.value.columns.reduce((sum,c)=>sum+Math.max(c.value,0),0);
  let start=0;
  return chart.value.columns.map((c,i)=>{
    const share=total?100*Math.max(c.value,0)/total:0;
    const color=pieColors[i%pieColors.length];
    const gap=Math.min(share/2,100/720);
    const offset=-start;
    start+=share;
    return {...c,share,color,offset,i,arc:share-gap};
  });
});
const legend=computed(()=>[...pie.value].sort((a,b)=>a.x<b.x?-1:a.x>b.x?1:0));
const chart = computed(() => {
  const content = attr('content', {});
  if (!content || typeof content !== 'object') return {columns:[],prefix:'',max:1};
  const data = Array.isArray((content as Record<string,unknown>).data) ? (content as Record<string,unknown>).data as Record<string,unknown>[] : [];
  const series = Array.isArray((content as Record<string,unknown>).series) ? (content as Record<string,unknown>).series as Record<string,unknown>[] : [];
  const config=content as Record<string,unknown>;
  const key = String(config.valueKey||series[0]?.dataKey || 'value');
  const xKey = String((content as Record<string,unknown>).xKey || config.nameKey || 'service');
  const columns = data.map(row => ({value:num(row[key],0),x:String(row[xKey] ?? '')}));
  return {columns,prefix:String(series[0]?.valuePrefix || ''),max:Math.max(...columns.map(column => column.value),1)};
});
function cellStyle(node:DNode) {
  const result:Record<string,string> = {};
  if (attr('align')) result.textAlign = String(attr('align'));
  if (attr('width')) result.width = String(attr('width'));
  return result;
}
const asyncQueries = computed(() => {
  const raw = parseMaybe(attr('query', []), []);
  if (Array.isArray(raw)) return raw.map(String);
  return raw ? [String(raw)] : [];
});
const headingLevel = computed(() => props.node.tag || 'div');
const plainLabel = computed(() => plainText(props.node.children || []).replace(/\s+/g,' ').trim().slice(0,120));
function plainText(nodes:DNode[]):string {
  return nodes.map(child => child.type === 'text' ? child.value || '' : child.type === 'html' ? (child.html || '').replace(/<[^>]+>/g,' ') : child.children ? plainText(child.children) : '').join(' ');
}
const semanticColors = new Set(['default','secondary','success','info','warning','danger']);
const badgeStyle = computed(() => {
  const value = String(attr('color','default'));
  return semanticColors.has(value) ? undefined : {background:value,color:foregroundOn(value)||'inherit'};
});
</script>

<template>
  <div v-if="node.type==='html'" class="ds-rich" v-html="node.html"></div>
  <span v-else-if="node.type==='unresolved'" class="ds-unresolved" :title="node.reason">〔动态内容未恢复〕</span>
  <template v-else-if="node.type==='element'">
    <div v-if="node.tag==='card'" class="ds-card" :class="{'ds-decision-card':node._decision}" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :decision-form="node._decision || decisionForm"/>
    </div>
    <div v-else-if="node.tag==='row'" class="ds-row" @keydown.enter="submitRow" :class="{'auto-x':attrs.gap==null}" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :decision-form="decisionForm"/>
    </div>
    <div v-else-if="node.tag==='box'" class="ds-box" :data-scheme="componentStyle.colorScheme" :class="{'auto-y':attrs.gap==null&&attrs.direction!=='row','auto-x':attrs.gap==null&&attrs.direction==='row'}" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :decision-form="decisionForm"/>
    </div>
    <div v-else-if="node.tag==='grid'" class="ds-grid" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :decision-form="decisionForm"/>
    </div>
    <div v-else-if="node.tag==='grid-item'" class="ds-grid-item auto-y" :class="{'ds-transparent':node.children?.length===1&&!attrs.span}" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :decision-form="decisionForm"/>
    </div>
    <component v-else-if="node.tag==='title'" :is="'div'" class="ds-title" :data-size="attr('size','md')" :data-weight="attr('weight','semibold')" :data-tabular="attr('tabularNums',false)?'true':undefined" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </component>
    <div v-else-if="node.tag==='caption'" class="ds-caption" :style="componentStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </div>
    <div v-else-if="node.tag==='text'" class="ds-text" :data-size="attr('size','md')" :data-weight="attr('weight','regular')" :data-tabular="attr('tabularNums',false)?'true':undefined" :style="componentStyle">
      <span v-if="node._liveCount && checklistTotal" data-checklist-count>{{checklistDone}} / {{checklistTotal}}</span>
      <template v-else><DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/></template>
    </div>
    <span v-else-if="node.tag==='badge'" class="ds-badge" :data-color="String(attr('color','default'))" :style="badgeStyle">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </span>
    <hr v-else-if="node.tag==='divider'" class="ds-divider">
    <span v-else-if="node.tag==='spacer'" class="ds-spacer" aria-hidden="true"></span>
    <ArchiveIcon v-else-if="node.tag==='icon'" :name="String(attr('name','circle'))" :color="String(attr('color','default'))" :size="String(attr('size','md'))"/>

    <section v-else-if="node.tag==='radio-group'" class="ds-radio-group" :data-direction="attr('direction','col')" :data-decision="node._decision?'true':undefined" role="radiogroup" aria-label="单选" @keydown="radioKeydown">
      <div v-for="(option,index) in radioOptions" :key="String(option.attrs?.value ?? index)" class="ds-radio-option" :class="{selected:radioSelected===String(option.attrs?.value),interactive:node._decision||canInteract}" @click="node._decision ? chooseRadio(String(option.attrs?.value)) : runDemo(String(option.attrs?.value))">
        <button type="button" class="ds-radio-button" role="radio" :disabled="!node._decision&&!canInteract" :aria-checked="radioSelected===String(option.attrs?.value)" :aria-label="String(option.attrs?.value)">
          <span class="ds-radio-dot"></span>
        </button>
        <div class="ds-radio-content">
          <DslNode v-for="(child,childIndex) in option.children" :key="childIndex" :node="child" :scope-id="scopeId" :message-id="messageId"/>
        </div>
        <small v-if="inlineOriginal && radioSelected===String(option.attrs?.value)" class="ds-original-mark">{{node._observed?'采集选态':'原始选态'}}</small>
      </div>
      <DslNode v-for="(extra,index) in radioExtras" :key="'extra-'+index" :node="extra" :scope-id="scopeId" :message-id="messageId" :decision-form="decisionForm"/>
      <div v-if="node._decision && !inlineOriginal" class="ds-state-bar">
        <span class="ds-state-symbol" :data-local="radioLocal!==null?'true':undefined"></span>
        <span role="status">{{node._original==null?(node._observed?'采集时未选':'原始选态未知'):(node._observed?'采集选态 · ':'原始选态 · ')+node._original}}<template v-if="radioLocal!==null">　<span class="ds-local-label">本地修改 · {{radioLocal}}</span></template></span>
        <button v-if="radioLocal!==null" type="button" class="ds-clear" @click.stop="clearRadio">清除本地修改</button>
        <span v-if="radioProblem" role="alert">{{radioProblem}}</span>
      </div>
    </section>

    <div v-else-if="node.tag==='checkbox'" class="ds-checkbox-row" :class="{'ds-checkbox-local':checkboxLocal!==null,'ds-checkbox-struck':checkboxSelected&&attr('lineThrough',false)}" :data-decision="node._decision?'true':undefined">
      <button type="button" class="ds-checkbox" role="checkbox" :disabled="Boolean(attr('disabled',false))" :aria-checked="checkboxSelected" :data-state="checkboxSelected?'checked':'unchecked'" :aria-label="plainLabel" @click="toggleCheckbox">
        <svg v-if="checkboxSelected" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.2 2.8 2.8 6.2-6.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div class="ds-checkbox-content" @click.stop="labelToggle">
        <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
      </div>
      <span v-if="checkboxProblem" role="alert">{{checkboxProblem}}</span>
    </div>

    <label v-else-if="node.tag==='label'" class="ds-label">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </label>
    <div v-else-if="node.tag==='textarea'" class="ds-textarea-wrap">
      <textarea class="ds-textarea" :rows="Number(attr('rows',2))" :style="{minHeight:(Number(attr('rows',2))*20+20)+'px'}" :placeholder="String(attr('placeholder',''))" :value="noteValue" @input="saveNote"></textarea>
      <button v-if="demoNote&&noteLocal!==null&&noteLocal!==noteValue" type="button" class="ds-clear" @click="runDemo(noteLocal)">恢复旧版草稿</button>
      <div v-if="noteLocal!==null && node._decision" class="ds-note-local"><span role="status">本地补充意见已保存</span><button type="button" class="ds-clear" @click="clearNote">清除</button></div>
      <span v-if="noteProblem" role="alert">{{noteProblem}}</span>
    </div>
    <button v-else-if="node.tag==='button'" type="button" class="ds-button" :data-uniform="attrs.uniform||undefined" :data-submit="attrs.submit&&node._action?true:undefined" :aria-label="attrs.uniform&&attrs.submit?'提交本地表单':undefined" :data-variant="String(attr('variant','solid'))" :data-color="String(attr('color','primary'))" :data-size="String(attr('size','lg'))" :data-block="attr('block',false)?'true':undefined" :aria-pressed="node._localChoice!=null?isMarked:undefined" :disabled="Boolean(attrs.disabled)||(!node._copyText&&node._localChoice==null&&!node._liveReset&&!canInteract)" @click="node._liveReset ? inheritedChecklist?.reset() : press()" :title="node._decisionButton?'原对话提交动作在离线查看器中不会向 ChatGPT 发送消息':undefined">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
      <span v-if="copyFeedback" role="status">{{copyFeedback}}</span>
    </button>

    <div v-else-if="node.tag==='list'" class="ds-list" :data-marker="String(attr('marker','dot'))" :data-connector="String(attr('connector','none'))" :style="{gap:(attr('gap')===undefined?'12px':token(attr('gap'),3)+'px')}">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId" :list-marker="String(attr('marker','dot'))" :list-connector="String(attr('connector','none'))" :list-index="index" :list-length="node.children?.length || 1"/>
    </div>
    <div v-else-if="node.tag==='list-item'" class="ds-list-item" :data-marker="listMarker" :data-connector="listConnector" :data-last="listIndex===listLength-1?'true':undefined">
      <span class="ds-list-marker" aria-hidden="true">{{listMarker==='number' ? listIndex+1 : ''}}</span>
      <div class="ds-list-content">
        <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
      </div>
    </div>

    <svg v-else-if="node.tag==='svg'" class="ds-svg" v-diagram-ink v-bind="svgAttrs(node.attrs)" xmlns="http://www.w3.org/2000/svg">
      <template v-for="(child,index) in node.children" :key="index">
        <template v-if="child.type==='text'">{{child.value}}</template>
        <DslNode v-else :node="child" :scope-id="scopeId" :message-id="messageId"/>
      </template>
    </svg>
    <component v-else-if="/^svg-(g|path|rect|circle|line|polyline|polygon|ellipse|text|tspan|defs|marker|lineargradient|radialgradient|stop|clippath|mask|use|image|foreignobject)$/.test(node.tag||'')" :is="node.tag?.slice(4)" v-bind="svgAttrs(node.attrs)">
      <template v-for="(child,index) in node.children" :key="index">
        <template v-if="child.type==='text'">{{child.value}}</template>
        <DslNode v-else :node="child" :scope-id="scopeId" :message-id="messageId"/>
      </template>
    </component>

    <div v-else-if="node.tag==='asyncimagegroup'" class="ds-async-group" :data-layout="String(attr('layout','carousel'))" :style="{aspectRatio:String(attr('aspectRatio','5:3')).replace(':',' / ')}">
      <div v-for="(_,index) in Math.max(node._images?.length||0,asyncQueries.length,1)" :key="index" class="ds-async-placeholder">
        <img v-if="node._images?.[index]" :src="node._images[index]?.src" :alt="node._images[index]?.alt||asyncQueries[index]">
        <template v-else-if="node._unavailable?.[index]"><span class="ds-original-unavailable">原页图片不可用</span></template>
        <template v-else><ArchiveIcon name="image" :size="'2xl'"/><span>原始动态图片未随本地归档保存</span><small>{{asyncQueries[index]}}</small></template>
      </div>
    </div>
    <div v-else-if="node.tag==='asyncimage'" class="ds-async-image" :style="{aspectRatio:String(attr('aspectRatio','16:9')).replace(':',' / '),maxWidth:attr('maxWidth')?px(attr('maxWidth'),'100%'):undefined,'--radius':attr('radius')==='none'?'0':radius(attr('radius','xl'))}">
      <template v-if="node._images?.[0]">
        <img :src="node._images[0].src" :alt="node._images[0].alt||String(attr('query',''))">
        <span v-if="node._sharedImage" class="shared-image-note" title="相同图片查询仅归档了一张，无法核实此图位的原图">复用同一张归档图</span>
      </template>
      <span v-else-if="node._unavailable?.[0]" class="ds-original-unavailable" :title="String(attr('query',''))">原页图片不可用</span>
      <template v-else><ArchiveIcon name="image" :size="'2xl'"/><span>动态图片未归档</span><small>{{attr('query','')}}</small></template>
    </div>

    <div v-else-if="node.tag==='segmented-control'" class="ds-segmented" role="tablist" :aria-label="String(attr('label','选项'))" :data-size="String(attr('size','md'))">
      <button v-for="option in segmentOptions" :key="option.value" type="button" role="tab" :aria-selected="segmentSelected===option.value" :data-active="segmentSelected===option.value?'true':undefined" :disabled="!canInteract" @click="runDemo(option.value)">{{option.label}}</button>
    </div>
    <Picker v-else-if="node.tag==='select'" class="ds-select" :label="String(attr('label','选择'))" :model-value="String(attr('value',selectOptions[0]?.value??''))" :options="selectOptions" :disabled="!canInteract" @update:model-value="runDemo"/>
    <input v-else-if="node.tag==='input'" class="ds-input" :type="attr('inputType')==='number'?'number':'text'" :value="String(attr('value',''))" :placeholder="String(attr('placeholder',''))" :disabled="!canInteract" @input="runDemo(($event.target as HTMLInputElement).value)">
    <div v-else-if="node.tag==='slider'" class="ds-slider" :aria-label="String(attr('label','滑块'))" :aria-disabled="!canInteract">
      <input type="range" :min="Number(attr('min',0))" :max="Number(attr('max',100))" :step="Number(attr('step',1))" :value="Number(attr('value',0))" :disabled="!canInteract" @input="runDemo(Number(($event.target as HTMLInputElement).value))">
      <span>{{attr('value',0)}}</span>
    </div>
    <div v-else-if="node.tag==='chart'&&(attrs.content as any)?.chartType==='pie'" class="ds-pie" aria-label="饼图">
      <div class="pie-ring">
        <svg viewBox="0 0 300 300" aria-hidden="true" @mouseleave="pieIndex=null">
          <circle v-for="item in pie" :key="item.i" cx="150" cy="150" r="113.28" fill="none"
            :stroke="item.color" stroke-width="72.96" pathLength="100"
            :stroke-dasharray="item.arc+' '+(100-item.arc)" :stroke-dashoffset="item.offset"
            :opacity="pieIndex===null||pieIndex===item.i?1:0.45" @mouseenter="pieIndex=item.i" @click="pieIndex=item.i"/>
        </svg>
        <output v-if="pieIndex!==null&&pie[pieIndex]">{{pie[pieIndex].x}}<b>{{pie[pieIndex].value.toLocaleString()}}</b>{{pie[pieIndex].share.toFixed(1)}}%</output>
      </div>
      <div class="pie-key"><button v-for="item in legend" :key="item.i" type="button"
        :aria-label="item.x+' '+item.value+' '+item.share.toFixed(1)+'%'"
        @focus="pieIndex=item.i" @blur="pieIndex=null" @mouseenter="pieIndex=item.i" @mouseleave="pieIndex=null"
        @click="pieIndex=item.i" @keydown.esc="pieIndex=null"><i :style="{background:item.color}"/>{{item.x}}</button></div>
    </div>
    <div v-else-if="node.tag==='chart'" class="ds-chart" role="img" :aria-label="chart.columns.map(c=>c.x+' '+chart.prefix+c.value).join('，')">
      <div class="ds-chart-bars">
        <div v-for="(column,index) in chart.columns" :key="index" class="ds-chart-column">
          <span class="ds-chart-value">{{chart.prefix}}{{column.value}}</span>
          <div class="ds-chart-bar" :style="{height:(Math.max(4,column.value/chart.max*100))+'%'}"></div>
          <span class="ds-chart-label">{{column.x}}</span>
        </div>
      </div>
    </div>
    <div v-else-if="node.tag==='table'" class="ds-table-wrap"><table class="ds-table"><DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/></table></div>
    <tr v-else-if="node.tag==='table-row'" :class="{'ds-table-header':node.children?.some(child=>child.type==='element'&&child.tag==='table-cell'&&child.attrs?.header)}">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </tr>
    <td v-else-if="node.tag==='table-cell'" :style="cellStyle(node)">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
    </td>
    <div v-else-if="node.tag==='pressable'" class="ds-pressable" :class="{'auto-y':attrs.gap==null}" :style="componentStyle"
      :role="node._localChoice!=null||canInteract?'button':undefined" :tabindex="node._localChoice!=null||canInteract?0:undefined"
      :aria-pressed="node._localChoice!=null?isMarked:undefined" :title="node._localChoice!=null?'仅在本地标记，再次点击取消':undefined"
      @click.stop="press" @keydown.enter.self.prevent="press" @keydown.space.self.prevent="press">
      <DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/>
      <small v-if="isMarked">本地标记 · 点击取消</small>
    </div>
    <span v-else-if="node.tag==='entity'">{{attr('value')}}</span>
    <section v-else-if="node.tag==='writingblock'" class="ds-writing"><DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/></section>
    <s v-else-if="node.tag==='strikethrough'"><DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/></s>
    <span v-else-if="node.tag==='cite'&&node._icon" class="ds-source"><img v-if="node._icon.data" alt="" :src="node._icon.data">{{node._icon.label}}</span>
    <sup v-else-if="node.tag==='cite'" class="ds-citation">[{{attr('ref','引用')}}]</sup>
    <span v-else class="ds-fragment"><DslNode v-for="(child,index) in node.children" :key="index" :node="child" :scope-id="scopeId" :message-id="messageId"/></span>
  </template>
  <template v-else>{{node.value}}</template>
  <span v-if="demoError" role="status">此示例的联动规则无法离线解析。</span>
</template>
