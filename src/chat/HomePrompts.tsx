import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {ArrowUpRight,RefreshCw} from 'lucide-react';
import type {WorkbenchId} from '../types';
import './homePrompts.css';

export type PresetPrompt={title:string;prompt:string};
type Scope=WorkbenchId|'crm'|'mes';
const p=(title:string,prompt:string):PresetPrompt=>({title,prompt});
// 首页输入框下的预设问题：按用户实际能用的能力挑题（业务数据、MCP、记忆、联网），用不了的不出现。
// title 是胶囊上显示的短标题，prompt 是发送时的完整提示词。
const CHAT_BASE=[
  p('最近的 AI 行业新闻','联网搜索最近一周 AI 行业的重要新闻，挑 5 条，每条写清发生了什么、为什么值得关注，并附来源链接。'),
  p('按我的习惯写周报','参考你记住的我的工作习惯和以往周报格式，帮我起草本周周报：本周完成、进行中、遇到的问题、下周计划。不清楚的地方先列出来问我。'),
  p('把一段话改正式','帮我把下面这段话改得更正式、更适合发给同事或客户，保留原意，语气礼貌简洁：'),
  p('解读文件要点','帮我读一下我上传的文件，用 5 条以内概括要点，再列出需要我注意或决定的事项。'),
  p('写一封工作邮件','帮我写一封工作邮件，语气专业、简洁。收件人、目的和要点如下：'),
  p('解释一个概念','用通俗的话给我解释下面这个概念，再举一个工作中的例子：'),
  p('总结一篇文章','帮我总结下面这篇文章或链接的内容：3 句话讲清核心观点，再列出对我工作有用的地方。'),
  p('中英互译','帮我把下面的内容翻译成地道的英文或中文（中文译成英文，其他语言译成中文），只给译文，专业术语保持准确：'),
  p('起草通知公告','帮我起草一份内部通知，结构清楚、语气得体。通知的事项、时间和对象如下：'),
  p('列一份工作计划','帮我把下面这件事拆成一份工作计划：步骤、每步要做什么、预计用时和需要谁配合。'),
  p('帮我想几个方案','针对下面这个问题，给我 3 个可行方案，分别写清做法、好处和风险，最后给出你的建议：'),
  p('写一段 Excel 公式','我想在 Excel 里实现下面的计算，请给出公式并解释每一部分的作用：'),
];
const CHAT_SCOPE:Partial<Record<Scope,PresetPrompt[]>>={
  procurement:[p('本月原料涨跌','查一下本月原料价格，列出涨跌幅最大的 10 种原料，写明当前价、上月价和涨跌幅。'),p('行情价高于库存价','查一下哪些原料的行情价高于库存价，按差额从大到小列出，并说明可能的影响。')],
  research:[p('成本上涨最多的产品','查一下产品成本，列出最近成本上涨最多的 10 个产品，写明上涨金额、幅度和主要原因原料。')],
  sales:[p('最近的报价调整','查一下最近一个月有调整的产品报价，列出产品、调整前后价格和调整日期。')],
  airesults:[p('上期获奖 AI 案例','查一下 AI成果共享里上一期公布的获奖案例，按档位列出案例名称、部门和一句话成效。')],
  crm:[p('客户拜访跟进','查一下下面这些客户最近两周的拜访记录，按客户汇总最近一次拜访的时间、拜访人、结果和下一步。客户：')],
  mes:[p('今天的生产计划','查一下今天的生产计划和完成情况，列出未完成或进度落后的工单。')],
};
const WORK_BASE=[
  p('整理本周周报','根据我下面提供的本周工作记录或上传的素材，整理一份本周工作周报，输出 Word 文档：本周完成、进行中、问题与风险、下周计划。没给素材就先问我。'),
  p('会议记录转待办','把我提供的会议记录整理成待办清单：事项、负责人、截止时间，输出成表格。'),
  p('表格整理成分析报告','把我上传的表格整理成一份分析报告：关键数字、变化趋势、异常项和建议，配必要的图表，输出 Word 文档。'),
  p('做一份汇报 PPT','根据我提供的材料做一份 8 页以内的汇报 PPT：背景、现状、问题、方案、下一步。'),
  p('整理成规范文档','把我提供的零散内容整理成一份结构清楚的规范文档，带标题层级和目录，输出 Word。'),
  p('数据清洗去重','把我上传的表格做清洗：去掉重复行、统一日期和单位格式、标出缺失值，输出新的 Excel。'),
  p('写一份项目方案','根据我提供的背景，写一份项目方案：目标、范围、步骤、排期、所需资源和风险，输出 Word。'),
  p('对比两份文件差异','对比我上传的两份文件，列出所有差异：位置、原内容、新内容，输出成表格。'),
];
const WORK_SCOPE:Partial<Record<Scope,PresetPrompt[]>>={
  procurement:[p('本月采购简报 PPT','用本月原料价格数据生成一份采购简报 PPT：价格走势、涨跌最大的原料、采购建议，8 页以内。')],
  research:[p('产品成本变化清单','整理最近一个月产品成本变化清单，输出 Excel：产品、成本变化、主要原因原料。')],
  sales:[p('本月报价分析报告','整理本月产品报价变化，生成一份报价分析报告，输出 Word 文档。')],
  airesults:[p('起草 AI 成果提报','帮我把我的 AI 用法整理成一份 AI成果共享提报：改进前、改进后、成效和操作步骤。先问我缺的信息。')],
};

