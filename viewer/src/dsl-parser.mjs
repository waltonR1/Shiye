// Parser for the small Svelte/JSX-like component language embedded in the
// archived assistant messages. The parser is structural only: it builds data,
// and does not run event handlers or embed executable template output.

import {skipBalanced} from './dsl-evaluator.mjs';

const componentTags = new Set([
  'card', 'row', 'box', 'grid', 'grid-item', 'title', 'caption', 'text', 'badge',
  'divider', 'spacer', 'icon', 'list', 'list-item', 'radio-group', 'radio',
  'textarea', 'button', 'checkbox', 'label', 'svg', 'asyncimagegroup', 'asyncimage',
  'segmented-control', 'input', 'select', 'slider', 'pressable', 'strikethrough',
  'chart', 'table', 'table-row', 'table-cell', 'cite','filecite', 'br','form','entity','memorycite','link','writingblock'
]);
const svgTags = new Set([
  'g', 'path', 'rect', 'circle', 'line', 'polyline', 'polygon', 'ellipse', 'text',
  'tspan', 'defs', 'marker', 'lineargradient', 'radialgradient', 'stop', 'clippath',
  'mask', 'use', 'image', 'foreignobject'
]);
const voidTags = new Set(['divider', 'spacer', 'input', 'slider', 'chart', 'cite','filecite', 'br', 'asyncimage']);

function decodeEntities(value) {
  return value
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

export function protectedRanges(source) {
  const ranges = [];
  const lines = source.split('\n');
  let offset = 0;
  let fence = null;
  let fenceStart = 0;
  const plainRanges = [];
  for (const line of lines) {
    if (!fence) {
      const opening = line.match(/^\s*(`{3,}|~{3,})/);
      if (opening) {
        fence = {char: opening[1][0], length: opening[1].length};
        fenceStart = offset;
      } else {
        plainRanges.push([offset, offset + line.length]);
      }
    } else {
      const closing = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
        ranges.push([fenceStart, offset + line.length]);
        fence = null;
      }
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fenceStart, source.length]);
  for (const [start, end] of plainRanges) {
    const segment = source.slice(start, end);
    for (const match of segment.matchAll(/(`+)([^\n]*?)\1/g)) {
      ranges.push([start + match.index, start + match.index + match[0].length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

function parseAttributes(raw) {
  const attrs = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length || raw[i] === '/') break;
    const start = i;
    while (i < raw.length && !/[\s=/>]/.test(raw[i])) i++;
    const name = raw.slice(start, i);
    if (!name) { i++; continue; }
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] !== '=') { attrs.push({name, kind: 'literal', value: true}); continue; }
    i++;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] === '"' || raw[i] === "'") {
      const quote = raw[i++];
      const valueStart = i;
      while (i < raw.length && raw[i] !== quote) {
        if (raw[i] === '\\') i += 2;
        else i++;
      }
      attrs.push({name, kind: 'literal', value: decodeEntities(raw.slice(valueStart, i))});
      if (raw[i] === quote) i++;
      continue;
    }
    if (raw[i] === '{') {
      const end = skipBalanced(raw, i, '{', '}');
      attrs.push({name, kind: 'expression', value: raw.slice(i + 1, end - 1).trim()});
      i = end;
      continue;
    }
    const valueStart = i;
    while (i < raw.length && !/[\s>]/.test(raw[i])) i++;
    attrs.push({name, kind: 'literal', value: decodeEntities(raw.slice(valueStart, i))});
  }
  return attrs;
}

function findTagEnd(source, start) {
  let quote = null;
  let braces = 0;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') { braces++; continue; }
    if (c === '}') { braces--; continue; }
    if (c === '>' && braces === 0) return i;
  }
  throw new Error('组件开始标签没有结束');
}

