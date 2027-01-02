import {useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {updateMyCompanion} from '../api';
import {Buddy} from '../chat/HomeStart';
import {toast} from '../components/Toaster';
import {useSheetMode} from '../components/sheet';
import {ArrowUp,ChevronLeft,Plus} from '../icons';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import base from '../../design-system/assets/brand/dazi-brick-base.svg';
import top from '../../design-system/assets/brand/dazi-brick-top.svg';
import type {Companion} from './art';
import {cleanNick,fitNick,hello} from './greet';
import {NickInput} from './NickInput';
import {Pal,type PalMood} from './Pal';
import {AwardScene,PlaceScene,SayScene,type Place} from './WelcomeScenes';
import {finishBoot} from '../components/BootScreen';
import {WelcomeOpen} from './WelcomeOpen';
import './buddy.css';
import './welcome.css';

const COMPANIONS:{id:Companion;name:string;note:string}[]=[{id:'owl',name:'克老师',note:'稳重，帮你把关'},{id:'cat',name:'克同学',note:'活泼，干活也认真'}];
const COUNT=['','一','两','三','四'];
/** 能用的几样，没开通的不介绍；只开通了成果共享的人全介绍一遍 */
export type Uses={tasks:boolean;team:boolean;library:boolean;plugins:boolean;wecom:boolean;apps:boolean;awards:boolean};

/** 第一次进来：先是开场，再介绍，再选伙伴、填称呼。只开通了成果共享的人看一样的介绍，选伙伴那页换成他现在能用什么。只出现一次。 */
export default function Welcome({user,uses,home,onDone}:{user:CurrentUser;uses:Uses;/** 有没有主页 */home:boolean;onDone:(user:CurrentUser)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null),page=useRef<HTMLDivElement>(null),phone=useSheetMode();
  const [opening,setOpening]=useState(true),[step,setStep]=useState(0),[back,setBack]=useState(false),[busy,setBusy]=useState(false);
  const [who,setWho]=useState<Companion>('owl'),[mood,setMood]=useState<PalMood>(''),[name,setName]=useState(()=>user.nickname||(fitNick(user.display_name)===user.display_name?user.display_name:''));
  const calm=useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(()=>{
    const element=dialog.current!;element.showModal();if(home)void Buddy.preload();page.current!.focus({preventScroll:true});
    // 引导页淡入完，再撤掉垫在下面的加载画面
    const shown=setTimeout(finishBoot,300);
    return()=>{clearTimeout(calm.current);clearTimeout(shown);element.close();};
  },[home]);
  const start=()=>{setOpening(false);page.current!.scrollTop=0;page.current!.focus({preventScroll:true});};
  const places:{id:Place;name:string;note:string}[]=[
    ...(!home||uses.tasks||uses.team?[{id:'todo' as const,name:'待办',note:[(!home||uses.tasks)&&'自己的',(!home||uses.team)&&'团队的'].filter(Boolean).join('、')+(!home||uses.tasks?'，和交给 AI 做的事':'事')}]:[]),
    ...(!home||uses.library?[{id:'library' as const,name:'资料库',note:'聊天里的文件，和 AI 做好的成果'}]:[]),
    ...(!home||uses.plugins?[{id:'plugins' as const,name:'插件',note:'查系统数据、连企业微信、用现成技能'}]:[]),
    ...(uses.apps?[{id:'apps' as const,name:'应用',note:uses.awards?'AI成果共享，看同事怎么用 AI':'公司自己做的小应用，点开就用'}]:[]),
  ];
  const pages=[
    {id:'say',title:'欢迎来到搭子',note:'想问的、想写的、要安排的，一句话开始。',scene:<SayScene user={user} tasks={!home||uses.tasks||uses.team} data={!home||uses.plugins} wecom={home&&uses.wecom}/>},
    ...(places.length?[{id:'places',title:`常用的，都在这${COUNT[places.length]}处`,note:home?'点开就能用，找不到就在主页问。':'大致认识一下，开通了就能用。',scene:<PlaceScene places={places}/>}]:[]),
    home?{id:'pick',title:'选个伙伴',note:'它会在主页陪着你，随时能换。',scene:null}
      :{id:'award',title:'先从成果共享用起',note:'目前给你开通的是它，提报成果、看同事的案例都可以。其它几处要先开通权限才能用。',scene:<AwardScene uses={uses}/>},
  ];
  const now=pages[step],last=step===pages.length-1,picking=now.id==='pick';
  const go=(to:number)=>{setBack(to<step);setStep(to);page.current!.scrollTop=0;};
  const pick=(id:Companion)=>{if(id===who)return;setWho(id);setMood('');clearTimeout(calm.current);calm.current=setTimeout(()=>{setMood('done');calm.current=setTimeout(()=>setMood(''),1500);},60);};
  const move=(event:KeyboardEvent)=>{if(!event.key.startsWith('Arrow'))return;event.preventDefault();const next=who==='owl'?'cat':'owl';pick(next);dialog.current!.querySelector<HTMLElement>(`[data-companion=${next}]`)!.focus();};
  const fade=()=>page.current!.animate({opacity:[1,0]},{duration:260,fill:'forwards'}).finished.catch(()=>{});
  /** 选中的那只从这里飞到它在主页的位置 */
  const fly=async()=>{
    const art=dialog.current!.querySelector<SVGElement>('.welcome__star svg'),greeting=document.querySelector('.home-greeting')?.getBoundingClientRect(),composer=document.querySelector('.new-conversation-empty .composer')?.getBoundingClientRect();
    if(!art||!greeting||!composer)return fade();
    const from=art.getBoundingClientRect(),cat=who==='cat',to=phone?{x:greeting.left+greeting.width/2-38,y:greeting.bottom-133,width:76}:{x:composer.right-(cat?115:112),y:composer.top-(cat?57:48),width:cat?69:58};
    const ghost=document.createElement('span');ghost.className='pal welcome__ghost';ghost.dataset.who=who;ghost.dataset.mood='';ghost.dataset.on='';ghost.append(art.cloneNode(true));
    Object.assign(ghost.style,{left:`${from.left}px`,top:`${from.top}px`,width:`${from.width}px`,height:`${from.height}px`});dialog.current!.append(ghost);art.style.visibility='hidden';
    void fade();
    await ghost.animate({transform:['none',`translate(${to.x-from.left}px,${to.y-from.top}px) scale(${to.width/from.width})`]},{duration:560,easing:'cubic-bezier(.3,.9,.3,1)',fill:'forwards'}).finished.catch(()=>{});
    // 这一页关掉以后，飞过来的留到主页那只出来再淡掉，中间不空
    document.body.append(ghost);
    let left=60;const swap=()=>{if(!document.querySelector('.buddy[data-on]')&&left-->0)requestAnimationFrame(swap);else void ghost.animate({opacity:[1,0]},{duration:160,delay:phone?80:220,fill:'forwards'}).finished.finally(()=>ghost.remove());};
    requestAnimationFrame(swap);
  };
  const finish=async(companion?:Companion|'none')=>{
    if(busy)return;setBusy(true);
    try{
      const next=await updateMyCompanion(companion?{companion,nickname:cleanNick(name),welcomed:true}:{welcomed:true});
      if(!lessMotion())await (companion&&companion!=='none'?fly():fade());
      onDone(next);
    }catch{setBusy(false);toast('没有存上，再点一次',{tone:'error'});}
  };
  const bricks=<div className="welcome__bricks" data-left={pages.length-1-step} aria-hidden="true"><img src={base} alt=""/><img src={top} alt=""/></div>;
  return <dialog ref={dialog} className="welcome" aria-labelledby="welcome-title" onCancel={event=>event.preventDefault()} onKeyDown={event=>{if(event.key==='Escape')event.preventDefault();}}>
    <div ref={page} className="welcome__page" tabIndex={-1}>{opening?<WelcomeOpen onStart={start}/>:<form key="pages" data-page={now.id} data-back={back||undefined} onSubmit={event=>{event.preventDefault();if(!last)go(step+1);else void finish(home?who:undefined);}}>
      {phone&&bricks}
      <div key={`${now.id}-scene`} className="welcome__stage">{picking?<div className="welcome__pick">
        {phone&&<span className="welcome__star" data-who={who}><Pal key={who} who={who} head mood={mood}/></span>}
        <h2>{hello({companion:who,nickname:name})[0]}</h2>
        <div className="welcome__home">{!phone&&<span className="welcome__star" data-who={who}><Pal key={who} who={who} mood={mood}/></span>}<Plus size={18}/><em>有什么想问的，或要做的</em>{!phone&&<i><ArrowUp size={16}/></i>}</div>
        <div className="welcome__pair" role="radiogroup" aria-label="选个伙伴" onKeyDown={move}>{COMPANIONS.map(item=><button key={item.id} type="button" role="radio" aria-checked={who===item.id} tabIndex={who===item.id?0:-1} data-companion={item.id} onClick={()=>pick(item.id)}><Pal still head who={item.id}/><span>{item.name}<small>{item.note}</small></span></button>)}</div>
      </div>:now.scene}</div>
      <div className="welcome__side">{!phone&&bricks}
        <div key={now.id} className="welcome__words"><h1 id="welcome-title">{now.title}</h1><p>{now.note}</p>{picking&&<label>怎么称呼你<NickInput value={name} placeholder="最多 4 个字，可以不填" onChange={setName}/></label>}</div>
        <div className="welcome__go">{step>0&&<button type="button" className="is-back" aria-label="上一页" disabled={busy} onClick={()=>go(step-1)}><ChevronLeft size={22}/></button>}<button type="submit" disabled={busy}>{picking?'就它了':last?'进入成果共享':'下一步'}</button></div>
        {picking&&<button type="button" className="welcome__none" disabled={busy} onClick={()=>void finish('none')}>先不要伙伴</button>}
      </div>
    </form>}</div>
  </dialog>;
}
