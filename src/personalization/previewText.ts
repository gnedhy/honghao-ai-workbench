/** 设置里的两行预览：去掉标题行和 Markdown 标记，只留正文，原来一条占一行，默认取前两条。 */
export function previewLines(source: string, count = 2): string[] {
  return source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .split(/\r?\n/)
    .filter(line => !/^\s*(?:#{1,6}(?:\s|$)|```|~~~|v\d+\s*$|(?:[-=*_]\s*){3,}$|\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$)/.test(line))
    .map(line => line
      .replace(/^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1$2')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/\s*\|\s*/g, ' ')
      .trim())
    .filter(Boolean)
    .slice(0, count);
}

const HEADS:Record<string,string>={'user profile':'关于你','user preferences':'你的偏好','general tips':'通用经验',"what's in memory":'记忆目录','reusable knowledge':'可以再用的经验','failures and how to do differently':'出过的问题和改法'};
/** AI 自动整理的记忆是给模型读的格式：去掉版本号，固定的英文标题换成中文，硬换行接回一句。 */
export function memoryText(source: string): string {
  let fenced = false;
  const out: string[] = [];
  for (const line of source.replace(/^\s*v\d+[ \t]*(?:\r?\n|$)/, '').split(/\r?\n/)) {
    const fence = /^\s*(?:```|~~~)/.test(line), last = out[out.length - 1];
    if (!fenced && !fence && last?.trim() && !/^\s*(?:#{1,6}\s|\||```|~~~)/.test(last) && /^\s*(?![-*+>]\s|#{1,6}\s|\||\d+[.)]\s|(?:[-=*_]\s*){3,}$)\S/.test(line)) {
      const next = line.trim();
      out[out.length - 1] = last.trimEnd() + (/[\x21-\x7e]$/.test(last.trimEnd()) && /^[\x21-\x7e]/.test(next) ? ' ' : '') + next;
    } else out.push(fenced || fence ? line : line.replace(/^(#{1,6}\s+)(.+?)\s*$/, (_, mark: string, name: string) => mark + (HEADS[name.toLowerCase().replace('’', "'")] ?? name)));
    if (fence) fenced = !fenced;
  }
  return out.join('\n');
}
