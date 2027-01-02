import {useEffect,useState} from 'react';
import {PluginIcon} from '../components/PluginIcon';
import {useBackStep} from '../components/backStep';
import {Panel} from '../components/Pop';
import {listSkills,type Skill} from './skillsData';
import './libraryPick.css';

/** 输入框里选一个技能，和「从资料库选」同一个小窗口。 */
export default function SkillPick({owner,projectId,onPick,onClose}:{owner:string;projectId:string|null;onPick:(skill:Skill)=>void;onClose:()=>void}) {
  const [at]=useState(()=>document.querySelector('.composer summary[aria-label=添加]')),[query,setQuery]=useState(''),[rows,setRows]=useState<Skill[]|null>(null),[failed,setFailed]=useState(false),find=query.trim();
  useBackStep(true,onClose);
  // 手机上一打开就落光标会弹出键盘，挡住列表
  useEffect(()=>{if(matchMedia('(max-width: 767px)').matches)(document.activeElement as HTMLElement|null)?.blur();},[]);
  useEffect(()=>{const stop=new AbortController();void listSkills(owner,projectId,stop.signal).then(found=>setRows(found.filter(row=>row.enabled)),()=>{if(!stop.signal.aborted)setFailed(true);});return()=>stop.abort();},[owner,projectId]);
  const shown=rows?.filter(row=>row.title.toLowerCase().includes(find.toLowerCase()));
  return <Panel title="选技能" className="library-pick" at={at} onClose={onClose}>
    <input className="library-pick__search" placeholder="搜技能" aria-label="搜技能" value={query} onChange={event=>setQuery(event.target.value)}/>
    <div className="library-pick__list">{failed?<p>技能没有读出来，稍后再试。</p>:!shown?<p>正在读取…</p>:!shown.length?<p>{find?`没有找到「${find}」，换个词试试。`:'还没有打开的技能，先到「插件」里添加。'}</p>
      :shown.map(row=><button key={row.id} type="button" onClick={()=>onPick(row)}><PluginIcon name={row.title}/><span><b>{row.title}</b>{row.description&&<small>{row.description}</small>}</span></button>)}</div>
  </Panel>;
}
