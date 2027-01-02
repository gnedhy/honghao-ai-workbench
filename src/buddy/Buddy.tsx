import {useEffect,useRef,useState} from 'react';
import {useSheetMode} from '../components/sheet';
import {useNotices} from '../notices/notices';
import {useChatWork} from '../chat/useChatWork';
import {useJust} from '../chat/justDone';
import type {Companion} from './art';
import {cleanNick} from './greet';
import {JOKES,lines,madeTitle,missingDay,waiting,type Mood} from './mood';
import {Pal} from './Pal';
import './buddy.css';

/** 停多久自己说一句、说几秒、隔多久才说下一句、停多久打盹 */
const JOKE=20000,TALK=7000,REST=240000,NAP=60000,never=()=>false;
/** 这次打开网页以后：等验收的说过一遍、偷懒被抓演过一遍，就不再来 */
let told=false,caughtOnce=false,joked=-REST;
/** 轮着说，不连着重复；换一天打开也接着往下轮 */
const nextJoke=(who:Companion)=>{const key=`honghao-buddy-joke-${who}`,all=JOKES[who];let at=Math.floor(Math.random()*all.length);try{const kept=localStorage.getItem(key);if(kept!==null)at=(Number(kept)+1)%all.length||0;localStorage.setItem(key,String(at));}catch{/* 存不了就随便挑一句 */}return all[at];};

/**
 * 主页上的伙伴。电脑上站在输入框上沿，手机上只露头、在问候语上面。
 * 它自己不出字，要说的话交给 onSay 写在问候语的位置；表情和那句话一起变。
 */
