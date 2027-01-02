/** 引用的话按 Markdown 引用写在问题前面，模型直接看得懂；界面上再拆开，引用和问题分别显示。 */
export const withQuote=(quote:string,text:string)=>quote.trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n'+text;
/** 接着做的，后面附着给 AI 看的上次结果（见 aiArrival 的 withLast）：只说接着哪件，结果不念一遍。rest 是附着的原文，修改时要接回去。 */
export function splitQuote(value:string){
  const last=value.match(/\n\n接着「([^\n]*)」做。上次的结果：\n[\s\S]*$/),rest=last?.[0]??'',said=rest?value.slice(0,-rest.length):value;
  const found=said.match(/^((?:>.*\n)+)\n(?=\S)/);
  return {quote:found?found[1].replace(/^> ?/gm,'').trim():last?`接着「${last[1]}」做`:'',text:found?said.slice(found[0].length):said,quoted:Boolean(found),rest};
}