export function parseDsl(source, {rootOnly = true, recovery} = {}) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const protected_ = protectedRanges(text);
  let protectedIndex = 0;
  function isProtected(position) {
    while (protectedIndex < protected_.length && protected_[protectedIndex][1] <= position) protectedIndex++;
    return protectedIndex < protected_.length && protected_[protectedIndex][0] <= position && position < protected_[protectedIndex][1];
  }

  function readElement(tag, svgContext) {
    const lower = tag.toLowerCase();
    if (!(componentTags.has(lower) || (svgContext && svgTags.has(lower)))) throw new Error('未识别组件 ' + tag);
    if (text[index_] !== '<') throw new Error('Expected <');
    index_++;
    const nameMatch = text.slice(index_).match(/^[A-Za-z][\w:-]*/);
    index_ += nameMatch[0].length;
    const end = findTagEnd(text, index_);
    let rawAttrs = text.slice(index_, end);
    index_ = end + 1;
    const selfClosing = /\/\s*$/.test(rawAttrs);
    if (selfClosing) rawAttrs = rawAttrs.replace(/\/\s*$/, '');
    const attrs = parseAttributes(rawAttrs);
    const canonical = (svgContext || lower === 'svg') && svgTags.has(lower) && lower !== 'svg'
      ? 'svg-' + lower : lower;
    const isSvg = canonical === 'svg';
    const node = {type: 'element', tag: canonical, attrs, children: [], svg: isSvg};
    if (selfClosing || voidTags.has(lower)) return node;
    const result = readNodes(stop => stop.type === 'closing' && stop.tag.toLowerCase() === lower, isSvg || svgContext, false);
    node.children = result.nodes;
    // Only layout containers may survive an interrupted control header.
    if (!result.stop && recovery?.cut && ['card','row','grid','grid-item','box'].includes(lower)) return node;
    if (result.stop?.type !== 'closing') throw new Error('组件 <' + tag + '> 缺少结束标签');
    consumeStop(result.stop);
    return node;
  }

  function readControl(rootOnly = false, svgContext = false) {
    if (text.startsWith('{#each', index_)) {
      const headerStart = index_;
      const headerEnd = skipBalanced(text, headerStart, '{', '}');
      const header = text.slice(headerStart + 6, headerEnd - 1).trim();
      index_ = headerEnd;
      const match = header.match(/^([\s\S]+?)\s+as\s+([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?\s*$/);
      const node = {type: 'each', source: match ? match[1].trim() : header, item: match?.[2] || 'item', index: match?.[3] || 'i', children: [], alternate: []};
      if (!match) node.error = '无法解析 each 头部';
      const result = readNodes(stop => stop.type === 'each-end' || stop.type === 'block-else', svgContext, rootOnly);
      node.children = result.nodes;
      consumeStop(result.stop);
      if (result.stop?.type === 'block-else') {
        const alternate = readNodes(stop => stop.type === 'each-end', svgContext, rootOnly);
        node.alternate = alternate.nodes;
        consumeStop(alternate.stop);
      }
      return node;
    }
    if (text.startsWith('{#if', index_)) {
      const headerStart = index_;
      const headerEnd = skipBalanced(text, headerStart, '{', '}');
      const header = text.slice(headerStart + 4, headerEnd - 1).trim();
      index_ = headerEnd;
      const node = {type: 'if', branches: []};
      let test = header;
      while (true) {
        const result = readNodes(stop => ['block-else', 'if-else-if', 'if-end'].includes(stop.type), svgContext, rootOnly);
        node.branches.push({test, children: result.nodes});
        const stop = result.stop;
        consumeStop(stop);
        if (!stop || stop.type === 'if-end') break;
        test = stop.type === 'block-else' ? null : stop.test;
      }
      return node;
    }
    return null;
  }

  function inspectStop() {
    if (text.startsWith('{/each}', index_)) return {type: 'each-end'};
    if (text.startsWith('{:else}', index_)) return {type: 'block-else'};
    if (text.startsWith('{/if}', index_)) return {type: 'if-end'};
    if (text.startsWith('{:else if ', index_)) {
      const end = skipBalanced(text, index_, '{', '}');
      return {type: 'if-else-if', test: text.slice(index_ + 9, end - 1).trim()};
    }
    if (text.startsWith('</', index_)) {
      const match = text.slice(index_ + 2).match(/^([A-Za-z][\w:-]*)\s*>/);
      if (match) return {type: 'closing', tag: match[1], length: match[0].length + 2};
    }
    return null;
  }

  function consumeStop(stop) {
    if (!stop) return;
    if (stop.type === 'closing') index_ += stop.length;
    else if (stop.type === 'each-end') index_ += 7;
    else if (stop.type === 'if-end') index_ += 5;
    else if (stop.type === 'block-else') index_ += 7;
    else if (stop.type === 'if-else-if') index_ = skipBalanced(text, index_, '{', '}');
  }

  function readNodes(stopPredicate, svgContext = false, rootOnly = false) {
    const nodes = [];
    let buffer = '';
    const flush = () => {
      if (buffer) { nodes.push({type: 'text', value: decodeEntities(buffer)}); buffer = ''; }
    };
    while (index_ < text.length) {
      const stop = inspectStop();
      if (stop && stopPredicate(stop)) { flush(); return {nodes, stop}; }
      if (isProtected(index_)) { buffer += text[index_++]; continue; }
      if (text.startsWith('{#each', index_) || text.startsWith('{#if', index_)) {
        flush();
        if(recovery){
          try { skipBalanced(text,index_); }
          catch {
            recovery.cut=true;
            index_=text.length;
            return {nodes,stop:null};
          }
        }
        const node = readControl(rootOnly, svgContext);
        if (node) nodes.push(node); else buffer += text[index_++];
        continue;
      }
      if (text.startsWith('{@body', index_)) {
        flush();
        const end = skipBalanced(text, index_, '{', '}');
        nodes.push({type: 'body', source: text.slice(index_ + 6, end - 1).trim()});
        index_ = end;
        continue;
      }
      if (text[index_] === '{') {
        const end = skipBalanced(text, index_, '{', '}');
        const inside = text.slice(index_ + 1, end - 1);
        if (inside.startsWith('@') || inside.startsWith('#') || inside.startsWith('/') || inside.startsWith(':')) {
          flush();
          nodes.push({type: 'unsupported', source: text.slice(index_, end)});
        } else {
          flush();
          nodes.push({type: 'expression', source: inside.trim()});
        }
        index_ = end;
        continue;
      }
      if (text[index_] === '<') {
        const closing = text.startsWith('</', index_);
        if (closing) { buffer += text[index_++]; continue; }
        const match = text.slice(index_ + 1).match(/^([A-Za-z][\w:-]*)/);
        const lower = match?.[1].toLowerCase();
        const inlineAtRoot = new Set(['badge', 'icon', 'cite','filecite', 'strikethrough', 'text', 'title', 'caption','entity','memorycite','link']);
        const lineStart = text.lastIndexOf('\n', index_ - 1) + 1;
        const atLineStart = !text.slice(lineStart, index_).trim();
        const rootBlock = !inlineAtRoot.has(lower) || (['text', 'title', 'caption'].includes(lower) && atLineStart);
        // Keep inline attributes and their expressions intact until the narrative pass.
        if(rootOnly && !rootBlock && match){
          const start=index_;
          readElement(match[1],svgContext);
          buffer+=text.slice(start,index_);
          continue;
        }
        if (match && (!rootOnly || rootBlock) && (componentTags.has(lower) || (svgContext && svgTags.has(lower)))) {
          flush();
          nodes.push(readElement(match[1], svgContext));
          continue;
        }
      }
      buffer += text[index_++];
    }
    flush();
    return {nodes, stop: null};
  }

  const source_ = text;
  let index_ = 0;
  return readNodes(() => false, false, rootOnly).nodes;
}

export const dslTagNames = componentTags;

