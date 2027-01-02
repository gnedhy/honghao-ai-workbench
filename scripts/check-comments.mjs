// 注释只写代码看不出来的原因。会过时的说法（版本、阶段、日期、样机、是谁定的）写进 docs，不写在代码里。
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const RULES = [
  { name: '版本号', test: /(?<![\w.-])[vV]?[12]\.\d(?:\.\d+)?(?![\w.%])\s*(?:起|版|的样式|以后|之前)/ },
  { name: '阶段说法', test: /试行|第 ?[一二三四五六七八九十\d]+ ?批|改版|老规范|新规范/ },
  { name: '看不到的设计稿', test: /样机|效果图|定稿图/ },
  { name: '谁在哪天定的', test: /20\d\d-\d\d-\d\d\s*(?:确认|定|改|起)|用户定的|克老师(?:定|要求|说)/ },
  { name: '任务编号', test: /(?<![\w#])[HWR]\d{2}(?!\w)|\bPR ?#?\d+/ },
  { name: '没做完的标记', test: /\b(?:TODO|FIXME|HACK)\b/ },
];
const SKIP = /^api\/bundled_skills\/|\/vendor\//;

/** 取出注释，返回 [行号, 文字]。引号里的 // 和 # 不算。 */
export function comments(file, text) {
  const found = [], at = index => text.slice(0, index).split('\n').length;
  const token = file.endsWith('.py') ? /"""[\s\S]*?"""|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|#.*/g
    : file.endsWith('.css') ? /\/\*[\s\S]*?\*\//g
      : /\/\*[\s\S]*?\*\/|(?<![:\\\/\w"'`])\/\/.*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;
  for (const match of text.matchAll(token)) {
    if (!/^(?:"""|#|\/[*\/])/.test(match[0])) continue;
    match[0].split('\n').forEach((line, index) => found.push([at(match.index) + index, line.trim()]));
  }
  return found;
}

export function commentFindings(sources) {
  return Object.entries(sources).flatMap(([file, text]) => comments(file, text).flatMap(([line, said]) =>
    RULES.filter(rule => rule.test.test(said)).map(rule => `${file}:${line} ${rule.name}：${said.slice(0, 110)}`)));
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('scripts/check-comments.mjs')) {
  const files = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard', 'src', 'api', 'design-system', 'scripts', 'tests', 'tests_ui'], { encoding: 'utf8' })
    .split('\n').filter(file => /\.(?:tsx?|css|mjs|py)$/.test(file) && !SKIP.test(file) && !file.endsWith('check-comments.mjs'));
  const findings = commentFindings(Object.fromEntries(files.map(file => [file, readFileSync(file, 'utf8')])));
  if (findings.length) { console.error(findings.join('\n')); console.error(`共 ${findings.length} 处`); process.exitCode = 1; }
  else console.log(`PASS 注释检查：${files.length} 个文件`);
}
