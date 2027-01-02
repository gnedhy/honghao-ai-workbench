import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useSheetMode} from '../components/sheet';
import {loadedNow,NOTICE_FROM,noticeTime,queueOf,settleFresh,settleDone,useNotices,type Notice} from './notices';
import {ManyIcon,NoticeDuo,ThumbIcon} from './NoticeIcon';
import {onDemand} from '../components/onDemand';
import {lessMotion} from '../motion';
import {SPRING} from '../components/settle';
import {Perch} from '../buddy/Perch';
import './bell.css';

const BellMark=()=><svg className="bell__mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6.2 10a5.8 5.8 0 0 1 11.6 0c0 4.3 1.9 5.6 1.9 6.8H4.3c0-1.2 1.9-2.5 1.9-6.8zM9.9 19.8a2.4 2.4 0 0 0 4.2 0"/></svg>;
const BellList=onDemand(()=>import('./BellList').then(module=>module.BellList));
const count=(n:number)=>n>99?'99+':n;
const wait=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));
/** 行首的「自带半个字空白，往左收回来，和上下行对齐 */
export const Said=({text}:{text:string})=>text.startsWith('「')?<><span className="bell-quote">「</span>{text.slice(1)}</>:text;
const kinds=(rows:Notice[])=>{const all=new Map<Notice['kind'],number>();rows.forEach(row=>all.set(row.kind,(all.get(row.kind)??0)+1));return [...all].sort((a,b)=>b[1]-a[1]).map(([kind,n])=>`${NOTICE_FROM[kind]} ${n}`).join('，');};
/** 黄条上用的短说法：书名号和「等你看看」都省掉，几个字说完。完整的在列表里。 */
const brief=({kind,text}:Notice)=>{
  if(kind==='award'&&/等你评审$/.test(text))return `${text.match(/(\d+) 项等你评审$/)?.[1]??1} 项成果等你评审`;
  const check=text.match(/交了(.+)，等你验收$/);
  return check?`${check[1].replace(/[「」]/g,'')}等你验收`:text.replace(/[「」]/g,'').replace(/，等你看看$/,'');
};
const many=(rows:Notice[])=>{const name=rows[0].text.match(/「(.+?)」/)?.[1];return name&&rows.every(row=>row.kind==='task'&&/做好了/.test(row.text))?`「${name}」等 ${rows.length} 件做好了`:`来了 ${rows.length} 条新消息`;};

/** 换一行字：旧的往上走，新的从下面滚进来 */
function Roll({name,children}:{name:string;children:ReactNode}) {
  const [shown,setShown]=useState<{name:string;now:ReactNode;was?:ReactNode;old?:string}>({name,now:children});
  if(shown.name!==name)setShown({name,now:children,was:shown.now,old:shown.name});
  return <span className="bell__roll">{shown.was!==undefined&&<span key={`${shown.old}-was`} className="bell__was" aria-hidden="true">{shown.was}</span>}<span key={name} data-in={shown.was!==undefined||undefined}>{children}</span></span>;
}
/** 长条写一行，短条和小方卡写两行：上面小字是哪里来的，下面是什么事 */
function Line({rows,long,short}:{rows:Notice[];long:boolean;short?:boolean}) {
  const one=rows.length===1?rows[0]:null,from=one?NOTICE_FROM[one.kind]:kinds(rows),text=<b><Said text={one?short?brief(one):one.text:many(rows)}/></b>;
  return <span className="bell__line">{one?<NoticeDuo kind={one.kind}/>:<ManyIcon/>}{!long?<span><small>{from}</small>{text}</span>:one?<><small className="bell__from">{from}</small>{text}{!short&&<small>{one.due?'今天':noticeTime(one.at)}</small>}</>:<>{text}<small className="bell__kinds">{from}</small></>}</span>;
}
/** 正在打字、开着菜单或窗口时，不展开说是什么事，只摇一下 */
const typing=()=>{const node=document.activeElement;return node instanceof HTMLTextAreaElement||node instanceof HTMLInputElement||node instanceof HTMLElement&&node.isContentEditable;};
const occupied=()=>document.hidden||Boolean(document.querySelector('dialog[open],[popover]:popover-open,.search-panel,.sidebar.is-open'));
const shake=(node:Element|null|undefined,time={duration:950,delay:0})=>{if(!lessMotion())node?.animate([0,17,-14,11,-8,5,-2,0].map(deg=>({rotate:`${deg}deg`})),{...time,easing:'ease-in-out'});};

