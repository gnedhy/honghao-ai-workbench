import {useMemo,useState,type CSSProperties} from 'react';
import {RotateCw} from '../icons';
import {lessMotion} from '../motion';
import {SuggestIcon,type SuggestIconName} from '../components/SuggestIcon';
import {ProjectMark} from '../components/ProjectMark';
import {useNotices} from '../notices/notices';
import {useJust,type Just} from './justDone';
import type {WorkbenchId} from '../types';

export type PresetPrompt={icon:SuggestIconName;title:string;prompt:string;from?:string};
const FROM:Partial<Record<Scope,string>>={airesults:'AI成果共享',crm:'客户管理',mes:'生产系统'};
type Scope=WorkbenchId|'crm'|'mes';
const p=(icon:SuggestIconName,title:string,prompt:string):PresetPrompt=>({icon,title,prompt});
// 主页的建议：按用户实际能用的能力挑题（业务数据、MCP、记忆、联网），用不了的不出现。
// title 是显示的短标题，prompt 是点了以后放进输入框的完整提示词。
const CHAT_BASE=[
  p('find','最近的 AI 行业新闻','联网搜索最近一周 AI 行业的重要新闻，挑 5 条，每条写清发生了什么、为什么值得关注，并附来源链接。'),
  p('doc','按我的习惯写周报','参考你记住的我的工作习惯和以往周报格式，帮我起草本周周报：本周完成、进行中、遇到的问题、下周计划。不清楚的地方先列出来问我。'),
  p('edit','把一段话改正式','帮我把下面这段话改得更正式、更适合发给同事或客户，保留原意，语气礼貌简洁：'),
  p('doc','解读文件要点','帮我读一下我上传的文件，用 5 条以内概括要点，再列出需要我注意或决定的事项。'),
  p('mail','写一封工作邮件','帮我写一封工作邮件，语气专业、简洁。收件人、目的和要点如下：'),
  p('learn','解释一个概念','用通俗的话给我解释下面这个概念，再举一个工作中的例子：'),
  p('list','总结一篇文章','帮我总结下面这篇文章或链接的内容：3 句话讲清核心观点，再列出对我工作有用的地方。'),
  p('lang','中英互译','帮我把下面的内容翻译成地道的英文或中文（中文译成英文，其他语言译成中文），只给译文，专业术语保持准确：'),
  p('send','起草通知公告','帮我起草一份内部通知，结构清楚、语气得体。通知的事项、时间和对象如下：'),
  p('check','列一份工作计划','帮我把下面这件事拆成一份工作计划：步骤、每步要做什么、预计用时和需要谁配合。'),
  p('idea','帮我想几个方案','针对下面这个问题，给我 3 个可行方案，分别写清做法、好处和风险，最后给出你的建议：'),
  p('table','写一段 Excel 公式','我想在 Excel 里实现下面的计算，请给出公式并解释每一部分的作用：'),
];
const CHAT_SCOPE:Partial<Record<Scope,PresetPrompt[]>>={
  airesults:[p('chart','上期获奖 AI 案例','查一下 AI成果共享里上一期公布的获奖案例，按档位列出案例名称、部门和一句话成效。')],
  crm:[p('visit','客户拜访跟进','查一下下面这些客户最近两周的拜访记录，按客户汇总最近一次拜访的时间、拜访人、结果和下一步。客户：')],
  mes:[p('clock','今天的生产计划','查一下今天的生产计划和完成情况，列出未完成或进度落后的工单。')],
};
const WORK_BASE=[
  p('doc','整理本周周报','根据我下面提供的本周工作记录或上传的素材，整理一份本周工作周报，输出 Word 文档：本周完成、进行中、问题与风险、下周计划。没给素材就先问我。'),
  p('mic','会议记录转待办','把我提供的会议记录整理成待办清单：事项、负责人、截止时间，输出成表格。'),
  p('chart','表格整理成分析报告','把我上传的表格整理成一份分析报告：关键数字、变化趋势、异常项和建议，配必要的图表，输出 Word 文档。'),
  p('slides','做一份汇报 PPT','根据我提供的材料做一份 8 页以内的汇报 PPT：背景、现状、问题、方案、下一步。'),
  p('doc','整理成规范文档','把我提供的零散内容整理成一份结构清楚的规范文档，带标题层级和目录，输出 Word。'),
  p('table','数据清洗去重','把我上传的表格做清洗：去掉重复行、统一日期和单位格式、标出缺失值，输出新的 Excel。'),
  p('idea','写一份项目方案','根据我提供的背景，写一份项目方案：目标、范围、步骤、排期、所需资源和风险，输出 Word。'),
  p('diff','对比两份文件差异','对比我上传的两份文件，列出所有差异：位置、原内容、新内容，输出成表格。'),
];
const WORK_SCOPE:Partial<Record<Scope,PresetPrompt[]>>={
  airesults:[p('edit','起草 AI 成果提报','帮我把我的 AI 用法整理成一份 AI成果共享提报：改进前、改进后、成效和操作步骤。先问我缺的信息。')],
};

