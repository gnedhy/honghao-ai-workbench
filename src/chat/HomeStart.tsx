import {useEffect,useState,type ReactNode} from 'react';
import {onDemand} from '../components/onDemand';
import {retry} from './retry';
import {hello} from '../buddy/greet';
import type {CurrentUser} from '../types';
import './homePrompts.css';

// 三条建议单独下载，不占首屏；没到之前先把位置占好，输入框和标题不跳
const Waiting=()=><div className="home-prompts home-prompts--waiting" aria-hidden="true"/>;
export const HomePrompts=onDemand(()=>retry(()=>import('./HomePrompts')).then(module=>module.default,()=>Waiting as unknown as typeof import('./HomePrompts')['default']),<Waiting/>);

// 伙伴连画一起单独下载；没下载到就不出现，不影响主页
export const Buddy=onDemand(()=>retry(()=>import('../buddy/Buddy')).then(module=>module.default,()=>(()=>null) as unknown as typeof import('../buddy/Buddy')['default']));

// 换字时旧的往上走、新的从下面上来，位置不变
function Roll({name,children}:{name:string;children:ReactNode}){
  const [shown,setShown]=useState<{name:string;now:ReactNode;was?:ReactNode}>({name,now:children});
  if(shown.name!==name)setShown({name,now:children,was:shown.now});
  return <span className="home-roll">{shown.was!==undefined&&<span key={`${name}-was`} className="home-roll__was" aria-hidden="true">{shown.was}</span>}
    <span key={name} data-in={shown.was!==undefined||undefined}>{children}</span></span>;
}

// 主页问候：按时间和伙伴的口气打招呼；在项目里说清是哪个项目。发出一句后在同一处说进行到哪了，伙伴要说的话也写在这里
export function HomeGreeting({user,projectTitle,steps,ready,buddy}:{user:CurrentUser;projectTitle?:string;steps?:readonly [string,string];ready?:string;buddy?:string|null}){
  const [late,setLate]=useState(false),looking=Boolean(steps)&&!ready;
  useEffect(()=>{
    if(!looking)return;
    const timer=setTimeout(()=>setLate(true),700);
    return()=>{clearTimeout(timer);setLate(false);};
  },[looking]);
  const said=ready??(steps?.[late?1:0])??buddy??undefined,[first,second]=hello(user);
  // 伙伴的闲话只给看，不让读屏一直念
  return <h1 className="home-greeting" role={said&&said!==buddy?'status':undefined} data-said={said?'':undefined}><Roll name={said??`${first}${second}`}>{said
    ??(projectTitle?`在「${projectTitle}」里先做哪件事？`
    :<span className="home-hello"><span>{first}</span><i>，</i><span>{second}</span></span>)}</Roll></h1>;
}
