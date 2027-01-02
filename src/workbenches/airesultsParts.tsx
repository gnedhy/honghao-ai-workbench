// 成果评审三步共用的小件：顶上的大卡、勾选、AI 输入框、边写边存的文字。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Check} from '../icons';
import {Art} from './airesultsArt';
import {cx} from './airesultsKit';
import './airesultsMine.css';
import './airesultsAdmin.css';
import './airesultsReview.css';

/** 左边说一件事、配一张图，右边是灰块。 */
export const Hero=({art,side,children}:{art:string;side?:ReactNode;children:ReactNode})=><section className={cx('aw-box aw-hero',!side&&'is-one')}><div className="rv-now"><span className="rv-art"><Art kind={art}/></span>{children}</div>{side}</section>;
export const Tick=({on}:{on:boolean})=><span className="rv-tick" data-on={on||undefined} aria-hidden="true">{on&&<Check size={14}/>}</span>;
export const Meter=({value,full}:{value:number;full:number})=><i><s style={{width:`${full?Math.min(100,value/full*100):0}%`}}/></i>;

/** 想怎么改直接说；AI 在改的时候能停。 */
export function Tell({placeholder,busy,onSay,onStop}:{placeholder:string;busy:boolean;/** 改成了返回 true，输入框清空 */onSay:(text:string)=>Promise<boolean>;onStop:()=>void}){
 const [text,setText]=useState('');
 return <span className="rv-tell">{busy&&<i className="rv-run" aria-hidden="true"/>}<input aria-label={placeholder} placeholder={busy?'AI 正在改':placeholder} enterKeyHint="send" maxLength={500} value={busy?'':text} readOnly={busy} onChange={e=>setText(e.target.value)}
  onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&text.trim()&&!busy)void onSay(text.trim()).then(ok=>{if(ok)setText('');});}}/>{busy&&<button type="button" onClick={onStop}>停止</button>}</span>;
}
/** 停手一会儿、离开输入框或关掉窗口时保存；清空等于没改。按 Esc 放弃这一次改的字，窗口不关。 */
export function Words({value,label,className,empty=false,placeholder,max=1000,onSave}:{value:string;label:string;className?:string;/** 可以留空 */empty?:boolean;placeholder?:string;max?:number;onSave:(text:string)=>void}){
 const [text,setText]=useState(value),now=useRef(value),saved=useRef(value),timer=useRef(0),opened=useRef(value),keep=useRef(()=>{});
 useEffect(()=>{if(value!==saved.current){saved.current=value;now.current=value;setText(value);}},[value]);
 keep.current=()=>{window.clearTimeout(timer.current);const next=now.current.trim();if(next===saved.current||!next&&!empty)return;saved.current=next;onSave(next);};
 useEffect(()=>()=>keep.current(),[]);
 return <textarea className={cx('aw-grow',className)} rows={1} aria-label={label} maxLength={max} placeholder={placeholder} value={text} onChange={e=>{setText(e.target.value);now.current=e.target.value;window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>keep.current(),800);}} onFocus={()=>{opened.current=now.current;}}
  onKeyDown={e=>{if(e.key!=='Escape'||e.nativeEvent.isComposing||now.current===opened.current)return;e.preventDefault();e.stopPropagation();now.current=opened.current;setText(opened.current);keep.current();e.currentTarget.blur();}}
  onBlur={()=>{keep.current();if(!now.current.trim()&&!empty){now.current=saved.current;setText(saved.current);}}}/>;
}
/** 从企业微信打开的整页，一句话就说完的：收到了、评完了。 */
export const EndPage=({title,note,children}:{title:string;note?:string;children?:ReactNode})=><div className="aw-box pg-end"><Art kind="knowledge"/><h1>{title}</h1>{note&&<p>{note}</p>}{children}</div>;
