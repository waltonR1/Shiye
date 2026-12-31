// A deliberately small expression evaluator for archived GenUI templates.
// It understands literals, bindings, arithmetic, conditionals and a whitelist of
// collection/string helpers. It never evaluates JavaScript with eval/new Function
// and never exposes browser or Node globals.

const BT = String.fromCharCode(96);

export class ExpressionUnavailable extends Error {
  constructor(expression, reason) {
    super('无法离线计算表达式：' + expression + (reason ? '（' + reason + '）' : ''));
    this.name = 'ExpressionUnavailable';
    this.expression = expression;
    this.reason = reason || '';
  }
}

const twoChar = new Set(['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '**']);
const threeChar = new Set(['===', '!==', '...']);
const operators = new Set(['+', '-', '*', '/', '%', '<', '>', '!', '?', ':']);

function decodeEscape(source, index) {
  const c = source[index];
  if (c === 'n') return ['\n', index + 1];
  if (c === 'r') return ['\r', index + 1];
  if (c === 't') return ['\t', index + 1];
  if (c === 'b') return ['\b', index + 1];
  if (c === 'f') return ['\f', index + 1];
  if (c === 'u') {
    if (source[index + 1] === '{') {
      const end = source.indexOf('}', index + 2);
      if (end < 0) throw new Error('Unicode escape is not terminated');
      return [String.fromCodePoint(parseInt(source.slice(index + 2, end), 16)), end + 1];
    }
    return [String.fromCharCode(parseInt(source.slice(index + 1, index + 5), 16)), index + 5];
  }
  if (c === 'x') return [String.fromCharCode(parseInt(source.slice(index + 1, index + 3), 16)), index + 3];
  if (c === '0') return ['\0', index + 1];
  return [c ?? '', index + 1];
}

function skipQuoted(source, start, quote) {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (source[i] === quote) return i + 1;
    i++;
  }
  throw new Error('字符串没有结束');
}

function skipTemplate(source, start) {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (source[i] === BT) return i + 1;
    if (source[i] === '$' && source[i + 1] === '{') {
      i = skipBalanced(source, i + 1, '{', '}');
      continue;
    }
    i++;
  }
  throw new Error('模板字符串没有结束');
}

export function skipBalanced(source, start, open = '{', close = '}') {
  if (source[start] !== open) throw new Error('Expected ' + open);
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'") { i = skipQuoted(source, i, c); continue; }
    if (c === BT) { i = skipTemplate(source, i); continue; }
    if (c === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error('注释没有结束');
      i = end + 2;
      continue;
    }
    if (c === open) depth++;
    if (c === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  throw new Error(open + ' 没有匹配的 ' + close);
}

function readTemplate(source, start) {
  const quasis = [];
  const expressions = [];
  let buffer = '';
  let i = start + 1;
  while (i < source.length) {
    const c = source[i];
    if (c === BT) {
      quasis.push(buffer);
      return {token: {type: 'template', value: {quasis, expressions}}, end: i + 1};
    }
    if (c === '\\') {
      const [value, next] = decodeEscape(source, i + 1);
      buffer += value;
      i = next;
      continue;
    }
    if (c === '$' && source[i + 1] === '{') {
      quasis.push(buffer);
      buffer = '';
      const end = skipBalanced(source, i + 1, '{', '}');
      expressions.push(source.slice(i + 2, end - 1));
      i = end;
      continue;
    }
    buffer += c;
    i++;
  }
  throw new Error('模板字符串没有结束');
}

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error('注释没有结束');
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let value = '';
      i++;
      while (i < source.length && source[i] !== c) {
        if (source[i] === '\\') {
          const [decoded, next] = decodeEscape(source, i + 1);
          value += decoded;
          i = next;
        } else value += source[i++];
      }
      if (source[i] !== c) throw new Error('字符串没有结束');
      tokens.push({type: 'string', value});
      i++;
      continue;
    }
    if (c === BT) {
      const {token, end} = readTemplate(source, i);
      tokens.push(token);
      i = end;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] || ''))) {
      const match = source.slice(i).match(/^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/);
      const raw = match[0];
      tokens.push({type: 'number', value: Number(raw)});
      i += raw.length;
      continue;
    }
    if (/[\p{L}_$]/u.test(c)) {
      const match = source.slice(i).match(/^[\p{L}_$][\p{L}\p{N}_$]*/u);
      tokens.push({type: 'ident', value: match[0]});
      i += match[0].length;
      continue;
    }
    const three = source.slice(i, i + 3);
    if (threeChar.has(three)) { tokens.push({type: 'punct', value: three}); i += 3; continue; }
    const two = source.slice(i, i + 2);
    if (two === '?.' && /[0-9]/.test(source[i + 2] || '')) {
      tokens.push({type: 'punct', value: '?'}); i++; continue;
    }
    if (twoChar.has(two)) { tokens.push({type: 'punct', value: two}); i += 2; continue; }
    if (operators.has(c) || '()[],.{}'.includes(c)) { tokens.push({type: 'punct', value: c}); i++; continue; }
    throw new Error('不支持的字符 ' + c);
  }
  tokens.push({type: 'eof', value: ''});
  return tokens;
}

