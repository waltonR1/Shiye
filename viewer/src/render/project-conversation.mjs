import {resolveFileCitation,resolveWebCitation} from './file-citations.mjs'
import {renderMarkdown} from '../../../scripts/chat-render.mjs';
import {componentText} from '../../../scripts/chat-render.mjs';
import {parseDsl,protectedRanges} from './dsl-parser.mjs';
import {evaluateExpression,skipBalanced} from './dsl-evaluator.mjs';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const colorClass = value => {
  const color = String(value || 'default').toLowerCase();
  return ['default', 'secondary', 'success', 'info', 'warning', 'danger'].includes(color) ? color : 'default';
};

function plainText(nodes) {
  let result = '';
  for (const node of nodes || []) {
    if (node.type === 'text' || node.type === 'html') result += node.value ?? '';
    else if (node.type === 'element') result += plainText(node.children);
  }
  return result;
}

function inlineElementHtml(node) {
  const attrs = node.attrs || {};
  if(node.tag==='entity')return '<span class="ds-entity">'+escapeHtml(attrs.value)+'</span>';
  if(node.tag==='filecite'){
    const {name,range,status,links}=node._file
    const title=[name,range,status].filter(Boolean).join(' · ')
    return '<button type="button" class="ds-filecite'+(links?' web-cite':'')+'" data-filecite="'+node._fileIndex+'" aria-haspopup="dialog" aria-label="'+escapeHtml(title)+'" title="'+escapeHtml(title)+'"><span>'+escapeHtml(name)+'</span></button>'
  }
  if(node.tag==='memorycite')return '<sup class="ds-citation">[记忆引用]</sup>';
  if (node.tag === 'badge') {
    return '<span class="ds-badge" data-color="' + colorClass(attrs.color) + '">' +
      escapeHtml(plainText(node.children).trim()) + '</span>';
  }
  if (node.tag === 'icon') {
    const mark = attrs.name==='check'?'✓':attrs.name==='x'?'✕':String(attrs.name||'图标');
    return '<span class="ds-inline-icon" data-color="' + colorClass(attrs.color) +
      '" title="' + escapeHtml(attrs.name || '图标') + '">' + escapeHtml(mark) + '</span>';
  }
  if (node.tag === 'br') return '<br>';
  if (node.tag === 'strikethrough') return '<s>' + escapeHtml(plainText(node.children)) + '</s>';
  if (node.tag === 'cite') return node._icon?'<span class="ds-source">'+(node._icon.data?'<img alt="" src="'+escapeHtml(node._icon.data)+'">':'')+escapeHtml(node._icon.label)+'</span>':'<sup class="ds-citation">[' + escapeHtml(attrs.ref || '引用') + ']</sup>';
  if (['caption', 'text', 'title'].includes(node.tag)) {
    return '<span class="ds-inline-' + node.tag + '">' +
      escapeHtml(plainText(node.children).trim()) + '</span>';
  }
  return escapeHtml(plainText(node.children));
}

function decorateRenderedHtml(html) {
  let output = html.replace(/<pre><code(?: class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_match, language, code) => {
      const label = !language || ['text', 'plaintext', 'txt'].includes(language.toLowerCase())
        ? '纯文本' : language;
      return '<div class="md-code-block"><div class="md-code-head"><span>' + escapeHtml(label) +
        '</span><span class="md-code-actions" aria-hidden="true">自动换行　复制</span></div>' +
        '<pre><code' + (language ? ' class="language-' + escapeHtml(language) + '"' : '') + '>' +
        code + '</code></pre></div>';
    });
  return output.replace(/<table>/g, '<div class="md-table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>');
}

function renderNarrative(nodes) {
  if (!nodes.length) return '';
  let markdown = '';
  const inline = [];
  for (const node of nodes) {
    if (node.type === 'text') markdown += node.value;
    else if (node.type === 'element') {
      markdown += 'ARCHIVEINLINECOMPONENT' + String(inline.length).padStart(4, '0') + 'END';
      inline.push(inlineElementHtml(node));
    }
  }
  let html = decorateRenderedHtml(renderMarkdown(markdown));
  inline.forEach((fragment, index) => {
    html = html.split('ARCHIVEINLINECOMPONENT' + String(index).padStart(4, '0') + 'END').join(fragment);
  });
  return html;
}

