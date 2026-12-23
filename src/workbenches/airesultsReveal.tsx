// 公布后第一次进来看到的获奖名单：LOGO 的两块积木扣合开场，三档、二档依次出现，一档以 LOGO 闪卡登场翻面，礼花齐放。
// 时间线在 airesultsRevealMotion.ts。系统设置了减少动态效果时直接显示名单。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {RotateCcw} from 'lucide-react';
import logoUrl from '../../design-system/assets/ai-xiaozu-mark.svg';
import {UserAvatar} from '../components/UserAvatar';
import {mainForm,type Case} from './airesultsCommon';
import {fullLabel,TIER_NAMES,type AirPeriod} from './airesultsData';
import {LOGO,TICKS} from './airesultsRevealArt';
import {playReveal} from './airesultsRevealMotion';
import './airesultsReveal.css';

const calm=()=>typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const people=(c:Case)=>c.owner.split('、').filter(Boolean);
const vars=(values:Record<string,string|number>)=>values as CSSProperties;
/** 三档一行放几项：尽量排满，不留落单的一项。 */
const across=(n:number)=>n<=5?n:n===6?3:[4,3,5].find(cols=>n%cols!==1)??4;

/** 名单里的一张奖卡；一档翻面时飞过来的正面也是它，所以落进名单时对得上。 */
function Prize({c,tier,mine}:{c:Case;tier:number;mine:boolean}){
 const form=mainForm(c),Icon=form.icon,line=tier===1?c.playbook?.summary||c.after:'';
 return <><UserAvatar className="aw__face" user={{id:c.id,display_name:c.owner,avatar_id:c.ownerAvatar}}/>
  <div className="aw__who">{tier===1&&<b className="aw__tier">{TIER_NAMES[1]}</b>}<strong>{c.name}{mine&&<em>你的成果</em>}</strong>{line&&<p>{line}</p>}
   <small><span>{c.owner}</span>{c.dept&&<span>{c.dept}</span>}<span className="aw__kind"><Icon size={14} strokeWidth={1.75} aria-hidden="true"/>{form.key}</span></small></div>
  {tier===2&&<b className="aw__tier">{TIER_NAMES[2]}</b>}</>;
}

export function AwardReveal({period,items,mine,onClose}:{period:AirPeriod;items:Case[];/** 我自己提报的成果，名单里标出来。 */mine:Set<string>;onClose:()=>void}){
 const box=useRef<HTMLDialogElement>(null),show=useRef<ReturnType<typeof playReveal>|null>(null);
 const [turn,setTurn]=useState(0);const [ended,setEnded]=useState(calm);const [leaving,setLeaving]=useState(false);
 const [ones,twos,threes]=useMemo(()=>[1,2,3].map(tier=>items.filter(c=>c.tier===tier)),[items]);
 // 名单没变就不重放：背后的数据刷新不会打断正在播的动画
 const roll=items.map(c=>`${c.id}:${c.tier}`).join();
 useLayoutEffect(()=>{const el=box.current;el?.showModal();el?.focus();return()=>el?.close();},[]);
 useLayoutEffect(()=>{if(calm()||!box.current)return;const playing=playReveal(box.current,()=>setEnded(true));show.current=playing;return()=>{playing.stop();show.current=null;};},[turn,roll]);
 useEffect(()=>{setEnded(calm());},[turn,roll]);
 const close=()=>{if(leaving)return;setLeaving(true);setTimeout(onClose,calm()?0:280);};
 const name=fullLabel(period);
 const prizes=(list:Case[],tier:number)=>list.map(c=><li key={c.id}><Prize c={c} tier={tier} mine={mine.has(c.id)}/>{tier===1&&<i className="aw__sheen" aria-hidden="true"/>}</li>);
 return <dialog ref={box} tabIndex={-1} className="aw" aria-label={`${name}获奖名单`} data-many={items.length>9||ones.length>1||undefined} data-ended={ended||undefined} data-leaving={leaving||undefined} onClick={()=>{if(!ended)show.current?.skip();}} onCancel={e=>{e.preventDefault();close();}}>
  <canvas className="aw__back" aria-hidden="true"/>
  <div className="aw__ground" aria-hidden="true"/><div className="aw__ticks" aria-hidden="true" dangerouslySetInnerHTML={{__html:TICKS}}/>
  <div className="aw__stage"><div className="aw__card">
   <div className="aw__halo" aria-hidden="true"/>
   <section className="aw__panel">
    <header><div className="aw__slot"><img src={logoUrl} alt=""/></div><div className="aw__title"><span>{name}</span><h2>获奖名单</h2></div>
     <p className="aw__sum"><span><b>{items.length}</b>项成果</span><span><b>{new Set(items.flatMap(people)).size}</b>人获奖</span></p></header>
    <div className="aw__list" tabIndex={0} role="group" aria-label="名单">
     {ones.length+twos.length>0&&<div className="aw__top" data-single={!ones.length||!twos.length||undefined}>
      {ones.length>0&&<ul className="aw__ones" aria-label={TIER_NAMES[1]}>{prizes(ones,1)}</ul>}
      {twos.length>0&&<ul className="aw__twos" aria-label={TIER_NAMES[2]} style={vars({'--c':twos.length%3===0?3:Math.min(twos.length,2)})}>{prizes(twos,2)}</ul>}</div>}
     {threes.length>0&&<><h3>{TIER_NAMES[3]}</h3><ul className="aw__threes" style={vars({'--c':across(threes.length)})}>{prizes(threes,3)}</ul></>}
    </div>
    <footer className="aw__foot" inert={!ended}><button type="button" className="primary-button" onClick={close}>进入公布页</button><button type="button" className="aw__again" onClick={()=>setTurn(n=>n+1)}><RotateCcw size={14} strokeWidth={2} aria-hidden="true"/>重播动画</button></footer>
   </section></div></div>
  <canvas className="aw__front" aria-hidden="true"/>
  <div className="aw__say" aria-hidden="true"><span>{name}</span><strong>{items.length} 项 AI 成果<br/>获奖啦<i>！</i></strong></div>
  <div className="aw__logo" aria-hidden="true" dangerouslySetInnerHTML={{__html:LOGO}}/>
  <div className="aw__veil" aria-hidden="true"/>
  <div className="aw__fly" aria-hidden="true">{ones.map(c=><div className="aw__flip" key={c.id}><div><div className="aw__prize"><Prize c={c} tier={1} mine={mine.has(c.id)}/></div>
   <div className="aw__reverse"><div className="aw__art"/><div className="aw__film"><i/></div><div className="aw__foil"><i/></div><div className="aw__glare"/></div></div></div>)}</div>
 </dialog>;
}
