// 换掉的旧做法不许再出现：文字、图标来源、旧动效、旧颜色、右侧面板。发现一处就报错。
import { readFileSync, readdirSync } from 'node:fs';

const CHART = /ReplyVisual|ReplyPanels|ReplyImage|reply-?visual/i; // 聊天里的图表有自己的配色
const RULES = [
  { name: '旧入口文字', test: /问 ?AI(?!小组)|工作模式|Skill Creator/, skip: /changelog\.json$|FileLibrary\.tsx$|KnowledgeScreen\.tsx$|pageFindSlot\.tsx$/ }, // 资料库里搜不到时的「问 AI」要留着
  { name: '旧称呼，只写「管理员」', test: /主管理员/, only: /\.(?:tsx?|json)$/ },
  { name: '旧组件', test: /\b(?:ContextSidebar|SegmentedControl|DrawerPanel|ProjectDrawer|LedgerPagination|AiOrb|TaskDetails|ImageStrip|NewsGroup|SkillTextField)\b|ai-orb/ },
  { name: '整包引入图标，应从 src/icons.ts 取', test: /from ['"]lucide-react['"]/, only: /\.tsx?$/, skip: /src\/icons\.ts$/ },
  { name: '图标整包转出', test: /export \* from ['"]lucide-react['"]/ },
  { name: '旧动效', test: /var\(--(?:motion|ease|duration)-/ },
  { name: '旧颜色', test: /var\(--c-/, only: /\.css$/, skip: CHART },
  { name: '正式系统是 http，只有 https 才有的写法会让页面崩；编号用 createClientId，复制用 copyText', test: /\brandomUUID\b(?! is unavailable)|crypto\.subtle|navigator\.(?:clipboard|share|serviceWorker|mediaDevices|wakeLock)\b/, only: /\.tsx?$/, skip: /copyText\.ts$/ },
  { name: '旧说法', test: /请重试|没读到(?=[，。'"`<]|$)|再读一次/, only: /\.tsx$/, skip: /settings[\/]/ },
];

export function oldUiFindings(sources) {
  const findings = [];
  for (const [file, text] of Object.entries(sources)) for (const rule of RULES) {
    if (rule.only && !rule.only.test(file) || rule.skip?.test(file)) continue;
    text.split('\n').forEach((line, index) => { if (rule.test.test(line)) findings.push(`${file}:${index + 1} ${rule.name}：${line.trim().slice(0, 90)}`); });
  }
  return findings;
}

/** 页面样式懒加载后一直留着：开头没有类名的选择器会漏到别的页面。全站共用的写在 styles.css 和 design-system。 */
export function leakFindings(sources) {
  const findings = [];
  for (const [file, text] of Object.entries(sources)) {
    if (!file.endsWith('.css') || /src\/styles\.css$|\.module\.css$/.test(file)) continue;
    const plain = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ' ');
    for (const [, head] of plain.matchAll(/([^{};]+)\{/g)) {
      if (/^\s*@/.test(head)) continue;
      let flat = head; while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\(([^()]*)\)/g, (_, inner) => /[.#]/.test(inner) ? '.x' : ''); // 括号里的逗号不算分隔
      for (const part of flat.split(',')) if (part.trim() && !/[.#]|\[(?:data|aria)-|::view-transition|^\s*(?::root|&)/.test(part)) findings.push(`${file} 选择器没有类名：${part.trim()}`);
    }
  }
  return findings;
}

/** 样式里用了没有定义的动画名，浏览器不报错，只是不动（例如转圈停着不转）。 */
export function motionFindings(sources) {
  const styles = Object.entries(sources).filter(([file]) => file.endsWith('.css')).map(([file, text]) => [file, text.replace(/\/\*[\s\S]*?\*\//g, ' ')]);
  const known = new Set(styles.flatMap(([, text]) => [...text.matchAll(/@keyframes\s+([\w-]+)/g)].map(match => match[1])));
  const word = /^(?:none|infinite|linear|ease(?:-in|-out|-in-out)?|both|forwards|backwards|alternate(?:-reverse)?|reverse|normal|paused|running|inherit|initial|unset|step-start|step-end)$/;
  return styles.flatMap(([file, text]) => [...text.matchAll(/(?:^|[;{\s])animation(?:-name)?\s*:\s*([^;}]+)/g)].flatMap(([, value]) => {
    let flat = value.replace(/!important/g, ''); while (/\([^()]*\)/.test(flat)) flat = flat.replace(/[\w-]*\([^()]*\)/g, ' ');
    return flat.split(/[\s,]+/).filter(part => /^[a-z_-]*[a-z]/i.test(part) && !/^-?[\d.]/.test(part) && !word.test(part) && !known.has(part)).map(part => `${file} 没有这个动画：${part}`);
  }));
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('scripts/check-old-ui.mjs')) {
  const files = readdirSync('src', { recursive: true }).map(file => 'src/' + file.replaceAll('\\', '/')).filter(file => /\.(?:tsx?|css)$/.test(file));
  const sources = Object.fromEntries(files.map(file => [file, readFileSync(file, 'utf8')]));
  const findings = [...oldUiFindings(sources), ...leakFindings(sources), ...motionFindings(sources)];
  if (findings.length) { console.error(findings.join('\n')); process.exitCode = 1; }
  else console.log(`PASS 旧做法检查：${files.length} 个文件里没有换掉的旧东西`);
}