export default function Buddy({who,nickname,owner,draft,arranges,away,show,onSay}:{who:Companion;nickname:string;owner:string;draft:string;/** 能给同事安排事 */arranges:boolean;/** 连不上系统 */away:boolean;/** 出卡片、发送时先躲起来 */show:boolean;onSay:(text:string|null)=>void}){
  const phone=useSheetMode(),just=useJust(owner),{works}=useChatWork(just?.chat??null,owner,never),{rows}=useNotices();
  const box=useRef<HTMLDivElement>(null);
  const [face,setFace]=useState<{mood:Mood;on:boolean;peek:boolean}>({mood:'',on:false,peek:false});
  const now=useRef({idle:performance.now(),typed:0,poke:0,huff:false,joke:null as {text:string;until:number}|null,top:NaN,egg:0 as 0|1|2,done:null as {title:string;until:number}|null,bell:null as [number,number]|null,peek:false});
  const running=works.find(row=>row.task.status==='running'||row.task.status==='queued')?.task,runTitle=running?(just?.title??''):'';
  const latest=useRef({draft,away,show,arranges,runTitle,waits:0,who,phone,nickname,onSay});
  latest.current={draft,away,show,arranges,runTitle,waits:waiting(rows),who,phone,nickname,onSay};
  const tick=useRef(()=>{});

  // 交给 AI 的那件做好了：卡片先知道就先说，铃铛晚到的同一件不再说一遍
  const finished=works.some(row=>row.task.status==='review'),wasRunning=useRef(false);
  const tell=(title:string)=>{const state=now.current;if(state.done?.title===title)return;state.done={title,until:performance.now()+8000};};
  useEffect(()=>{if(wasRunning.current&&finished&&just)tell(just.title);wasRunning.current=Boolean(running);},[finished,running,just]);
  const known=useRef<Set<string>|null>(null);
  useEffect(()=>{
    if(!rows)return;
    const state=now.current,moment=performance.now();
    if(known.current)for(const row of rows)if(!known.current.has(row.id)&&!row.seen){const title=madeTitle(row);if(title)tell(title);else if(row.todo&&row.action==='验收')state.bell=[moment,moment+6000];}
    if(!known.current&&!told&&waiting(rows)){told=true;state.bell=[moment+4500,moment+10500];}
    known.current=new Set(rows.map(row=>row.id));
  },[rows]);
  useEffect(()=>{now.current.typed=now.current.idle=performance.now();},[draft]);

  useEffect(()=>{
    let timers:ReturnType<typeof setTimeout>[]=[],said:string|null=null,shown='';
    const state=now.current,later=(work:()=>void,wait:number)=>{timers.push(setTimeout(work,wait));};
    const stopEgg=()=>{timers.forEach(clearTimeout);timers=[];state.egg=0;state.peek=false;};
    // 克同学睡着了，克老师从后面探出头盯它，它一激灵坐直
    const caught=()=>{timers.forEach(clearTimeout);timers=[];state.egg=2;state.idle=performance.now();run();later(()=>{state.peek=false;run();later(()=>{state.egg=0;run();},2000);},900);};
    const startEgg=()=>{caughtOnce=true;state.egg=1;later(()=>{state.peek=true;run();later(caught,1900);},2600);};
    const read=(moment:number):[Mood,string|null]=>{
      const {draft:value,away:lost,arranges:can,runTitle:title,waits,who:name}=latest.current,text=value.trim(),say=lines(name,cleanNick(latest.current.nickname));
      if(lost||!navigator.onLine)return ['off',say.off(Boolean(text))];
      if(state.egg===2)return ['woke',say.woke];
      if(text)return can&&moment-state.typed>800&&missingDay(text)?['miss',say.miss]:['type',say.type];
      if(state.done&&moment<state.done.until)return ['done',say.done(state.done.title)];
      if(moment<state.poke)return ['poke',say.poke(state.huff)];
      if(title)return ['run',say.run(title)];
      if(state.bell&&moment>state.bell[0]&&moment<state.bell[1]&&waits)return ['bell',say.bell(waits)];
      if(moment-state.idle>NAP)return ['nap',say.nap];
      if(!state.joke&&moment-state.idle>JOKE&&moment-joked>REST){joked=moment;state.joke={text:nextJoke(name),until:moment+TALK};}
      return state.joke&&moment<state.joke.until?['joke',state.joke.text]:['',null];
    };
    const run=()=>{
      if(document.hidden)return;
      const moment=performance.now(),{show:may,phone:small,who:name}=latest.current;
      const greeting=box.current?.parentElement?.querySelector('.home-greeting'),composer=document.querySelector('.new-conversation-empty .composer');
      let on=may&&Boolean(greeting&&composer);
      if(on&&small)on=greeting!.getBoundingClientRect().bottom-130>74; // 屏幕太矮，头会顶到上面的按钮，先不露
      else if(on&&!shown.startsWith('1')){const top=composer!.getBoundingClientRect().top;on=top===state.top;state.top=top;} // 输入框停稳了才冒出来
      let [mood,text]=on?read(moment):['' as Mood,null];
      if(mood==='nap'&&name==='cat'&&!state.egg&&!caughtOnce)startEgg();
      else if(state.egg===1&&mood!=='nap'){stopEgg();[mood,text]=on?read(moment):['',null];}
      const next=`${on?1:0}${mood}/${state.peek}`;
      if(next!==shown){shown=next;setFace({mood,on,peek:state.peek});}
      if(text!==said){said=text;latest.current.onSay(text);}
    };
    const wake=()=>{if(state.egg===1&&state.peek)return caught();const slept=performance.now()-state.idle>NAP;state.idle=performance.now();const spoke=state.joke;state.joke=null;if(slept||spoke)run();};
    tick.current=run;
    const timer=setInterval(run,150);run();
    const acts=['pointermove','pointerdown','keydown','wheel'] as const;acts.forEach(name=>document.addEventListener(name,wake,{passive:true}));
    return()=>{clearInterval(timer);timers.forEach(clearTimeout);latest.current.onSay(null);tick.current=()=>{};acts.forEach(name=>document.removeEventListener(name,wake));};
  },[]);

  const poke=(huff:boolean)=>{const state=now.current;if(state.egg)return;state.huff=huff;state.poke=performance.now()+(huff?2200:1600);tick.current();};
  // 打字时眼睛跟着字走
  const mood=face.mood==='poke'||face.mood==='joke'?'':face.mood,look:[number,number]|undefined=face.mood==='type'?[Math.min(.5,draft.length*.04-1),.9]:undefined;
  return <div ref={box} className="buddy" data-who={who} data-on={face.on||undefined} data-peek={face.peek||undefined} data-place={phone?'top':'edge'} aria-hidden="true">
    {who==='cat'&&<div className="buddy__peek"><Pal who="owl" head mood="stare"/></div>}
    <div key={who} className="buddy__body"><Pal who={who} head={phone} mood={mood} look={look} on={face.on} onPoke={poke}/></div>
  </div>;
}
