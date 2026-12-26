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
