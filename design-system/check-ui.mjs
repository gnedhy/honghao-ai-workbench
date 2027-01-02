#!/usr/bin/env node
// 设计规范自查：node design-system/check-ui.mjs [文件或目录...] [--summary]
// 不传路径时扫描 src/。发现违规时退出码为 1。
// 单行豁免：在同一行写 `ds-allow: <原因>`（CSS 用 /* ds-allow: … */，TSX 用 {/* ds-allow: … */} 或 // ds-allow: …）。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const summary = args.includes('--summary');
const targets = args.filter(a => !a.startsWith('--'));
const roots = targets.length ? targets : ['src'];
const SKIP = new Set(['tokens.css']);

const files = [];
const collect = p => {
  const st = statSync(p);
  if (st.isDirectory()) { for (const f of readdirSync(p)) collect(path.join(p, f)); return; }
  if (/\.(css|tsx)$/.test(p) && !SKIP.has(path.basename(p))) files.push(p);
};
roots.forEach(collect);

const SPACE = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32]);
const ICON = new Set([14, 16, 18, 20, 22, 24]);
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*\d/;
const css = [
  ['硬编码颜色', l => COLOR.test(l.replace(/rgba?\(\s*var\(/g, ''))],
  ['任意字号（用 font: var(--type-*)）', l => /font-size\s*:\s*(?:calc\()?\s*[\d.]+px/.test(l) || /\bfont\s*:[^;]*\d+px/.test(l)],
  ['圆角未用 --radius-*', l => /border-radius\s*:[^;]*\d+px/.test(l)],
  ['阴影未用 --shadow-*', l => /box-shadow\s*:(?![^;]*var\(--(?:ds-)?shadow-)[^;]*\dpx/.test(l)],
  ['控件高度不在 28/32/40（36、44 用 --ds-button-phone、--ds-tool、--ds-touch）', l => /(?:^|[;{\s])(?:min-)?height\s*:\s*(?:3[3-9]|4[1-4]|2[5-79]|30|31)px/.test(l)],
  ['间距不在 4px 步进', l => [...l.matchAll(/(?:padding|margin|gap)[\w-]*\s*:\s*([^;}]+)/g)].some(m => [...m[1].matchAll(/(-?[\d.]+)px/g)].some(n => { const v = Math.abs(+n[1]); return v <= 32 && !SPACE.has(v); }))],
  ['tertiary 已删除', l => /tertiary/.test(l)],
  ['字重不是 400/500', l => /font-weight\s*:(?!\s*(?:400|500|inherit|var\())/.test(l) || /\bfont\s*:\s*(?:[67]00|bold)/.test(l)],
  ['行高没跟着字号（只有单行居中能写成和高度一样）', l => { const v = l.match(/line-height\s*:\s*([\d.]+)px/)?.[1]; return !!v && !new RegExp(`(?:^|[;{\\s])height\\s*:\\s*${v}px`).test(l); }],
  ['颜色英文名', l => /(?:color|background|fill|stroke|border[\w-]*|shadow)\s*:[^;}]*(?<![\w-])(?:white|black|red|gray|grey|green|blue|yellow)(?![\w-])/.test(l)],
  ['层级超过 5（用 --ds-layer-*）', l => /z-index\s*:\s*(?:[6-9]|\d{2,})/.test(l)],
  ['手机和电脑的分界不是 767/768', l => [...(l.match(/@media[^{]*/)?.[0] ?? '').matchAll(/(?:min|max)-width\s*:\s*([\d.]+)px/g)].some(m => +m[1] < 960 && m[1] !== '767' && m[1] !== '768')],
];
// 只用 --ds-*、不再用 --c-* 的样式文件多查这几条
const next = [
  ['时长或曲线未用 --ds-motion-*', l => /cubic-bezier\(/.test(l) || [...l.matchAll(/(?:transition|animation)\s*:\s*([^;}]+)/g)].some(m => m[1].split(',').some(v => /(?:^|\s)[\d.]*[1-9]\d*m?s\b/.test(v) && !/var\(--ds-motion-|\b0s\b|linear/.test(v)))],
  ['旧变量（改用 --ds-*）', l => /var\(--(?:type|radius|shadow|motion|ease)-(?!delta)/.test(l)],
];
const tsx = [
  ['硬编码颜色（TSX 属性/内联样式）', l => !/<mask\b/.test(l) && /(?:fill|stroke|color|background|stopColor|stroke)\s*[=:]\s*\{?\s*["'](?:#[0-9a-fA-F]{3,8}|rgba?\()/.test(l)],
  ['图标尺寸不在 14/16/18/20/22/24', l => [...l.matchAll(/\bsize=\{(\d+)\}/g)].some(m => !ICON.has(+m[1]))],
  ['内联字号', l => /fontSize\s*:\s*["']?\d+(?:px)?["']?/.test(l) && !/tick=/.test(l)],
  ['tertiary 已删除', l => /tertiary/.test(l)],
];

// 用到的变量必须有地方写：名字写错时页面不会报错，只会悄悄用后备值
const sources = new Map(files.map(file => [file, readFileSync(file, 'utf8')]));
const known = new Set();
const learn = text => { for (const m of text.matchAll(/(?<![\w-])(--[\w-]+)(?=['"`]?\]?\s*:|['"`]\s*[,)\]])/g)) known.add(m[1]); };
const all = p => { if (statSync(p).isDirectory()) readdirSync(p).forEach(f => all(path.join(p, f))); else if (/\.(?:css|tsx?)$/.test(p)) learn(readFileSync(p, 'utf8')); };
['src', 'design-system/tokens.css'].forEach(all);
const lost = line => [...line.matchAll(/var\((--[\w-]+)/g)].map(m => m[1]).filter(name => !name.endsWith('-') && !known.has(name)); // 以 - 结尾的是拼出来的名字

const findings = [];
for (const [file, text] of sources) {
  const rules = !file.endsWith('.css') ? tsx : /var\(--ds-/.test(text) && !/var\(--c-/.test(text) ? [...css, ...next] : css;
  text.split(/\r?\n/).forEach((line, i) => {
    if (/ds-allow:/.test(line)) return;
    for (const name of lost(line)) findings.push({ file, line: i + 1, name: `变量没有地方写：${name}`, text: line.trim().slice(0, 140) });
    for (const [name, test] of rules) if (test(line)) findings.push({ file, line: i + 1, name, text: line.trim().slice(0, 140) });
  });
}

if (summary) {
  const by = new Map();
  for (const f of findings) by.set(f.file, (by.get(f.file) ?? 0) + 1);
  [...by].sort((a, b) => b[1] - a[1]).forEach(([f, n]) => console.log(`${String(n).padStart(5)}  ${f}`));
} else {
  for (const f of findings) console.log(`${f.file}:${f.line}  [${f.name}]  ${f.text}`);
}
console.log(`\n共 ${findings.length} 处，${new Set(findings.map(f => f.file)).size} 个文件。`);
process.exitCode = findings.length ? 1 : 0;