const binaryPrecedence = {
  '??': 1, '||': 2, '&&': 3, '==': 4, '!=': 4, '===': 4, '!==': 4,
  '<': 5, '<=': 5, '>': 5, '>=': 5, 'in': 5,
  '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '**': 8
};

class Parser {
  constructor(source) {
    this.source = source;
    this.tokens = tokenize(source);
    this.pos = 0;
  }
  peek(offset = 0) { return this.tokens[this.pos + offset] || this.tokens.at(-1); }
  take() { return this.tokens[this.pos++]; }
  match(value) {
    if (this.peek().value === value) { this.pos++; return true; }
    return false;
  }
  expect(value) {
    if (!this.match(value)) throw new Error('Expected ' + value);
  }
  parse() {
    const node = this.parseExpression();
    if (this.peek().type !== 'eof') throw new Error('无法解析 ' + this.peek().value);
    return node;
  }
  parseExpression() { return this.parseConditional(); }
  tryArrow() {
    const save = this.pos;
    let params = [];
    if (this.peek().type === 'ident' && this.peek(1).value === '=>') {
      params = [this.take().value];
      this.take();
    } else if (this.peek().value === '(') {
      this.take();
      if (this.peek().type === 'ident') {
        params.push(this.take().value);
        while (this.match(',')) {
          if (this.peek().type !== 'ident') { this.pos = save; return null; }
          params.push(this.take().value);
        }
      }
      if (!this.match(')') || !this.match('=>')) { this.pos = save; return null; }
    } else return null;
    let body;
    if (this.match('{')) {
      if (this.peek().value === 'return') this.take();
      body = this.parseExpression();
      while (this.peek().value === ';') this.take();
      this.expect('}');
    } else body = this.parseExpression();
    return {type: 'ArrowFunctionExpression', params, body};
  }
  parseConditional() {
    const arrow = this.tryArrow();
    if (arrow) return arrow;
    const test = this.parseBinary(1);
    if (this.match('?')) {
      const consequent = this.parseExpression();
      this.expect(':');
      const alternate = this.parseExpression();
      return {type: 'ConditionalExpression', test, consequent, alternate};
    }
    return test;
  }
  parseBinary(minimum) {
    let left = this.parseUnary();
    while (true) {
      const token = this.peek();
      const op = token.value === 'in' && token.type === 'ident' ? 'in' : token.value;
      const precedence = binaryPrecedence[op];
      if (!precedence || precedence < minimum) break;
      this.take();
      const right = this.parseBinary(precedence + (op === '**' ? 0 : 1));
      left = ['&&', '||', '??'].includes(op)
        ? {type: 'LogicalExpression', operator: op, left, right}
        : {type: 'BinaryExpression', operator: op, left, right};
    }
    return left;
  }
  parseUnary() {
    if (['!', '-', '+'].includes(this.peek().value) || this.peek().value === 'typeof') {
      const operator = this.take().value;
      return {type: 'UnaryExpression', operator, argument: this.parseUnary()};
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let node = this.parsePrimary();
    while (true) {
      if (this.match('.') || this.match('?.')) {
        const optional = this.tokens[this.pos - 1].value === '?.';
        const property = this.take();
        if (property.type !== 'ident') throw new Error('属性名无效');
        node = {type: 'MemberExpression', object: node, property: {type: 'Literal', value: property.value}, computed: false, optional};
        continue;
      }
      if (this.match('[')) {
        const property = this.parseExpression();
        this.expect(']');
        node = {type: 'MemberExpression', object: node, property, computed: true, optional: false};
        continue;
      }
      if (this.match('(')) {
        const args = [];
        if (!this.match(')')) {
          do args.push(this.parseExpression()); while (this.match(','));
          this.expect(')');
        }
        node = {type: 'CallExpression', callee: node, arguments: args};
        continue;
      }
      break;
    }
    return node;
  }
  parsePrimary() {
    const token = this.take();
    if (token.type === 'number' || token.type === 'string') return {type: 'Literal', value: token.value};
    if (token.type === 'template') return {type: 'TemplateLiteral', ...token.value};
    if (token.type === 'ident') {
      if (token.value === 'true') return {type: 'Literal', value: true};
      if (token.value === 'false') return {type: 'Literal', value: false};
      if (token.value === 'null') return {type: 'Literal', value: null};
      if (token.value === 'undefined') return {type: 'Literal', value: undefined};
      if (token.value === 'new') {
        const constructor = this.take();
        if (constructor.type !== 'ident') throw new Error('new 目标无效');
        let args = [];
        if (this.match('(')) {
          if (!this.match(')')) {
            do args.push(this.parseExpression()); while (this.match(','));
            this.expect(')');
          }
        }
        return {type: 'NewExpression', constructor: constructor.value, arguments: args};
      }
      return {type: 'Identifier', name: token.value};
    }
    if (token.value === '(') {
      const expression = this.parseExpression();
      this.expect(')');
      return expression;
    }
    if (token.value === '[') {
      const elements = [];
      if (!this.match(']')) {
        do {
          if (this.match('...')) elements.push({type: 'SpreadElement', argument: this.parseExpression()});
          else if (this.peek().value === ',') elements.push({type: 'Literal', value: undefined});
          else elements.push(this.parseExpression());
        } while (this.match(','));
        this.expect(']');
      }
      return {type: 'ArrayExpression', elements};
    }
    if (token.value === '{') {
      const properties = [];
      if (!this.match('}')) {
        do {
          if (this.match('...')) {
            properties.push({type: 'SpreadElement', argument: this.parseExpression()});
            continue;
          }
          if (this.match('[')) {
            const key = this.parseExpression();
            this.expect(']');
            this.expect(':');
            properties.push({type:'Property', computed:true, key, value:this.parseExpression()});
            continue;
          }
          const key = this.take();
          if (!['ident', 'string', 'number'].includes(key.type)) throw new Error('对象键无效');
          if (this.match(':')) properties.push({type: 'Property', key: String(key.value), value: this.parseExpression()});
          else if (key.type === 'ident') properties.push({type: 'Property', key: key.value, value: {type: 'Identifier', name: key.value}});
          else throw new Error('对象属性无效');
        } while (this.match(','));
        this.expect('}');
      }
      return {type: 'ObjectExpression', properties};
    }
    throw new Error('不支持的表达式 ' + token.value);
  }
}

const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);