function finalizeComponentChildren(children) {
  const merged = [];
  for (const child of children) {
    if (child.type === 'text') {
      if (!child.value) continue;
      if (merged.at(-1)?.type === 'text') merged.at(-1).value += child.value;
      else merged.push({...child});
    } else if (child.type !== 'empty') merged.push(child);
  }
  // Inline entities can split a single Markdown span across sibling nodes.
  for(let i=0;i<merged.length;i++){
    if(merged[i].type!=='text'&&merged[i].tag!=='entity')continue;
    let end=i+1;
    while(end<merged.length&&(merged[end].type==='text'||merged[end].tag==='entity'))end++;
    if(end-i<2)continue;
    const run=merged.slice(i,end).map(n=>n.type==='text'?
      {...n,value:n.value.replace(/^[ \t]+/gm,'')}:n);
    merged.splice(i,end-i,{type:'html',value:run.map(n=>n.attrs?.value??n.value).join(''),html:renderNarrative(run)});
  }
  return merged.map(child => {
    if(child.tag==='filecite')return {type:'html',value:child._file.name,html:inlineElementHtml(child)}
    if (child.type !== 'text') return child;
    // Indentation before component text is template formatting, not authored
    // content. Removing it prevents a line such as "      **Title**" from
    // being interpreted by CommonMark as an indented code block.
    const value = child.value.split('\n').map(line => line.trimStart()).join('\n').trim();
    if (!value.trim()) return {type: 'empty'};
    return {type: 'html', value, html: decorateRenderedHtml(renderMarkdown(value))};
  }).filter(child => child.type !== 'empty');
}

function hasConfirmButton(node) {
  if (!node) return false;
  if (node.type === 'element' && node.tag === 'button' &&
      (node._decisionButton || /^确认/.test(plainText(node.children).trim()))) return true;
  return (node.children || []).some(hasConfirmButton);
}

function markDecisionDescendants(node) {
  if (!node) return;
  if (node.type === 'element' && ['radio-group', 'checkbox', 'textarea'].includes(node.tag)) node._decision = true;
  for (const child of node.children || []) markDecisionDescendants(child);
}

function makeContext(message, options) {
  const observed = options.observedStates?.[message.id] || {};
  return {
    message, options, fileCites:[], env: Object.create(null), stateBindings: {},icons:observed.icons||[],
    radioIndex: 0, checkboxIndex: 0, textareaIndex: 0, choiceIndex:0, repeatedImages:new WeakMap(), images:[...(observed.images||[])],
    observedRadios: observed.radios || [], observedCheckboxes: observed.checkboxes || [],
    metaRoot: message.metadata?.view_state?.root || {}, unresolved: new Map(),
    stats: {expressions: 0, resolvedExpressions: 0, components: {}, svg: 0, loops: 0, conditionals: 0}
  };
}

function recordUnresolved(ctx, node, error) {
  const source = node?.source ?? String(node?.value ?? '');
  const reason = error?.message || String(error);
  const key = source + '\n' + reason;
  if (!ctx.unresolved.has(key)) ctx.unresolved.set(key, {source, reason});
  return {type: 'unresolved', source, reason};
}

function initializeBindings(nodes, ctx) {
  for (const node of nodes) {
    if (node.type !== 'body') {
      if (node.children?.length) initializeBindings(node.children, ctx);
      for (const branch of node.branches || []) initializeBindings(branch.children, ctx);
      if (node.alternate?.length) initializeBindings(node.alternate, ctx);
      continue;
    }
    const source = node.source.trim();
    const state = source.match(/^const\s+\[\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*,\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*\]\s*=\s*DIL\.useState\(([\s\S]*)\)$/u);
    if (state) {
      try {
        ctx.env[state[1]] = Object.hasOwn(ctx.options.localState||{},state[1])
          ? ctx.options.localState[state[1]] : Object.hasOwn(ctx.metaRoot,state[1])
            ? ctx.metaRoot[state[1]] : evaluateExpression(state[3], ctx.env);
        ctx.stateBindings[state[2]] = state[1];
        // A setter passed through a list is only a symbolic name.
        ctx.env[state[2]]=state[2];
      } catch (error) {
        ctx.unresolved.set(source + '\n' + error.message, {source, reason: error.message});
      }
      continue;
    }
    const constant = source.match(/^const\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*([\s\S]+)$/u);
    if (constant) {
      try { ctx.env[constant[1]] = evaluateExpression(constant[2], ctx.env); }
      catch (error) { ctx.unresolved.set(constant[1] + '\n' + error.message, {source: constant[1], reason: error.message}); }
    }
  }
}

