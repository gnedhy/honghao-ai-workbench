/** AI 没给名字时，从第一句里取一个短名字。 */
export function shortTitle(text:string){
  const first=text.trim().replace(/^(?:请|麻烦|你(?!好|们)|帮我|给我)+[，,]?/,'').split(/[，。；：:\n]/)[0].replace(/^((?:整理|写|做|出|画|准备|汇总))(?:一[份个张下篇]|几[份个张])/,'$1').trim();
  const letters=Array.from(first||'新的一件事');
  return letters.length>20?letters.slice(0,19).join('')+'…':letters.join('');
}