class BoundMethod {
  constructor(object, invoke) { this.object = object; this.invoke = invoke; }
}

function own(object, key) {
  return object != null && Object.prototype.hasOwnProperty.call(object, key);
}

function arrayMember(array, key) {
  if(/^(0|[1-9]\d*)$/.test(String(key))&&own(array,key))return array[key];
  if (key === 'length') return array.length;
  const methods = {
    includes: (value, start) => array.includes(value, start),
    indexOf: value => array.indexOf(value),
    at: index => array.at(index),
    join: (separator = ',') => array.join(separator),
    slice: (start, end) => array.slice(start, end),
    concat: (...items) => array.concat(...items),
    flat: (depth = 1) => array.flat(depth),
    some: callback => array.some((item, index) => callback(item, index, array)),
    every: callback => array.every((item, index) => callback(item, index, array)),
    filter: callback => array.filter((item, index) => callback(item, index, array)),
    map: callback => array.map((item, index) => callback(item, index, array)),
    find: callback => array.find((item, index) => callback(item, index, array)),
    findIndex: callback => array.findIndex((item, index) => callback(item, index, array)),
    reduce: (callback, initial) => initial === undefined
      ? array.reduce((sum, item, index) => callback(sum, item, index, array))
      : array.reduce((sum, item, index) => callback(sum, item, index, array), initial),
    sort: callback => [...array].sort(callback===undefined?undefined:(a,b)=>callback(a,b)),
    reverse: () => [...array].reverse()
  };
  return own(methods, key) ? new BoundMethod(array, (...args) => methods[key](...args)) : undefined;
}

