import postcss from 'postcss';

// 浏览器按选择器最右边的类名先筛一遍元素；最右边是 :is(.a, .b) 时筛不了，每条都要比对全页元素。
// 打包时把这种写法拆成 .a, .b。拆开前后匹配的元素和权重都一样；拿不准的写法原样保留。

/** 按最外层的分隔符切开，括号、方括号和引号里的不算。 */
export function split(text: string, isBreak: (c: string) => boolean): string[] {
  const parts: string[] = []; let depth = 0, quote = '', start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && isBreak(c)) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  return [...parts, text.slice(start)];
}
type Weight = [number, number, number];
const list = (text: string) => split(text, c => c === ',').map(part => part.trim());

/** 权重 [id, 类, 标签]；遇到不认识的写法返回 null，那一条就不拆。 */
export function weight(selector: string): Weight | null {
  const sum: Weight = [0, 0, 0], add = (other: Weight) => sum.forEach((_, i) => { sum[i] += other[i]; });
  const most = (parts: string[]) => parts.map(weight).reduce((a, b) => !a || !b ? null : compare(a, b) < 0 ? b : a);
  for (let rest = selector; rest;) {
    let m: string[] | null;
    if ((m = rest.match(/^[\s>+~*]+/))) { rest = rest.slice(m[0].length); continue; }
    if ((m = rest.match(/^#(?:[\w-]|\\.|[^\x00-\x7f])+/))) sum[0]++;
    else if ((m = rest.match(/^\.(?:[\w-]|\\.|[^\x00-\x7f])+/))) sum[1]++;
    else if ((m = rest.match(/^[a-zA-Z_][\w-]*/))) sum[2]++;
    else if (rest[0] === '[') { m = [rest.slice(0, close(rest, 0) + 1)]; sum[1]++; }
    else if ((m = rest.match(/^:([a-z-]+)(\(?)/)) && !rest.startsWith('::')) {
      if (m[2]) {
        const end = close(rest, m[0].length - 1), inner = rest.slice(m[0].length, end);
        if (m[1] === 'is' || m[1] === 'not' || m[1] === 'has') { const top = most(list(inner)); if (!top) return null; add(top); }
        else if (/^nth-(last-)?(child|of-type)$/.test(m[1]) && !/\bof\b/.test(inner)) sum[1]++;
        else if (m[1] === 'lang' || m[1] === 'dir') sum[1]++;
        else if (m[1] !== 'where') return null;
        m = [rest.slice(0, end + 1)];
      } else sum[1]++;
    } else return null;
    rest = rest.slice(m[0].length);
  }
  return sum;
}
const compare = (a: Weight, b: Weight) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function close(text: string, from: number) {
  let depth = 0, quote = '';
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && !--depth) return i;
  }
  throw new Error('样式选择器的括号没有配对：' + text);
}

export function expand(selector: string): string[] {
  const last = split(selector, c => ' >+~'.includes(c)).at(-1)!, first = last.length === selector.length;
  const parts = split(last, c => c === ':'), nth = parts.findIndex((part, i) => i && /^(is|where)\(/.test(part));
  if (nth < 0) return [selector];
  const at = parts.slice(0, nth).join(':').length, kind = last.slice(at).match(/^:(is|where)/)![1];
  const end = close(last, at + kind.length + 1), before = last.slice(0, at), after = last.slice(end + 1), options = list(last.slice(at + kind.length + 2, end));
  // 同一段里已经有类名或标签时，浏览器本来就筛得动
  if (/^[a-zA-Z#.]/.test(before) || /^[.#]/.test(after)) return [selector];
  const weights = options.map(weight), head = selector.slice(0, selector.length - last.length);
  if (!weights.every(one => one !== null)) return [selector];
  const top = weights.reduce((a, b) => compare(a, b) < 0 ? b : a);
  return options.flatMap((one, i) => {
    // :where 没有权重；带层级的选项不在最前面时拆开含义会变：这两种留着外壳，只是一项一条
    const layered = split(one, c => ' >+~'.includes(c)).length > 1, tag = /^[a-zA-Z*]/.test(one);
    // 轻的一项补上总是成立的条件，和原来 :is 取最重一项的权重一样
    const gap = pad(weights[i], top);
    if (kind === 'where') return options.length > 1 ? [`${head}${before}:where(${one})${after}`] : [selector];
    if (gap === null) return [`${head}${before}:is(${one},${options[weights.indexOf(top)]})${after}`];
    if (layered && (!first || before) || tag && before) return [`${head}${before}:is(${one})${gap}${after}`];
    const plain = head + before + one + gap + after;
    return plain === selector ? [selector] : expand(plain);
  });
}
/** 从 from 补到 to 要加的条件；高位补了之后低位多出来就补不平，返回 null。 */
function pad(from: Weight, to: Weight) {
  const gap = to.map((value, i) => value - from[i]);
  return gap.some(value => value < 0) ? null : ':not(#_)'.repeat(gap[0]) + ':not(._)'.repeat(gap[1]) + ':not(_)'.repeat(gap[2]);
}

/** unused：没有打包进来的组件的类名开头，它们的规则去掉。 */
export function expandSheet(css: string, unused: string[] = []) {
  const root = postcss.parse(css);
  root.walkRules(rule => {
    const kept = unused.length ? list(rule.selector).filter(one => !unused.some(name => one.includes(name))) : null;
    if (kept && !kept.length) { const above = rule.parent; rule.remove(); if (above?.type === 'atrule' && !above.nodes!.length) above.remove(); return; }
    if (kept && kept.length < list(rule.selector).length) rule.selector = kept.join(',');
    if (rule.parent?.type === 'atrule' && /keyframes$/.test((rule.parent as postcss.AtRule).name) || !/:(is|where)\(/.test(rule.selector)) return;
    rule.selector = [...new Set(list(rule.selector).flatMap(expand))].join(',');
  });
  return root.toString();
}