function evaluateNodes(nodes, ctx, env, svgMode = false) {
  const result = [];
  for (const node of nodes) {
    if (node.type === 'body') continue;
    if (node.source?.startsWith('{@')) continue;
    if (node.type === 'text') { result.push({type: 'text', value: node.value}); continue; }
    if (node.type === 'expression') {
      ctx.stats.expressions++;
      try {
        const value = evaluateExpression(node.source, env);
        ctx.stats.resolvedExpressions++;
        if (value !== undefined && value !== null) result.push({type: 'text', value: typeof value === 'object' ? JSON.stringify(value) : String(value),
          _countBinding: node.source.match(/^(\w+)\.length$/)?.[1]});
      } catch (error) { result.push(recordUnresolved(ctx, node, error)); }
      continue;
    }
    if (node.type === 'each') {
      ctx.stats.loops++;
      try {
        const list = evaluateExpression(node.source, env);
        if (!Array.isArray(list)) throw new Error('each 数据不是数组');
        list.forEach((item, index) => {
          const childEnv = Object.assign(Object.create(null), env);
          childEnv[node.item] = item;
          childEnv[node.index] = index;
          result.push(...evaluateNodes(node.children, ctx, childEnv, svgMode));
        });
      } catch (error) { result.push(recordUnresolved(ctx, node, error)); }
      continue;
    }
    if (node.type === 'if') {
      ctx.stats.conditionals++;
      let selected = null;
      try {
        for (const branch of node.branches) {
          if (branch.test === null || evaluateExpression(branch.test, env)) { selected = branch; break; }
        }
      } catch (error) {
        result.push(recordUnresolved(ctx, {source: node.branches[0]?.test || 'if'}, error));
        continue;
      }
      if (selected) result.push(...evaluateNodes(selected.children, ctx, env, svgMode));
      continue;
    }
    if (node.type === 'unsupported') {
      result.push(recordUnresolved(ctx, node, new Error('此动态模板块尚未恢复')));
      continue;
    }
    if (node.type === 'element') result.push(resolveElement(node, ctx, env, svgMode));
  }
  return result;
}

function resolveAttrs(rawAttrs, ctx, env) {
  const attrs = {};
  for (const attr of rawAttrs) {
    if (/^on[A-Z]/.test(attr.name) || ['key', 'ref'].includes(attr.name)) continue;
    if (attr.kind === 'literal') { attrs[attr.name] = attr.value; continue; }
    ctx.stats.expressions++;
    try {
      attrs[attr.name] = evaluateExpression(attr.value, env);
      ctx.stats.resolvedExpressions++;
    } catch { /* Missing style/demo values are rendered with fallbacks. */ }
  }
  return attrs;
}

function bindingFor(rawAttrs, name) {
  const raw = rawAttrs.find(attr => attr.name === name && attr.kind === 'expression')?.value || '';
  return raw.match(/^[\p{L}_$][\p{L}\p{N}_$]*$/u)?.[0] || null;
}

