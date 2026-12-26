// 团队工作还没有内容时的样子：照着有内容时的版面画浅灰的示意，只看样子，读屏跳过。
import type {ReactNode} from 'react';
import {DashboardPanel} from '../components/WorkbenchLayout';

const Line=({width,small}:{width:string;small?:boolean})=><i className={'wme-line'+(small?' is-small':'')} style={{width}}/>;
export const EmptyRows=({widths}:{widths:number[]})=><div className="wme-rows wme-fade" aria-hidden="true">{widths.map((width,index)=><div key={index}><i/><span><Line width={width+'%'}/><Line width={width*.55+'%'} small/></span></div>)}</div>;

/** 曲线、圆环和柱子的高低是固定的示意，不代表任何数字。 */
export function OverviewEmpty() {
 const curve='M0 185C70 185 90 160 160 156S270 128 330 112 450 84 500 62 590 32 640 26';
 const panel=(className:string,title:string,say:string,shape:ReactNode)=><DashboardPanel className={'wmo-panel '+className} aria-label={title}><header><h2>{title}</h2></header><p className="wme-say">{say}</p>{shape}</DashboardPanel>;
 return <div className="wmo-page"><div className="wmo wme">
  {panel('wmo-trend','团队进展','还没有任务',<svg className="wme-chart" viewBox="0 0 640 230" preserveAspectRatio="none" aria-hidden="true"><path className="is-grid" d="M0 20H640M0 75H640M0 130H640M0 185H640"/><path className="is-area" d={curve+'V230H0Z'}/><path className="is-curve" d={curve}/></svg>)}
  {panel('wmo-todo','今天要处理','今天没有要处理的',<EmptyRows widths={[60,46,68,54]}/>)}
  {panel('wmo-projects','项目进度','还没有项目',<div className="wme-rings" aria-hidden="true">{[70,45,25].map(part=><svg key={part} viewBox="0 0 190 190"><circle cx="95" cy="95" r="80"/><circle className="is-part" cx="95" cy="95" r="80" pathLength="100" strokeDasharray={part+' 100'} transform="rotate(-90 95 95)"/></svg>)}</div>)}
  {panel('wmo-week','下周到期','下周没有到期的任务',<div className="wme-bars" aria-hidden="true">{[45,75,30,100,60,12,12].map((height,index)=><span key={index}><i style={{flex:'0 1 '+height+'%'}}/><small>{'一二三四五六日'[index]}</small></span>)}</div>)}
 </div></div>;
}

/** 还没写的周报：标题和小节照常，内容用灰线代替，往下渐渐变淡。 */
export function ReportEmpty({title,say,sections,children}:{title:string;say:string;sections:readonly string[];children?:ReactNode}) {
 const widths=[['88%','64%','76%'],['58%'],['72%','50%']];
 return <div className="wmr-paper wme-paper"><h2>{title}</h2><div className="wme-sub"><span>{say}</span>{children}</div>
  {sections.length>0&&<div className="wme-fade" aria-hidden="true">{sections.map((name,index)=><section key={name}><h3>{name}</h3>{widths[index].map(width=><div key={width}><Line width="100%"/><Line width={width}/></div>)}</section>)}</div>}</div>;
}