function stringMember(text, key) {
  if(/^(0|[1-9]\d*)$/.test(String(key)))return text[key];
  if (key === 'length') return text.length;
  const methods = {
    trim: () => text.trim(),
    trimStart: () => text.trimStart(),
    trimEnd: () => text.trimEnd(),
    toLowerCase: () => text.toLowerCase(),
    toUpperCase: () => text.toUpperCase(),
    includes: (...args) => text.includes(...args),
    startsWith: (...args) => text.startsWith(...args),
    endsWith: (...args) => text.endsWith(...args),
    indexOf: (...args) => text.indexOf(...args),
    slice: (...args) => text.slice(...args),
    substring: (...args) => text.substring(...args),
    split: (...args) => text.split(...args),
    padStart: (...args) => text.padStart(...args),
    padEnd: (...args) => text.padEnd(...args),
    charAt: (...args) => text.charAt(...args),
    replace: (search, replacement) => typeof replacement === 'function' || typeof replacement === 'string' ? text.replace(search, replacement) : text,
    replaceAll: (search, replacement) => text.replaceAll(search, replacement),
    at: (...args) => text.at(...args)
  };
  return own(methods, key) ? new BoundMethod(text, (...args) => methods[key](...args)) : undefined;
}

function numberMember(number, key) {
  const methods = {
    toFixed: (digits = 0) => number.toFixed(digits),
    toLocaleString: (...args) => number.toLocaleString(...args),
    toString: (...args) => number.toString(...args)
  };
  return own(methods, key) ? new BoundMethod(number, (...args) => methods[key](...args)) : undefined;
}

function getMember(object, key) {
  if (object == null) throw new Error('读取了空值的属性 ' + key);
  if (blockedKeys.has(key)) throw new Error('属性 ' + key + ' 不在白名单中');
  if (Array.isArray(object)) return arrayMember(object, key);
  if (typeof object === 'string') return stringMember(object, key);
  if (typeof object === 'number') return numberMember(object, key);
  if (typeof object === 'function') {
    if (key === 'length' || key === 'name') return object[key];
    return own(object, key) ? object[key] : undefined;
  }
  if (typeof object === 'object' && own(object, key)) return object[key];
  return undefined;
}

const globals = {
  Math: {
    min: (...values) => Math.min(...values), max: (...values) => Math.max(...values),
    floor: value => Math.floor(value), ceil: value => Math.ceil(value),
    round: value => Math.round(value), abs: value => Math.abs(value),
    pow: (a, b) => Math.pow(a, b), sqrt: value => Math.sqrt(value)
  },
  Number: Object.assign(value => Number(value), {isFinite: value => Number.isFinite(value), isInteger: value => Number.isInteger(value)}),
  String: value => String(value),
  Boolean: value => Boolean(value),
  Array: {
    from: (value, callback) => {
      if (value && typeof value === 'object' && typeof value.length === 'number') {
        return Array.from({length: value.length}, (_, index) => callback ? callback(undefined, index) : index);
      }
      return Array.from(value || []);
    },
    isArray: value => Array.isArray(value)
  },
  Object: {
    keys: value => Object.keys(value || {}),
    values: value => Object.values(value || {}),
    entries: value => Object.entries(value || {}),
    fromEntries: value => Object.fromEntries(value || []),
    assign: (...values) => Object.assign({}, ...values)
  }
};