const SHOWN=3;
/** 换一条时圆圈跟着转一圈 */
const turn=(button:Element)=>{if(!lessMotion())button.querySelector('svg')?.animate({rotate:['0deg','360deg']},{duration:520,easing:'cubic-bezier(.3,.7,.2,1)'});};
export default function HomePrompts({owner,onJust,scopes,mcp,disabled,onSelect}:{owner:string;/** 点了刚安排好的那一件 */onJust?:(just:Just)=>void;scopes:readonly Scope[];mcp:boolean;disabled:boolean;onSelect:(item:PresetPrompt)=>void}){
  // 按内容比较：后台刷新会换一个内容相同的新数组，不能因此重排预设、重放入场动画
  const scopeKey=scopes.join(',');
  const pool=useMemo(()=>{
    const usable=(scopeKey.split(',') as Scope[]).filter(scope=>mcp||(scope!=='crm'&&scope!=='mes'));
    const specific=usable.flatMap(scope=>[...CHAT_SCOPE[scope]??[],...WORK_SCOPE[scope]??[]].map(item=>({...item,from:FROM[scope]}))),base=CHAT_BASE.flatMap((item,i)=>[item,WORK_BASE[i]]).concat(WORK_BASE.slice(CHAT_BASE.length)).filter(Boolean);
    // 能力相关的题和通用题交替，每批都两类都有
    return Array.from({length:Math.max(specific.length,base.length)},(_,i)=>[specific[i],base[i]]).flat().filter(Boolean) as PresetPrompt[];
  },[scopeKey,mcp]);
  // 每次打开从不同的地方开始取；换一条时拿下一条没露面的
  const [start]=useState(()=>Math.floor(Math.random()*64));
  const [picks,setPicks]=useState<{pool:PresetPrompt[];shown:number[];next:number}>({pool:[],shown:[],next:0});
  const fresh=()=>{const count=Math.min(SHOWN,pool.length);return {pool,shown:Array.from({length:count},(_,i)=>(start+i)%pool.length),next:(start+count)%pool.length};};
  const current=picks.pool===pool?picks:fresh();
  const swap=(slot:number)=>{
    let next=current.next;while(current.shown.includes(next))next=(next+1)%pool.length;
    setPicks({pool,shown:current.shown.map((item,i)=>i===slot?next:item),next:(next+1)%pool.length});
  };
  const just=useJust(owner),made=useNotices().rows?.some(row=>row.kind==='task'&&row.action==='验收'&&row.target.conversation===just?.chat&&row.text.includes(`「${just?.title}」`));
  if(!pool.length)return null;
  return <div className="home-prompts" role="group" aria-label="推荐问题">
    {just&&onJust&&<div className="home-prompts__item home-prompts__item--just"><button type="button" className="home-prompts__pick" onClick={()=>onJust(just)}><ProjectMark {...(just.mark??{icon:'target',color:'slate'})} size={20}/><span>{just.title}</span><small>{made?'做好了，等你验收':just.note}</small></button></div>}
    {current.shown.map((index,slot)=>{const item=pool[index];
      return <div key={slot} className="home-prompts__item" style={{'--i':slot} as CSSProperties}>
        <button key={index} type="button" className="home-prompts__pick" disabled={disabled} title={item.prompt} onClick={()=>onSelect(item)}><SuggestIcon name={item.icon}/><span>{item.title}</span><small>{item.from??'常用'}</small></button>
        {pool.length>SHOWN&&<button type="button" className="home-prompts__swap" disabled={disabled} aria-label={`换一条：${item.title}`} onClick={event=>{turn(event.currentTarget);swap(slot);}}><RotateCw size={20} aria-hidden="true"/><span>换一条</span></button>}
      </div>;})}
  </div>;
}
