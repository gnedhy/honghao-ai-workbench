import {useEffect,useRef,useState} from 'react';
import {updateMyCompanion} from '../api';
import {Pal} from '../buddy/Pal';
import {cleanNick,hello} from '../buddy/greet';
import {NickInput} from '../buddy/NickInput';
import {ArrowUp,Ban} from '../icons';
import type {CurrentUser} from '../types';
import {sayBad} from './stack';

const CHOICES=[{id:'owl',name:'克老师'},{id:'cat',name:'克同学'},{id:'none',name:'不显示'}] as const;

/** 伙伴和称呼：左边是主页会变成的样子。跟着账号走，点了、写了就生效，不用保存。没有主页的人用不上，变灰不能选，off 写原因。 */
export function CompanionRows({off,me,onUserChanged}:{off:string;me:CurrentUser;onUserChanged:(user:CurrentUser)=>void}) {
  const now=me.companion??'none',[name,setName]=useState(me.nickname??''),saved=useRef(me.nickname??''),timer=useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest=useRef({me,onUserChanged,name});latest.current={me,onUserChanged,name};
  const pick=async(companion:typeof now)=>{
    if(companion===now)return;
    onUserChanged({...me,companion});
    try{await updateMyCompanion({companion});}catch{latest.current.onUserChanged({...latest.current.me,companion:me.companion});sayBad('伙伴未保存，请重新选择');}
  };
  const keep=useRef(async()=>{
    clearTimeout(timer.current);
    const nickname=cleanNick(latest.current.name),before=saved.current;if(nickname===before)return;
    saved.current=nickname;latest.current.onUserChanged({...latest.current.me,nickname});
    try{await updateMyCompanion({nickname});}catch{saved.current=before;latest.current.onUserChanged({...latest.current.me,nickname:before});sayBad('称呼未保存，请重新填写');}
  });
  // 关掉设置时把刚写的也存上
  useEffect(()=>{const save=keep.current;return()=>{void save();};},[]);
  return <section className="sx-card sx-mate" data-off={off?true:undefined} aria-labelledby="sx-companion">
    <div className="sx-stage" aria-hidden="true"><p>{hello({companion:me.companion,nickname:name})[0]}</p>{now!=='none'&&<span key={now} className="sx-peek" data-who={now}><Pal who={now}/></span>}<div><em>有什么想问的，或要做的</em><i><ArrowUp size={16}/></i></div></div>
    <div className="sx-pick"><div><h3 id="sx-companion">伙伴</h3>{off?<small>{off}</small>:<label>称呼你为<NickInput value={name} placeholder="最多 4 字" onChange={value=>{setName(value);clearTimeout(timer.current);timer.current=setTimeout(()=>void keep.current(),600);}} onBlur={()=>void keep.current()}/></label>}</div>
      <div className="sx-whos"><div role="radiogroup" aria-labelledby="sx-companion">{CHOICES.map(({id,name:label})=><button key={id} type="button" role="radio" aria-checked={!off&&now===id} disabled={!!off} onClick={()=>void pick(id)}><span className="companion-face" aria-hidden="true">{id==='none'?<Ban size={24}/>:<Pal still head who={id}/>}</span>{label}</button>)}</div>
        <div className="sx-soon"><p>有些伙伴<br/>在来的路上</p><svg viewBox="0 0 80 40" aria-hidden="true"><path d="M6 40V24c0-4 1-11 3-13 2-1 6 3 8 4h6c2-1 6-5 8-4 2 2 3 9 3 13v16z"/><path className="is-far" d="M38 40V22C38 11 46 4 56 4s18 7 18 18v18z"/><circle cx="15" cy="27" r="2.2"/><circle cx="25" cy="27" r="2.2"/><circle className="is-far" cx="49" cy="22" r="2.4"/><circle className="is-far" cx="61" cy="22" r="2.4"/></svg></div></div></div>
  </section>;
}