function evaluateNode(node, env) {
  switch (node.type) {
    case 'Literal': return node.value;
    case 'NewExpression': {
      if (node.constructor !== 'Set') throw new Error('new ' + node.constructor + ' 不在白名单中');
      const value = node.arguments.length ? evaluateNode(node.arguments[0], env) : [];
      return [...new Set(value)];
    }
    case 'TemplateLiteral': {
      let result = node.quasis[0] ?? '';
      for (let i = 0; i < node.expressions.length; i++) {
        result += String(evaluateExpression(node.expressions[i], env));
        result += node.quasis[i + 1] ?? '';
      }
      return result;
    }
    case 'Identifier':
      if (own(env, node.name)) return env[node.name];
      if (own(globals, node.name)) return globals[node.name];
      throw new Error('变量 ' + node.name + ' 不可用');
    case 'ArrayExpression': {
      const result = [];
      for (const element of node.elements) {
        if (element.type === 'SpreadElement') result.push(...evaluateNode(element.argument, env));
        else result.push(evaluateNode(element, env));
      }
      return result;
    }
    case 'ObjectExpression': {
      const result = {};
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') {
          const spread = evaluateNode(property.argument, env);
          if (spread && typeof spread === 'object') {
            for (const [key, value] of Object.entries(spread)) if (!blockedKeys.has(key)) result[key] = value;
          }
        } else {
          const field = property.computed ? evaluateNode(property.key, env) : property.key;
          if (typeof field !== 'string' && typeof field !== 'number') throw new Error('对象键无效');
          const key = String(field);
          if (blockedKeys.has(key)) throw new Error('对象键不在白名单中');
          result[key] = evaluateNode(property.value, env);
        }
      }
      return result;
    }
    case 'ArrowFunctionExpression':
      return (...args) => {
        const child = Object.assign(Object.create(null), env);
        node.params.forEach((name, index) => { if (!blockedKeys.has(name)) child[name] = args[index]; });
        return evaluateNode(node.body, child);
      };
    case 'MemberExpression': {
      const object = evaluateNode(node.object, env);
      if (node.optional && object == null) return undefined;
      const key = node.computed ? evaluateNode(node.property, env) : node.property.value;
      return getMember(object, String(key));
    }
    case 'CallExpression': {
      const calleeNode = node.callee;
      let callable;
      let receiver;
      if (calleeNode.type === 'MemberExpression') {
        const object = evaluateNode(calleeNode.object, env);
        if (calleeNode.optional && object == null) return undefined;
        const key = calleeNode.computed ? evaluateNode(calleeNode.property, env) : calleeNode.property.value;
        callable = getMember(object, String(key));
        receiver = object;
      } else callable = evaluateNode(calleeNode, env);
      const args = node.arguments.map(argument => evaluateNode(argument, env));
      if (callable instanceof BoundMethod) return callable.invoke(...args);
      if (typeof callable !== 'function') throw new Error('目标不可调用');
      return callable.apply(receiver, args);
    }
    case 'UnaryExpression': {
      const value = evaluateNode(node.argument, env);
      if (node.operator === '!') return !value;
      if (node.operator === '-') return -value;
      if (node.operator === '+') return +value;
      if (node.operator === 'typeof') return typeof value;
      throw new Error('不支持的一元运算');
    }
    case 'LogicalExpression': {
      const left = evaluateNode(node.left, env);
      if (node.operator === '&&') return left && evaluateNode(node.right, env);
      if (node.operator === '||') return left || evaluateNode(node.right, env);
      if (node.operator === '??') return left ?? evaluateNode(node.right, env);
      throw new Error('不支持的逻辑运算');
    }
    case 'BinaryExpression': {
      const left = evaluateNode(node.left, env);
      const right = evaluateNode(node.right, env);
      switch (node.operator) {
        case '+': return left + right; case '-': return left - right;
        case '*': return left * right; case '/': return left / right;
        case '%': return left % right; case '**': return left ** right;
        case '===': return left === right; case '!==': return left !== right;
        case '==': return left == right; case '!=': return left != right;
        case '<': return left < right; case '<=': return left <= right;
        case '>': return left > right; case '>=': return left >= right;
        case 'in': return right != null && String(left) in Object(right);
        default: throw new Error('不支持的二元运算');
      }
    }
    case 'ConditionalExpression':
      return evaluateNode(node.test, env) ? evaluateNode(node.consequent, env) : evaluateNode(node.alternate, env);
    default: throw new Error('不支持的表达式节点');
  }
}

export function evaluateExpression(source, env = {}) {
  const expression = String(source).trim();
  try {
    const ast = new Parser(expression).parse();
    return evaluateNode(ast, env);
  } catch (error) {
    throw new ExpressionUnavailable(expression, error instanceof Error ? error.message : String(error));
  }
}