function resolveElement(node, ctx, env) {
  const rawAttrs = node.attrs || [];
  const attrs = resolveAttrs(rawAttrs, ctx, env);
  const resolved = {type: 'element', tag: node.tag, attrs, children: [], svg: node.svg};
  if(node.tag==='filecite'){
    const ref=String(rawAttrs.find(a=>a.name==='ref')?.value||'')
    const i=ctx.fileCites.length
    resolved._fileIndex=i
    resolved._file=ctx.options.savedCites?.[i]?.ref===ref?ctx.options.savedCites[i]:
      ctx.webMarkers?.has(ref)?resolveWebCitation(ctx.message,ctx.webMarkers.get(ref),ref):
      resolveFileCitation(ctx.message,ctx.options.records||[],ref,attrs)
    ctx.fileCites.push(resolved._file)
  }
  if(node.tag==='cite'){
    const citationId=attrs.refs?.[0]||rawAttrs.find(a=>a.name==='ref')?.value;
    const refs=attrs.refs||[citationId];
    resolved._icon=ctx.icons.find(i=>JSON.stringify(i.refs)===JSON.stringify(refs))||
      ctx.icons.find(i=>i.refs.includes(citationId));
  }
  if(['segmented-control','select','slider','input','textarea','checkbox','button','radio-group','pressable','form'].includes(node.tag)) {
    const event=node.tag==='form'?'onSubmit':['button','pressable'].includes(node.tag)?'onClick':'onChange';
    let handler=rawAttrs.find(attr=>attr.name===event)?.value;
    if((node.tag==='pressable'||node.tag==='button'&&/issueNewTurn\(\s*["'`]Q\d+[^"'\n`]*选择\s*[A-Z]/.test(handler||''))&&
      /GenUI\.issueNewTurn\s*\(/.test(handler||''))resolved._localChoice=ctx.choiceIndex++;
    if(/^\w+\.\w+$/.test(handler||'')){
      try{handler=evaluateExpression(handler,env);}catch{handler=null;}
    }
    if(node.tag==='form'&&typeof handler==='string'){
      const guarded=handler.match(/^\(\)\s*=>\s*\{\s*if\((\w+)\.trim\(\)\)\{([\s\S]*)\}\s*\}$/);
      if(guarded)handler=String(env[guarded[1]]??'').trim()?'()=>{'+guarded[2]+'}':null;
    }
    // Resolve only the argument of an explicit copy action as data.
    const copy=node.tag==='button'&&typeof handler==='string'&&handler.match(/^\s*\(\s*\)\s*=>\s*GenUI\.copy\(([\s\S]+)\)\s*;?\s*$/);
    if(copy){
      try{
        const text=evaluateExpression(copy[1],env);
        if(typeof text==='string'&&text.length)resolved._copyText=text;
      }catch{/* Leave unsupported actions disabled. */}
    }
    const action=readStateAction(handler,ctx.stateBindings);
    if(action) {
      const captured=Object.fromEntries(Object.entries(env).filter(([,value])=>value!==undefined&&typeof value!=='function'));
      resolved._action={...action,env:captured};
    }
  }
  ctx.stats.components[node.tag] = (ctx.stats.components[node.tag] || 0) + 1;
  if (node.tag.startsWith('svg-')) {
    resolved.children = evaluateNodes(node.children, ctx, env, true);
    return resolved;
  }
  if (node.tag === 'svg') {
    ctx.stats.svg++;
    resolved.children = evaluateNodes(node.children, ctx, env, true);
    return resolved;
  }
  if (node.tag === 'radio-group') {
    resolved._index = ctx.radioIndex++;
    resolved._binding = bindingFor(rawAttrs, 'value');
    resolved._initial = attrs.value === undefined || attrs.value === null ? null : String(attrs.value);
  }
  if (node.tag === 'checkbox') {
    resolved._index = ctx.checkboxIndex++;
    const observed = ctx.observedCheckboxes[resolved._index];
    resolved._original = typeof observed === 'boolean' ? observed : Boolean(attrs.checked ?? attrs.defaultChecked ?? false);
    resolved._binding = bindingFor(rawAttrs, 'checked');
    resolved._listBinding = rawAttrs.find(attr=>attr.name==='checked')?.value?.match?.(/^(\w+)\.includes\(\w+\)$/)?.[1];
  }
  if (node.tag === 'textarea') {
    resolved._index = ctx.textareaIndex++;
    resolved._binding = bindingFor(rawAttrs, 'value');
    const metadataValue = resolved._binding ? ctx.metaRoot[resolved._binding] : undefined;
    resolved._original = typeof metadataValue === 'string' ? metadataValue : null;
  }
  if (node.tag === 'button' && /GenUI\.issueNewTurn/.test(rawAttrs.find(attr => attr.name === 'onClick')?.value || '')) {
    resolved._decisionButton = true;
  }
  const children=evaluateNodes(node.children, ctx, env, false);
  if(node.tag==='text'&&children.map(child=>child.value||'').join('').trim().match(/^\d+\s*\/\s*\d+$/)) {
    resolved._countBinding=children.find(child=>child._countBinding)?._countBinding;
  }
  resolved.children = finalizeComponentChildren(children);
  if (node.tag === 'radio-group') {
    // Loops and conditional options only exist after evaluating the children.
    const optionValues = resolved.children.filter(c => c.tag === 'radio' && c.attrs?.value != null)
      .map(c => String(c.attrs.value));
    const observedValue = ctx.observedRadios[resolved._index];
    resolved._observed=observedValue!==undefined;
    const metadataValue = resolved._binding ? ctx.metaRoot[resolved._binding] : undefined;
    const candidate = observedValue !== undefined ? observedValue : metadataValue;
    resolved._original = candidate != null && optionValues.includes(String(candidate)) ? String(candidate) : null;
  }
  if(node.tag==='form'){
    for(const child of resolved.children)if(child.tag==='button'&&child.attrs?.submit)child._action=resolved._action;
    resolved.tag='row';
  }
  if(node.tag==='asyncimage'||node.tag==='asyncimagegroup'){
    const queries=Array.isArray(attrs.query)?attrs.query:[attrs.query];
    const index=ctx.images.findIndex(item=>item.key===JSON.stringify(attrs.query));
    let binding=index<0?null:ctx.images.splice(index,1)[0];
    // Only share a single local image across iterations of the very same template.
    // Never infer an image from another message, query or explicitly failed slot.
    if(node.tag==='asyncimage'&&typeof attrs.query==='string'&&attrs.query){
      const cached=ctx.repeatedImages.get(node);
      if(binding){
        ctx.repeatedImages.set(node,cached===undefined && binding.images?.[0]?.src && !binding.unavailable?.[0]?binding:null);
      }else if(cached?.key===JSON.stringify(attrs.query)){
        binding=cached;
        resolved._sharedImage=true;
      }
    }
    resolved._images=binding?.images||queries.map(()=>null);
    resolved._unavailable=binding?.unavailable;
  }
  if(node.tag==='box') resolved._widthBinding=rawAttrs.find(attr=>attr.name==='width')?.value?.match?.(/^\x60\$\{(\w+)\.length\s*\/\s*\w+\.length\s*\*\s*100\}%\x60$/)?.[1];
  if(node.tag==='button') {
    const setter=rawAttrs.find(attr=>attr.name==='onClick')?.value?.match?.(/^\(\)\s*=>\s*(\w+)\(\[\]\)$/)?.[1];
    if(setter) resolved._resetBinding=ctx.stateBindings[setter];
  }
  if(node.tag==='card') {
    const descendants=[];
    function collect(children) {
      for(const child of children) {
        if(child.tag==='card') continue;
        descendants.push(child);
        collect(child.children||[]);
      }
    }
    collect(resolved.children);
    const groups=[...new Set(descendants.map(child=>child._listBinding).filter(Boolean))];
    if(groups.length===1) {
      const binding=groups[0];
      const checks=descendants.filter(child=>child._listBinding===binding);
      const counters=descendants.filter(child=>child._countBinding===binding);
      const bars=descendants.filter(child=>child._widthBinding===binding);
      if(checks.length&&counters.length&&bars.length) {
        resolved._checklist=checks.map(child=>({index:child._index,original:child._original}));
        for(const child of counters) child._liveCount=true;
        for(const child of bars) child._liveWidth=true;
        for(const child of checks) delete child._action;
        for(const child of descendants) if(child._resetBinding===binding) {child._liveReset=true;delete child._action;}
      }
    }
  }
  if (node.tag === 'card' && hasConfirmButton(resolved)) {
    resolved._decision = true;
    for (const child of resolved.children) markDecisionDescendants(child);
  }
  return resolved;
}

function readStateAction(handler,bindings) {
  if(typeof handler!=='string') return null;
  if(Object.hasOwn(bindings,handler)) return {steps:[{name:bindings[handler]}]};
  const arrow=handler.match(/^(?:\(\s*(\w*)\s*\)|(\w+))\s*=>\s*([\s\S]+)$/);
  if(!arrow) return null;
  let body=arrow[3].trim();
  if(body.startsWith('{')&&body.endsWith('}')) body=body.slice(1,-1).trim();
  const steps=[];
  try {
    while(body) {
      const local=body.match(/^const\s+(\w+)\s*=\s*([^;]+);/);
      if(local){
        // Only parse a local value, never execute an archived statement.
        const expression=local[2].replace(/\.split\(\/\\n\/\)/g,'.split("\\n")');
        steps.push({local:local[1],expression});
        body=body.slice(local[0].length).trim();
        continue;
      }
      let guard;
      if(/^if\s*\(/.test(body)){
        const begin=body.indexOf('('),end=skipBalanced(body,begin,'(',')');
        guard=body.slice(begin+1,end-1).trim();
        if(!guard)return null;
        body=body.slice(end).trim();
      }
      const call=body.match(/^(\w+)\s*\(/);
      if(!call||!Object.hasOwn(bindings,call[1])) return null;
      const start=call[0].length-1;
      const end=skipBalanced(body,start,'(',')');
      steps.push({name:bindings[call[1]],guard,expression:body.slice(start+1,end-1)});
      const tail=body.slice(end).trim();
      if(tail&&!tail.startsWith(';')) return null;
      body=tail.slice(1).trim();
    }
  } catch {return null;}
  return steps.length?{steps,input:arrow[1]||arrow[2]}:null;
}

export function applyStateAction(action,current,value) {
  const next=Object.assign(Object.create(null),current);
  const locals=Object.create(null);
  for(const step of action.steps) {
    const env=Object.assign(Object.create(null),action.env,next,locals);
    if(action.input) env[action.input]=value;
    if(step.guard&&!evaluateExpression(step.guard,env))continue;
    if(step.local){locals[step.local]=evaluateExpression(step.expression,env);continue;}
    // Only the exact adjacent pair exchange pattern is supported.
    const swap=step.expression?.replace(/\s/g,'').match(/^(\w+)=>\{const(\w+)=\[\.\.\.\1\];\[\2\[(\w+)([+-]1)?\],\2\[\3([+-]1)?\]\]=\[\2\[\3\5\],\2\[\3\4\]\];return\2\}$/);
    if(swap){
      const items=env[step.name],index=env[swap[3]];
      const a=index+Number(swap[4]||0),b=index+Number(swap[5]||0);
      if(!Array.isArray(items)||!Number.isInteger(index)||Math.abs(a-b)!==1||Math.min(a,b)<0||Math.max(a,b)>=items.length)throw Error('无效的顺序变更');
      const copy=items.slice();
      [copy[a],copy[b]]=[items[b],items[a]];
      next[step.name]=copy;
      continue;
    }
    const evaluated=step.expression===undefined?value:evaluateExpression(step.expression,env);
    next[step.name]=typeof evaluated==='function'?evaluated(env[step.name]):evaluated;
  }
  return next;
}

export function updateMessage(message,state,recovery) {
  return projectAssistantMessage({id:message.id,content:message.details.content,
    metadata:{view_state:{root:message.interaction?.metaRoot||{}}}},
  {recovery,savedCites:message.fileCites,observedStates:{[message.id]:message.interaction?.observed||{}},localState:{...message.interaction?.observed?.initial,...state}});
}

function projectAssistantMessage(message, options) {
  const source = (message.content?.parts || []).filter(part => typeof part === 'string').join('\n\n');
  try {return renderAssistant(message,options,source);}
  catch(error){
    return {blocks:[{html:escapeHtml(source)}],projection:{fallback:true,parseError:error.message,
      unresolved:[{source:'组件渲染',reason:error.message}],stats:{components:{}}}};
  }
}

function renderAssistant(message, options, source) {
  const ctx = makeContext(message, options);
  if(source.includes('\ue200genui\ue202')){
    const protectedCode=protectedRanges(source)
    const markers=ctx.webMarkers=new Map()
    source=source.replace(/\ue200genui\ue202([^\ue201]+)\ue201/g,(raw,json,offset)=>{
      if(protectedCode.some(([a,b])=>offset>=a&&offset<b))return raw
      try{if(!JSON.parse(json)?.citation)return raw}catch{return raw}
      const ref='web-'+offset
      markers.set(ref,raw)
      return '<FileCite ref="'+ref+'"/>'
    })
  }
  let parsed;
  try { parsed = parseDsl(source,{recovery:options.recovery}); }
  catch (error) {
    return {
      blocks: [{html: decorateRenderedHtml(renderMarkdown(componentText(source)))}],
      projection: {fallback: true, parseError: error.message, unresolved: [{source: '模板解析', reason: error.message}], stats: ctx.stats}
    };
  }
  initializeBindings(parsed, ctx);
  const blocks = [];
  for (const root of parsed) {
    if (root.type === 'body') continue;
    if (root.type === 'text') {
      const narrative = evaluateNodes(parseDsl(root.value, {rootOnly: false}), ctx, ctx.env, false);
      const html = renderNarrative(narrative);
      if (html.trim()) blocks.push({html});
      continue;
    }
    if (root.type === 'element') { blocks.push({component: resolveElement(root, ctx, ctx.env)}); continue; }
    const evaluated = evaluateNodes([root], ctx, ctx.env, false);
    for (const item of evaluated) {
      if (item.type === 'element') blocks.push({component: item});
      else if (item.type === 'text') {
        const html = renderNarrative([item]);
        if (html.trim()) blocks.push({html});
      } else if (item.type === 'unresolved') blocks.push({unresolved: item});
    }
  }
  return {blocks, ...(ctx.fileCites.length?{fileCites:ctx.fileCites}:{}), projection: {unresolved: [...ctx.unresolved.values()], stats: ctx.stats}};
}

function projectUserMessage(message) {
  const source = (message.content?.parts || []).filter(part => typeof part === 'string').join('\n\n');
  const html = decorateRenderedHtml(renderMarkdown(source));
  return {blocks: html.trim() ? [{html}] : [], projection: {unresolved: [], stats: {components: {}, expressions: 0, resolvedExpressions: 0, svg: 0, loops: 0, conditionals: 0}}};
}

export function projectConversation(archive, options = {}) {
  if (typeof archive?.conversation?.id !== 'string' || !Array.isArray(archive.messages)) {
    throw Error('请选择本地结构化对话 JSON');
  }
  options={...options,records:archive.records||archive.messages};
  const diagnostics = {messages: 0, fallbackMessages: 0, unresolvedExpressions: 0, components: {}};
  const messages = archive.messages.map(message => {
    const content = message.content || {};
    const role = message.author?.role || '';
    const source = (Array.isArray(content.parts) ? content.parts : [])
      .map(part => typeof part === 'string' ? part : '［非文本资源，参见原始记录］').join('\n\n');
    const isFinalAssistant = role === 'assistant' && ['text','multimodal_text'].includes(content.content_type) && (message.channel === 'final' || !message.channel);
    const projected = role === 'user' ? projectUserMessage(message)
      : isFinalAssistant ? projectAssistantMessage(message, options)
      : {blocks: source.trim() ? [{html: decorateRenderedHtml(renderMarkdown(componentText(source)))}] : [], projection: {unresolved: [], stats: {components: {}, expressions: 0, resolvedExpressions: 0, svg: 0, loops: 0, conditionals: 0}}};
    diagnostics.messages++;
    if (projected.projection.fallback) diagnostics.fallbackMessages++;
    diagnostics.unresolvedExpressions += projected.projection.unresolved.length;
    for (const [tag, count] of Object.entries(projected.projection.stats.components || {})) {
      diagnostics.components[tag] = (diagnostics.components[tag] || 0) + count;
    }
    return {
      id: message.id, role, type: content.content_type, channel: message.channel, time: message.create_time,
      blocks: projected.blocks, source, ...(projected.fileCites?{fileCites:projected.fileCites}:{}),
      questions: [...new Set([...source.matchAll(/\bQ(\d{3})(?!\d)/g)].map(match => match[1]))],
      details: {content, attachments: message.metadata?.attachments || []},
      interaction: {metaRoot:message.metadata?.view_state?.root||{},observed:options.observedStates?.[message.id]},
      projection: projected.projection
    };
  });
  return {id: archive.conversation.id, title: archive.conversation.title, messages, diagnostics};
}

