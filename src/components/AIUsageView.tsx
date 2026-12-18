import type {AIUsage} from '../types';
import {useLayoutEffect,useRef} from 'react';

const count=(value:number)=>value.toLocaleString('zh-CN');
// tasks：开了「工作与任务」才显示工作运行、已验收和运行结果；费用只有管理员看得到（接口也只给管理员返回）。
export function AIUsageView({usage,tasks}:{usage:AIUsage;tasks:boolean}) {
  const timeline=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=timeline.current;if(!node)return;
    const latest=()=>{node.scrollLeft=node.scrollWidth;};
    latest();const resize=new ResizeObserver(latest);resize.observe(node);
    return()=>resize.disconnect();
  },[]);
  const today=new Date(usage.today+'T00:00:00Z');
  const first=new Date(today);first.setUTCDate(first.getUTCDate()-364);
  const offset=first.getUTCDay();
  const records=new Map(usage.activity.map(day=>[day.date,day]));
  const peak=Math.max(1,...usage.activity.map(day=>day.runs));
  const months:{column:number;label:string}[]=[];
  const cells=Array.from({length:Math.ceil((offset+365)/7)*7},(_,index)=>{
    const date=new Date(first);date.setUTCDate(first.getUTCDate()+index-offset);
    const key=date.toISOString().slice(0,10),day=records.get(key);
    const visible=date>=first&&date<=today;
    if(visible&&date.getUTCDate()===1)months.push({column:Math.min(Math.floor(index/7)+1,50),label:`${date.getUTCMonth()+1}月`});
    const label=`${key}：${day?.runs??0} 次运行，${count(day?.tokens??0)} Token`;
    return <span key={key} role="img" aria-label={visible&&day?label:undefined} aria-hidden={!visible||!day} title={visible?label:undefined} data-outside={!visible||undefined} data-level={day?Math.ceil(day.runs/peak*4):0}/>;
  });
  const tokens=usage.tokens.toLocaleString('zh-CN',{notation:'compact',maximumFractionDigits:1});
  const metrics:[string,string][]=tasks
    ?[['聊天轮次',count(usage.chats)],['工作运行',count(usage.work)],['已验收任务',count(usage.accepted_tasks)],['Token',tokens]]
    :[['聊天轮次',count(usage.chats)],['Token',tokens],['活跃天数',`${usage.active_days} 天`]];
  const cost=usage.accounting_since!=null&&usage.cost_cny!=null;
  return <>
    <dl className="ai-usage-metrics" style={{'--ai-usage-columns':metrics.length} as React.CSSProperties}>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <figure className="ai-usage-activity"><figcaption><span>近一年活动<small>共 {count(usage.activity.reduce((sum,day)=>sum+day.runs,0))} 次运行，不随上面的统计范围变化</small></span><span className="ai-usage-legend" aria-hidden="true">少<i data-level="0"/><i data-level="1"/><i data-level="2"/><i data-level="3"/><i data-level="4"/>多</span></figcaption><div ref={timeline} className="ai-usage-timeline" tabIndex={0} role="region" aria-label="近一年 AI 活动日历"><div className="ai-usage-calendar">{cells}</div><div className="ai-usage-months" aria-hidden="true">{months.map(month=><span key={month.column} style={{gridColumnStart:month.column}}>{month.label}</span>)}</div></div></figure>
    {tasks&&<p className="ai-usage-line" aria-label="运行情况">{([['成功',count(usage.successful)],['失败',count(usage.failed)],['停止',count(usage.stopped)],['活跃',`${usage.active_days} 天`]] as const).map(([label,value],index)=><span key={label}>{index>0&&<i aria-hidden="true">·</i>}{label} <b>{value}</b></span>)}</p>}
    {cost&&<p className="ai-usage-line"><span>预估费用 <b>¥{Number(usage.cost_cny??0).toFixed(2)}</b></span>{Number(usage.pending_cny)>0&&<span><i aria-hidden="true">·</i>待核算 <b>¥{Number(usage.pending_cny).toFixed(2)}</b></span>}<span><i aria-hidden="true">·</i>自 {new Date(usage.accounting_since!).toLocaleDateString('zh-CN')} 起记账</span></p>}
    <p className="ai-usage-footnote">轮次按保留的会话统计；已记账的 Token{cost&&'和费用'}不随删除会话清零。</p>
  </>;
}
