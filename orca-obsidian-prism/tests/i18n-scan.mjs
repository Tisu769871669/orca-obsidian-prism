// 从源码里找出给人看的中文：认字符串、模板和用 + 拼起来的句子，跳过注释和正则
const CJK = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
export const isCjk = (s) => CJK.test(s);

const OPEN = { '(': ')', '[': ']', '{': '}' };
const unescape = (raw) => raw.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|\r?\n|([\s\S]))/gi, (m, a, b, c, d) =>
  (a || b || c ? String.fromCodePoint(parseInt(a || b || c, 16)) : d === undefined ? '' : ({ n: '\n', t: '\t', r: '\r' }[d] ?? d)));

const SPACE = /[^\S\n]+/y;
const CODE = /[\p{ID_Start}$_#][\p{ID_Continue}$]*|\d[\w.]*|=>|[=!]==?|[<>]=|&&|\|\||\?\?=?|\?\.(?!\d)|\+\+|--|\+=|\.\.\.|./suy;

function lex(src) {
  let i = 0;
  let line = 1;
  // 遇到 closer 为止，返回这一层的记号；括号里的内容放进 kids
  function list(closer) {
    const out = [];
    while (i < src.length) {
      const c = src[i];
      if (c === '\n') { line += 1; i += 1; continue; }
      SPACE.lastIndex = i;
      if (SPACE.test(src)) { i = SPACE.lastIndex; continue; }
      if (src.startsWith('//', i) || (i === 0 && c === '#' && src[1] === '!')) { while (i < src.length && src[i] !== '\n') i += 1; continue; }
      if (src.startsWith('/*', i)) { const end = src.indexOf('*/', i) + 2; line += src.slice(i, end).split('\n').length - 1; i = end; continue; }
      if (c === closer) { i += 1; return out; }
      const at = line;
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (src[j] !== c) j += src[j] === '\\' ? 2 : 1;
        out.push({ type: 'text', line: at, parts: [unescape(src.slice(i + 1, j))], kids: [] });
        i = j + 1;
      } else if (c === '`') {
        const parts = [];
        const kids = [];
        let from = i += 1;
        for (;;) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '\n') line += 1;
          if (src[i] === '`') break;
          if (src.startsWith('${', i)) {
            parts.push(unescape(src.slice(from, i)));
            i += 2;
            kids.push(list('}'));
            from = i;
            continue;
          }
          i += 1;
        }
        parts.push(unescape(src.slice(from, i)));
        i += 1;
        out.push({ type: 'text', line: at, parts, kids });
      } else if (OPEN[c]) {
        i += 1;
        out.push({ type: 'group', line: at, open: c, kids: [list(OPEN[c])] });
      } else if (c === '/' && regexCanStart(out.at(-1))) {
        let j = i + 1;
        for (let set = false; set || src[j] !== '/'; j += 1) {
          if (src[j] === '\\') j += 1;
          else if (src[j] === '[') set = true;
          else if (src[j] === ']') set = false;
        }
        i = j + 1;
        out.push({ type: 'regex', line: at, kids: [] });
      } else {
        CODE.lastIndex = i;
        const m = CODE.exec(src);
        i = CODE.lastIndex;
        out.push({ type: 'code', line: at, text: m[0], kids: [] });
      }
    }
    return out;
  }
  return list('');
}

function regexCanStart(prev) {
  if (!prev) return true;
  if (prev.type === 'text' || prev.type === 'regex') return false;
  if (prev.type === 'group') return prev.open === '{';
  return /^(return|typeof|case|in|of)$/.test(prev.text) || !/^[\p{ID_Start}$_\d]|^\+\+$|^--$/u.test(prev.text);
}

const ENDS = /^(,|;|\?|:|=|\+=|=>|&&|\|\||\?\?=?|[=!]==?|return|throw|const|let|await|if|else|<|>|[<>]=)$/;

/**
 * @returns {{ key: string, line: number, wrapped: boolean, compared: boolean }[]}
 *   key 把变量换成 {0} {1}；wrapped 表示直接写在 tr() / later() 里；compared 表示只拿来比较
 */
export function scan(source) {
  const found = [];
  const walk = (tokens, wrapper) => {
    for (let a = 0; a < tokens.length;) {
      // 一段表达式：到逗号、问号、比较号这类地方为止
      let b = a;
      while (b < tokens.length && !(tokens[b].type === 'code' && ENDS.test(tokens[b].text) && tokens[b].text !== 'await')) b += 1;
      const run = tokens.slice(a, b);
      if (run.length) {
        const before = tokens[a - 1]?.text;
        const after = tokens[b]?.text;
        phrase(run, {
          // 只认第一个参数
          wrapped: Boolean(wrapper) && (a === 0),
          compared: /^[=!]==?$/.test(before || '') || /^[=!]==?$/.test(after || ''),
        });
      }
      a = b + 1;
    }
  };
  const phrase = (run, where) => {
    // 按最外层的 + 切开
    const items = [[]];
    for (const t of run) (t.type === 'code' && t.text === '+' ? items.push([]) : items.at(-1).push(t));
    let key = '';
    let n = 0;
    let line = 0;
    let html = false;
    for (const item of items) {
      const lone = item.length === 1 && item[0].type === 'text' ? item[0] : null;
      if (lone) {
        lone.parts.forEach((p, k) => { key += p + (k < lone.kids.length ? `{${n++}}` : ''); });
        if (lone.parts.some(isCjk)) line ||= lone.line;
        html ||= /<\/?\w/.test(lone.parts.join(''));
      } else key += `{${n++}}`;
      item.forEach((t, k) => {
        // 链式调用里单独的中文（如 'x'.join('、')）也要算
        if (!lone && t.type === 'text' && t.parts.some(isCjk)) {
          let part = '';
          t.parts.forEach((p, j) => { part += p + (j < t.kids.length ? `{${j}}` : ''); });
          found.push({ key: part, line: t.line, wrapped: false, compared: false });
        }
        const fn = item[k - 1]?.type === 'code' && t.type === 'group' && t.open === '(' ? item[k - 1].text : '';
        for (const kids of t.kids) walk(kids, fn === 'tr' || fn === 'later');
      });
    }
    if (line) found.push({ key, line, html, ...where });
  };
  walk(lex(source), false);
  return found;
}