// 每批按实际宽度装两行：上行按题目长短尽量多放，下行最多 3 个、末尾是「换一批」；都不超出输入框的宽度
const SECOND_ROW=3;
type Page={rows:[number[],number[]]};
function paginate(widths:number[],width:number,gap:number,shuffle:number):Page[]{
  const count=widths.length;
  // 从 from 起按顺序装一行（到末尾后回到开头），taken 记已装的个数，一批里同一题不出现两次
  const fill=(from:number,room:number,taken:number,most=Infinity)=>{const row:number[]=[];let used=0;
    for(let k=0;taken+k<count&&row.length<most;k++){const index=(from+k)%count,add=(row.length?gap:0)+widths[index];if(row.length&&used+add>room)break;row.push(index);used+=add;}
    return row;};
  // 两行装得下全部题时只有一批，不需要「换一批」
  const first=fill(0,width,0),second=fill(first.length,width,first.length,SECOND_ROW);
  if(first.length+second.length>=count)return [{rows:[first,second]}];
  // 循环取题，每批都装满两行；走完一圈就停，最后一批从头补齐
  const pages:Page[]=[];
  for(let at=0;at<count;){const a=fill(at,width,0),b=fill(at+a.length,width-shuffle-gap,a.length,SECOND_ROW);pages.push({rows:[a,b]});at+=a.length+b.length;}
  return pages;
}
const EXIT_MS=220;
export default function HomePrompts({mode,scopes,mcp,disabled,onSelect}:{mode:'聊天'|'工作';scopes:readonly Scope[];mcp:boolean;disabled:boolean;onSelect:(item:PresetPrompt)=>void}){
  const pool=useMemo(()=>{
    const extra=mode==='聊天'?CHAT_SCOPE:WORK_SCOPE;
    const usable=scopes.filter(scope=>mcp||(scope!=='crm'&&scope!=='mes'));
    const specific=usable.flatMap(scope=>extra[scope]??[]),base=mode==='聊天'?CHAT_BASE:WORK_BASE;
    // 能力相关的题和通用题交替，每批都两类都有
    return Array.from({length:Math.max(specific.length,base.length)},(_,i)=>[specific[i],base[i]]).flat().filter(Boolean) as PresetPrompt[];
  },[mode,scopes,mcp]);
  const root=useRef<HTMLDivElement>(null),measure=useRef<HTMLDivElement>(null);
  // 分批结果记住它对应的题库：聊天、工作切换后题库变了，旧下标在新题库里可能越界，重新量完前不用
  const [layout,setLayout]=useState<{pool:PresetPrompt[];pages:Page[]}>({pool:[],pages:[]});
  const pages=layout.pool===pool?layout.pages:[];
  const [page,setPage]=useState(()=>Math.floor(Math.random()*64));
  const [leaving,setLeaving]=useState(false);
  const [turns,setTurns]=useState(0);
  const timer=useRef(0);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  // 量出每个题的宽度，容器变宽变窄时重新分批
  useLayoutEffect(()=>{
    const box=root.current,ruler=measure.current;if(!box||!ruler)return;
    const layout=()=>{
      const chips=[...ruler.children] as HTMLElement[];
      const widths=chips.slice(0,-1).map(chip=>Math.ceil(chip.getBoundingClientRect().width));
      const shuffle=Math.ceil(chips.at(-1)!.getBoundingClientRect().width);
      const gap=parseFloat(getComputedStyle(ruler).columnGap)||0;
      setLayout({pool,pages:paginate(widths,box.clientWidth,gap,shuffle)});
    };
    layout();
    const observer=new ResizeObserver(layout);observer.observe(box);
    return ()=>observer.disconnect();
  },[pool]);
  if(!pool.length)return null;
  const current=pages.length?pages[page%pages.length]:null;
  const shuffle=()=>{
    window.clearTimeout(timer.current);
    setTurns(value=>value+1);
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){setPage(value=>value+1);return;}
    // 先让当前这批依次淡出，再换下一批依次浮现
    setLeaving(true);
    timer.current=window.setTimeout(()=>{setPage(value=>value+1);setLeaving(false);},EXIT_MS);
  };
  const chip=(index:number,order:number)=>{const item=pool[index];
    return <button key={page+'-'+index} type="button" disabled={disabled} title={item.prompt} style={{'--i':order} as CSSProperties} onClick={()=>onSelect(item)}>
      <span>{item.title}</span><ArrowUpRight size={14} aria-hidden="true"/></button>;};
  const label=<><RefreshCw size={14} aria-hidden="true" style={{transform:`rotate(${turns*180}deg)`}}/><span>换一批</span></>;
  return <div ref={root} className="home-prompts" role="group" aria-label="推荐问题" data-leaving={leaving||undefined}>
    {/* 量尺放在 0×0 的裁切容器里：照常量出每题宽度，但不撑出可横向滚动的区域，避免聚焦时整个会话区被横推 */}
    <div className="home-prompts__ruler" aria-hidden="true"><div ref={measure} className="home-prompts__measure">
      {pool.map(item=><button key={item.title} type="button" tabIndex={-1}><span>{item.title}</span><ArrowUpRight size={14}/></button>)}
      <button type="button" tabIndex={-1} className="home-prompts__shuffle">{label}</button>
    </div></div>
    {current&&<>
      <div className="home-prompts__row">{current.rows[0].map((index,order)=>chip(index,order))}</div>
      {(current.rows[1].length>0||pages.length>1)&&<div className="home-prompts__row">{current.rows[1].map((index,order)=>chip(index,current.rows[0].length+order))}
        {pages.length>1&&<button type="button" className="home-prompts__shuffle" disabled={disabled||leaving} onClick={shuffle}>{label}</button>}</div>}
    </>}
  </div>;
}

// 首页标题：每次进入空白会话随机取一句；聊天偏「问」，工作偏「交付」。句子要短，一眼读完
const CHAT_GREETINGS=['今天想聊点什么？','有什么想问的，尽管说。','从一个问题开始吧。','想到什么，就问什么。','有什么需要我帮忙的？','写、查、改、算，都可以找我。','今天从哪件事开始？','有想法，直接说。'];
const WORK_GREETINGS=['我们要做什么？','今天要推进哪项工作？','把目标说清楚，剩下的交给我。','想把哪件事做完？','说说任务，我来拆解和执行。','这次要交付什么？'];
export function HomeGreeting({mode,projectTitle}:{mode:'聊天'|'工作';projectTitle?:string}){
  const [pick]=useState(Math.random);
  if(mode==='工作'&&projectTitle)return <h1>{`你想在 ${projectTitle} 中处理什么工作？`}</h1>;
  const lines=mode==='工作'?WORK_GREETINGS:CHAT_GREETINGS;
  return <h1>{lines[Math.floor(pick*lines.length)]}</h1>;
}
