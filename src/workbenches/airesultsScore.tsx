// 怎么打分：五个方面各占多少，点哪根柱子就讲哪一面。单项占几分是评审内部的，这里不写。
import {useLayoutEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {lessMotion} from '../motion';
import {DIMS} from './airesultsKit';
import './airesultsScore.css';

const WHAT:Record<string,{ask:string;parts?:[string,string][]}>={
 实际成效:{ask:'问题有多重要，做到哪一步，改善了多少？',parts:[['业务问题重要性','解决的事有多要紧'],['实际交付','做出来的东西能不能直接用'],['已体现的改善','省了多少时间、少了多少错，要有依据']]},
 可复用性:{ask:'哪些岗位能照着用？已经有谁在真正使用？',parts:[['适用范围','几个部门用得上'],['实际使用','现在有多少人真的在用']]},
 跨部门协同:{ask:'同一件事，部门之间的交接比原来好在哪里？'},
 推广价值:{ask:'交给下一个人，靠现有的材料，能不能自己用起来？'},
 流程影响:{ask:'从开始到办完，原来的哪些步骤变了？'},
};
export function ScorePane({onClose}:{onClose:()=>void}){
 const [at,setAt]=useState(0),box=useRef<HTMLDivElement>(null),tall=useRef(0),dim=DIMS[at],{ask,parts}=WHAT[dim.name];
 // 每一面的内容有长有短，高度跟着变过去
 useLayoutEffect(()=>{
  const element=box.current!,from=tall.current,to=element.offsetHeight;tall.current=to;
  if(!from||lessMotion())return;
  element.animate({height:[`${from}px`,`${to}px`]},{duration:260,easing:'cubic-bezier(.22,1,.36,1)'});
  element.firstElementChild!.animate({opacity:[0,1],translate:['0 4px','0 0']},{duration:220,easing:'ease-out'});
 },[at]);
 return <DialogPane label="怎么打分" className="aw-d aw-score" onClose={onClose} header={close=><><b>怎么打分</b><em>五个方面，满分 100</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
  <div className="pane__body aw-body" tabIndex={-1}><div>
   <div className="aw-score__bars" role="group" aria-label="五个方面">{DIMS.map((row,i)=><button key={row.name} type="button" aria-pressed={i===at} onClick={()=>setAt(i)}><small>{row.name}</small><span style={{height:`calc(${Math.round(46+row.full*2.7)}px * var(--tall))`}}><strong>{row.full}</strong></span></button>)}</div>
   <div ref={box} className="aw-score__what" aria-live="polite"><div><h3>{dim.name}<em>{dim.full} 分</em></h3><p>{ask}</p>{parts&&<dl>{parts.map(([name,text])=><div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>}</div></div>
   <ul className="aw-score__notes"><li>五个方面相加，同分并列。只按材料里有依据的打分；定奖时还会看实际用了多少、有没有没核实清楚的。</li><li>推荐和获奖是两回事：做法值得借鉴，没获奖也会由 AI小组推荐。</li><li>案例库展示的是做法，没核实的效果不作保证。</li></ul>
  </div></div></DialogPane>;
}