/** 铃铛。主页是输入框下面的长条，直接写着要处理的事；别的页面是一个圆。 */
export function Bell({place,onGo}:{place:'home'|'dock'|'bar';onGo:(notice:Notice)=>void}) {
  const {rows,fresh,done}=useNotices(),root=useRef<HTMLDivElement>(null),pop=useRef<HTMLDivElement>(null);
  const sheet=useSheetMode(),[open,setOpen]=useState(false),[at,setAt]=useState<string|null>(null),[phase,setPhase]=useState<'ring'|'say'|'back'|null>(null),[side,setSide]=useState<'left'|'right'|'card'>('left'),[bare,setBare]=useState(false);
  const hover=useRef(false),busy=useRef(false),seen=useRef(0);
  const home=place==='home',unseen=rows?.filter(row=>!row.seen).length??0,queue=rows?queueOf(rows):[],keep=useRef<string|null>(null),shown=queue.find(row=>row.id===(at??keep.current))??queue[0];
  // 新消息排在最前，但长条先留着原来那条，等黄条盖过去再换
  keep.current=shown?.id??null;
  const first=useRef(!shown),calling=fresh.length>0,latest=useRef({queue,fresh,shown});latest.current={queue,fresh,shown};
  busy.current=phase!==null||open;
  useEffect(()=>{first.current=!shown;},[shown]);
  // 几件轮着写，每件 5 秒；停在上面、正在打字、开着别的东西时不换
  useEffect(()=>{
    if(!home)return;let since=loadedNow();
    const timer=setInterval(()=>{
      const {queue:all,shown:now}=latest.current;
      if(hover.current||busy.current||typing()||occupied()){since=loadedNow();return;}
      if(all.length<2||loadedNow()-since<5000)return;
      since=loadedNow();setAt(all[(all.findIndex(row=>row.id===now?.id)+1)%all.length].id);
    },250);
    return()=>clearInterval(timer);
  },[home]);
  // 都处理完了：说一声，停两秒多收起
  useEffect(()=>{
    if(!done||!home)return;let left=2700;
    const timer=setInterval(()=>{if(hover.current||busy.current||document.hidden)return;left-=100;if(left<=0)settleDone();},100);
    return()=>clearInterval(timer);
  },[done,home]);
  // 来新消息：先变黄摇一下，再展开说是什么事，停一会儿收回数字里。同时来几条只摇一次
  useLayoutEffect(()=>{
    if(!calling)return;
    let live=true;const node=root.current!,calm=lessMotion(),dock=node.closest<HTMLElement>('.page-dock[data-at=foot]'),composer=dock?.querySelector<HTMLElement>('.page-composer .composer')??null;
    const inUse=Boolean(composer&&(composer.contains(document.activeElement)||composer.querySelector('textarea')?.value)),room=innerWidth-node.getBoundingClientRect().left-24;
    const quiet=occupied()||typing()&&!inUse||inUse&&room<152,own=()=>live;
    const hold=async(ms:number)=>{let left=ms,had=latest.current.fresh.length;while(left>0&&live){await wait(100);if(!hover.current)left-=100;if(latest.current.fresh.length!==had){had=latest.current.fresh.length;left=ms;}}};
    const finish=()=>{if(!live)return;setAt(latest.current.fresh[0]?.id??null);setPhase(null);setBare(false);settleFresh();};
    const width=()=>node.offsetWidth;
    const shape={dot:()=>`inset(24px 28px 24px ${width()-28}px round 18px)`,disc:()=>`inset(6px 10px 6px ${width()-46}px round 18px)`,full:()=>'inset(0px 0px 0px 0px round 24px)',num:()=>`inset(4px 6px 26px ${width()-(String(Math.min(seen.current,100)).length>1?31:24)}px round 9px)`};
    let was:keyof typeof shape='dot';
    const to=(next:keyof typeof shape,ms:number,easing:string)=>{const move=pop.current?.animate([{clipPath:shape[was]()},{clipPath:shape[next]()}],{duration:calm?1:ms,easing,fill:'both'});was=next;return move?.finished.catch(()=>{});};
    const bar=async()=>{
      setBare(first.current);setPhase('ring');await wait(first.current&&!calm?220:20);if(!own())return;
      void to('disc',260,'cubic-bezier(.3,1.5,.5,1)');shake(pop.current?.querySelector('.bell__mark'),{duration:900,delay:90});await wait(quiet?1500:820);if(!own())return;
      if(!quiet){
        setPhase('say');await wait(20);pop.current?.querySelector('.bell__line')?.animate({transform:['translateX(28px)','none']},{duration:calm?1:640,easing:'cubic-bezier(.22,1,.36,1)'});
        await to('full',560,'cubic-bezier(.4,0,.1,1)');if(!own())return;
        setBare(false);setAt(latest.current.fresh[0]?.id??null);await hold(4400);if(!own())return;
        setPhase('back');setAt(latest.current.fresh[0]?.id??null);await to('disc',520,'cubic-bezier(.45,0,.1,1)');if(!own())return;
      }
      await to(seen.current?'num':'dot',240,'cubic-bezier(.4,0,.2,1)');finish();
    };
    const circle=async()=>{
      setPhase('ring');shake(node.querySelector('.bell__open .bell__mark'));await wait(quiet?1500:1000);if(!own())return;
      if(quiet)return finish();
      const now=node.getBoundingClientRect(),box=composer?.getBoundingClientRect(),tall=Boolean(inUse&&box&&box.height>60),way=!dock||!inUse?'left':tall?'card':'right';
      setSide(way);setPhase('say');await wait(20);const tag=pop.current;if(!tag||!own())return;
      if(way==='card'){tag.style.width=`${Math.min(160,room)}px`;tag.style.height=`${Math.min(130,box!.height)}px`;}
      else if(way==='left'&&dock&&box)tag.style.width=`${now.right-box.left}px`;
      else{tag.style.maxWidth=`${way==='right'?room:Math.min(340,innerWidth-88)}px`;}
      const full=tag.offsetWidth,move=calm?{duration:1}:SPRING.move;
      tag.animate({width:[`${now.width}px`,`${full}px`]},move);tag.firstElementChild?.animate({opacity:[0,1]},{duration:calm?1:260,delay:calm?0:120,fill:'backwards'});
      await hold(4000);if(!own())return;
      setPhase('back');tag.firstElementChild?.animate({opacity:[1,0]},{duration:calm?1:110,fill:'forwards'});
      await tag.animate({width:[`${tag.offsetWidth}px`,`${now.width}px`]},{...move,fill:'forwards'}).finished.catch(()=>{});finish();
    };
    void (home?bar():circle());
    return()=>{live=false;setPhase(null);settleFresh();};
  },[calling,home]);
  seen.current=unseen;
  if(!rows||home&&!shown&&!done&&!open)return null;
  const label=unseen?`打开通知，${unseen} 条没看过`:'打开通知',loud=phase!==null;
  // 手机上先让窗口滑走再换页：挤在一起，换页一忙，窗口就停住再猛掉下去
  const leaveFor=(notice:Notice)=>{setOpen(false);if(sheet&&!lessMotion())setTimeout(()=>onGo(notice),260);else onGo(notice);};
  const list=open&&<BellList rows={rows} anchor={root} place={place} onGo={leaveFor} onClose={()=>setOpen(false)}/>;
  const button=<button type="button" className="bell__open" aria-label={label} data-tooltip={home||loud?undefined:'通知'} aria-expanded={open} onPointerEnter={()=>void BellList.preload()} onClick={()=>setOpen(true)}><BellMark/>{unseen>0&&!loud&&<i key={unseen} aria-hidden="true">{count(unseen)}</i>}</button>;
  const says=<span className="sr-only" role="status">{calling?fresh.length>1?`来了 ${fresh.length} 条新消息`:`${NOTICE_FROM[fresh[0].kind]}：${fresh[0].text}`:done?'都处理完了':''}</span>;
  return <div ref={root} className={`bell bell--${place}`} data-loud={!home&&loud||undefined} data-side={!home&&phase&&phase!=='ring'?side:undefined} data-bare={bare||undefined} data-open={open||undefined} onPointerEnter={event=>{hover.current=event.pointerType==='mouse';}} onPointerLeave={()=>{hover.current=false;}}>
    {home?<><button type="button" className="bell__text" onClick={()=>shown&&onGo(shown)} disabled={!shown}><Roll name={shown?.id??'done'}>{shown?<Line rows={[shown]} long/>:<span className="bell__line"><ThumbIcon/><b>都处理完了</b></span>}</Roll></button>{button}
      {loud&&<div ref={pop} className="bell__cover" aria-hidden="true">{phase!=='ring'&&calling&&<Roll name={String(fresh.length)}><Line rows={fresh} long/></Roll>}<BellMark/></div>}</>
      :<>{button}{loud&&phase!=='ring'&&calling&&<div ref={pop} className="bell__pop"><button type="button" onClick={()=>fresh.length>1?setOpen(true):onGo(fresh[0])}><Roll name={String(fresh.length)}><Line rows={fresh} short long={side!=='card'&&place==='dock'}/></Roll></button></div>}</>}
    {place==='dock'&&calling&&side==='left'&&(phase==='say'||phase==='back')&&fresh.every(row=>row.kind==='task'&&/做好了/.test(row.text))&&<Perch mood="done" on={phase==='say'}/>}
    {says}{list}
  </div>;
}
