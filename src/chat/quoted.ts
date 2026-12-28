/** 引用的话按 Markdown 引用写在问题前面，模型直接看得懂；界面上再拆开，引用和问题分别显示。 */
export const withQuote=(quote:string,text:string)=>quote.trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n'+text;
export function splitQuote(value:string){
  const found=value.match(/^((?:>.*\n)+)\n(?=\S)/);
  return found?{quote:found[1].replace(/^> ?/gm,'').trim(),text:value.slice(found[0].length)}:{quote:'',text:value};
}
