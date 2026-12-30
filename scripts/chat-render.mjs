import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

const fencePattern = /^\s*(`{3,}|~{3,})(.*)$/;
const closeFencePattern = /^\s*(`{3,}|~{3,})\s*$/;

// Process text outside Markdown fences only. This keeps real code samples byte-for-byte as
// Markdown input and confines the UI-component text projection to the surrounding chat prose.
function transformOutsideFences(text, transform) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const output = [];
  let buffer = [];
  let fence = null;
  const flush = () => {
    if (!buffer.length) return;
    output.push(transform(buffer.join('\n')));
    buffer = [];
  };
  for (const line of lines) {
    if (!fence) {
      const opening = line.match(fencePattern);
      if (opening) {
        flush();
        fence = { char: opening[1][0], length: opening[1].length };
        output.push(line);
      } else {
        buffer.push(line);
      }
    } else {
      output.push(line);
      const closing = line.match(closeFencePattern);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) fence = null;
    }
  }
  flush();
  return output.join('\n');
}

const protectedInlineCode = [];
function protectInlineCode(chunk) {
  return chunk.replace(/(`+)([^\n]*?)\1/g, (whole, ticks, inner) => {
    const token = `ARCHIVEINLINECODETOKEN${String(protectedInlineCode.length).padStart(5, '0')}END`;
    protectedInlineCode.push(`${ticks}${inner}${ticks}`);
    return token;
  });
}

function restoreInlineCode(chunk) {
  return chunk.replace(/ARCHIVEINLINECODETOKEN(\d{5})END/g, (_whole, number) => protectedInlineCode[Number(number)]);
}

const componentTags = new Set([
  'radio', 'radio-group', 'caption', 'badge', 'box', 'row', 'text', 'card', 'title', 'icon',
  'grid-item', 'divider', 'rect', 'grid', 'button', 'svg', 'path', 'list-item', 'table-cell',
  'spacer', 'label', 'textarea', 'table-row', 'g', 'asyncimage', 'list', 'checkbox', 'table',
  'circle', 'segmented-control', 'defs', 'marker', 'select', 'line', 'input', 'slider',
  'strikethrough', 'pressable', 'asyncimagegroup', 'cite', 'chart'
]);

// Remove a JSX/Svelte-like component tag while respecting quoted strings and brace expressions.
// In particular, a naive /<[^>]*>/ fails on onClick={()=>...} because the arrow contains '>'.
function stripComponentTags(text) {
  let output = '';
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('<', cursor);
    if (start < 0) { output += text.slice(cursor); break; }
    const match = text.slice(start).match(/^<\/?([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/);
    if (!match || !componentTags.has(match[1].toLowerCase())) {
      output += text.slice(cursor, start + 1);
      cursor = start + 1;
      continue;
    }
    let quote = null;
    let braces = 0;
    let i = start + 1;
    for (; i < text.length; i++) {
      const char = text[i];
      if (quote) {
        if (char === '\\') { i++; continue; }
        if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
      if (char === '{') { braces++; continue; }
      if (char === '}') { if (braces > 0) braces--; continue; }
      if (char === '>' && braces === 0) break;
    }
    if (i >= text.length) {
      // Not a terminated tag: leave it as prose rather than deleting the rest of the message.
      output += text.slice(cursor, start + 1);
      cursor = start + 1;
      continue;
    }
    output += text.slice(cursor, start);
    cursor = i + 1;
  }
  return output;
}

export function componentText(markdown) {
  return transformOutsideFences(markdown, chunk => {
    const protectedChunk = protectInlineCode(chunk);
    // The API text is sometimes Markdown and sometimes Markdown mixed with UI component markup.
    // Dropping tags while retaining their text removes layout, styles and event handlers. Inline
    // and fenced code were protected above, and all authored prose is left unchanged.
    const stripped = stripComponentTags(protectedChunk);
    const cleaned = [];
    for (const rawLine of stripped.split('\n')) {
      const line = rawLine.trim();
      if (!line) {
        if (cleaned.length && cleaned.at(-1) !== '') cleaned.push('');
        continue;
      }
      // These are Svelte/renderer control lines, not authored prose. Some dynamic demo widgets
      // cannot be evaluated without executing component code; their raw source remains in JSON/MD.
      if (/^\{(?:@|#|\/|:)/.test(line)) continue;
      // Remaining braces outside protected inline/fenced code are reactive Svelte expressions
      // (counts, labels and demo state). They cannot be materialized without executing the
      // component, so omit those UI-only lines rather than exposing template code as chat text.
      if (/[{}]/.test(line)) continue;
      cleaned.push(line);
    }
    return restoreInlineCode(cleaned.join('\n'));
  }).replace(/\n{3,}/g, '\n\n').trim();
}

marked.use({ gfm: true, breaks: false });

export function renderMarkdown(markdown) {
  const rendered = marked.parse(markdown);
  return sanitizeHtml(rendered, {
    allowedTags: [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote',
      'ul', 'ol', 'li', 'strong', 'em', 'del', 'code', 'pre',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'sup', 'sub'
    ],
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: { a: (_tagName, attribs) => ({ tagName: 'a', attribs: { ...attribs, rel: 'noreferrer noopener' } }) },
    allowedAttributes: { a: ['href', 'title', 'rel'] }
  });
}

