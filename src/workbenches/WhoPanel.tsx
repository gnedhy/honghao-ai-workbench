// 「看谁的」点开的面板：左边部门，右边人，也能搜。
import {useMemo,useRef,useState} from 'react';
import {Check,Search,UsersRound,X} from '../icons';
import {PopPanel} from '../components/PopPanel';
import {EVERYONE,Head,type Face,type Who} from './workWho';

const Tick=()=><i className="wt-tick" aria-hidden="true"><Check size={13/* ds-allow: 尺寸照定稿 */} strokeWidth={3}/></i>;

export default function WhoPanel({who,faces,anchor,onWho,onClose}:{who:Who;faces:Face[];anchor:()=>Element|null;onWho:(who:Who)=>void;onClose:()=>void}) {
 const departments=useMemo(()=>[...new Set(faces.map(face=>face.department).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')),[faces]);
 const small=departments.length<2,[at,setAt]=useState(''),[query,setQuery]=useState(''),[picked,setPicked]=useState<Who>(who),[going,setGoing]=useState(false),field=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null);
 // 先看到勾打上，再收起面板
 const pick=(next:Who)=>{if(going)return;setPicked(next);setGoing(true);window.setTimeout(()=>{onClose();onWho(next);},200);};
 const on=(face:Face)=>picked.kind==='person'&&picked.id===face.id,word=query.trim().toLowerCase(),has=(text:string)=>text.toLowerCase().includes(word);
 const person=(face:Face)=><button key={face.id} type="button" className="wt-person" aria-pressed={on(face)} onClick={event=>{event.stopPropagation();pick({kind:'person',id:face.id,name:face.name});}}><Head face={face}/><Tick/><span>{face.name}</span></button>;
 const groups=word&&!small?departments.filter(has):[],found=word?faces.filter(face=>has(face.name)||!small&&has(face.department)):[];
 const hint=small?'搜人':'搜部门、人';
 return <PopPanel plain sheet label="看谁的工作" className={'wt-people'+(small?' is-small':'')} width={small?Math.max(260,Math.min(380,68*Math.min(5,faces.length+1)+24)):430} anchor={anchor} onClose={onClose}>
  <div className="wt-people__find"><label><Search size={18} aria-hidden="true"/><input ref={field} type="text" placeholder={hint} aria-label={hint} enterKeyHint="search" autoComplete="off" value={query} onChange={event=>setQuery(event.target.value)}
    onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing&&word){event.preventDefault();if(groups[0])pick({kind:'department',name:groups[0]});else if(found[0])pick({kind:'person',id:found[0].id,name:found[0].name});}}}/>{query&&<button type="button" aria-label="清空" onClick={()=>{setQuery('');field.current?.focus();}}><X size={15/* ds-allow: 尺寸照定稿 */}/></button>}</label></div>
  {word?<div className="wt-people__found">
    {groups.length>0&&<><h6>部门</h6>{groups.map(name=><button key={name} type="button" aria-pressed={picked.kind==='department'&&picked.name===name} onClick={()=>pick({kind:'department',name})}><b>{name}</b><span/><Tick/></button>)}</>}
    {found.length>0&&<><h6>人</h6>{found.map(face=><button key={face.id} type="button" aria-pressed={on(face)} onClick={()=>pick({kind:'person',id:face.id,name:face.name})}><Head face={face}/><b>{face.name}</b><span>{small?'':face.department}</span><Tick/></button>)}</>}
    {!groups.length&&!found.length&&<p>没找到「{query.trim()}」</p>}</div>
  :small?<div className="wt-people__body"><div ref={list} className="wt-people__list"><div className="wt-people__grid"><button type="button" className="wt-person" aria-pressed={picked.kind==='all'} onClick={()=>pick(EVERYONE)}><b><UsersRound size={22}/></b><Tick/><span>全部</span></button>{faces.map(person)}</div></div></div>
  :<div className="wt-people__body"><div className="wt-people__side" data-glide="y">{['',...departments].map(name=><button key={name} type="button" aria-current={at===name||undefined} onClick={()=>{setAt(name);list.current?.scrollTo(0,0);}}>{name||'全部'}</button>)}</div>
    <div ref={list} className="wt-people__list">{(at?[at]:departments).map(name=>{const chosen=picked.kind==='department'&&picked.name===name;return <div key={name} className="wt-group" data-on={chosen||undefined} onClick={()=>pick({kind:'department',name})}>
      <button type="button" aria-pressed={chosen}>{name}<span><em>整个部门</em><Tick/></span></button><div className="wt-people__grid">{faces.filter(face=>face.department===name).map(person)}</div></div>;})}</div></div>}
 </PopPanel>;
}
