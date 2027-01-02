import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type TouchEvent as ReactTouchEvent} from 'react';
import {useCardState} from '../chat/heldCard';
import {ArrowUp,AskArrow,Bot,Check,ChevronDown,ChevronLeft,ChevronRight,MoreDots,PutBack,X} from '../icons';
import {fetchWorkManagementState,saveWorkManagementProject,saveWorkManagementState,type WorkManagementState} from '../api';
import {createClientId} from '../clientId';
import {handOver,keepSignal,sortSentence,type ArrangeItem} from '../chat/useChatWork';
import {keepJust} from '../chat/justDone';
import {useCardShape} from '../chat/cardMotion';
import {readWecom,wecomTodo} from '../chat/wecomApi';
import {PluginIcon} from '../components/PluginIcon';
import {ProjectPill} from '../components/ProjectPill';
import {projectLook} from '../components/ProjectMark';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import {QuickDay} from './workManagementDates';
import {beijingDay} from './workManagementProgress';
import {blank,dayText,priorities,toApi,WORK_SAVED,type Work} from './workManagementShared';
import '../chat/chatWork.css';
import './workManagementTask.css';
import './arrangeCard.css';

type Step={id:string;title:string;due:string};
type Row=ArrangeItem&{/** AI 最初猜的，用来看改了什么 */was?:ArrangeItem;key:string;state:'open'|'done'|'off';/** 清单里点过确认，最后一起安排 */yes?:boolean;/** 第几个看完的，看完的按先后排 */seen?:number;/** 企业微信里也建一条待办 */also?:boolean;start:string;steps:Step[];/** 一开始就没认准人，卡片上给几位直接选 */ask?:string[];asWhom?:'same'|'none'};
const rowsOf=(items:ArrangeItem[]):Row[]=>items.map(item=>({...item,was:item,key:createClientId(),state:'open',start:'',steps:[]}));
const ASKED=[['负责人','owner_id'],['截止','due'],['项目','project_id'],['优先级','priority'],['重复','repeat'],['做什么','title'],['要求','note']] as const;
const changed=(row:Row)=>ASKED.flatMap(([what,key])=>{const was=row.was?.[key]??'',now=row[key]??'';return row.was&&was!==now?[{what,was,now}]:[];});
/** 今天、明天直接说，再远写几月几日；差得很远才带年份 */
const near=(day:string)=>{const far=Math.round((Date.parse(day)-Date.parse(beijingDay(new Date())))/86400000);return {soon:far===0?'今天':far===1?'明天':'',text:Math.abs(far)<300?dayText(day).replace(/^\d+年/,''):dayText(day)};};
const dayLabel=(day:string)=>{const {soon,text}=near(day);return soon||`${text} 周${'日一二三四五六'[new Date(day+'T00:00:00').getDay()]}`;};
const shortDay=(day:string)=>{const {soon,text}=near(day);return soon||text.replace(/^\d+年/,'');};
/** 列表里再短一点，写月-日 */
const nearDay=(day:string)=>near(day).soon||day.slice(5);
const counted=(count:number)=>'零一两三四五六七八九'[count]??String(count);
/** 件数多时一件一行，一眼看得完 */
const LONG=5,NEW='new:',CURVE='cubic-bezier(.22,1,.36,1)';
/** 先看还没说要求的，再按重要和紧急，最后按日期 */
const rankOf=(row:Row)=>(row.note.trim()?10:0)+(priorities.includes(row.priority)?priorities.indexOf(row.priority):4);

/** 「让小林周五前把尺寸问清楚」：先出卡片，看一眼再安排。几件事叠成一摞，也能摊开成一行一件。 */
export default function ArrangeCard({items,text,me,ai,selection,onDone,onAsk,onCancel,onMore,onLead}:{/** 卡片上面那句：排成什么样、还差什么 */onLead?:(text:string)=>void;items:ArrangeItem[];text:string;me:CurrentUser;/** 能不能交给 AI */ai:boolean;selection:{model:string;effort:string}|undefined;
  onDone:()=>void;onAsk:()=>void;/** started：已经安排了几件，原话不用再放回去 */onCancel:(started:boolean)=>void;/** 打开完整的新建窗口 */onMore:(work:Partial<Work>)=>void}) {
  const [rows,setRows]=useCardState(items,'rows',()=>rowsOf(items)),[at,setAt]=useCardState(items,'at',()=>0),[spread,setSpread]=useCardState(items,'spread',()=>items.length>LONG),[long,setLong]=useCardState(items,'long',()=>items.length>LONG),[picked,setPicked]=useState('');
  const [team,setTeam]=useState<WorkManagementState|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[more,setMore]=useState(''),[adding,setAdding]=useState(false),[said,setSaid]=useState(false);
  const [wecom,setWecom]=useState(''),wants=/企业微信|企微/.test(text);
  useEffect(()=>{const stop=new AbortController();void readWecom(me.id,stop.signal).then(found=>setWecom(found.state),()=>{});return()=>stop.abort();},[me.id]);
  const box=useRef<HTMLElement>(null),sending=useRef(false),chats=useRef(new Map<string,string>()),line=useRef<HTMLInputElement>(null),fly=useCardShape(box);
  useEffect(()=>{const input=line.current;if(input&&matchMedia('(hover:hover)').matches)input.focus({preventScroll:true});else box.current?.focus({preventScroll:true});},[]);
  const read=()=>{setError('');fetchWorkManagementState().then(setTeam).catch(()=>setError('同事和项目没有读到。'));};
  useEffect(read,[]);
  const people=team?.people??[],open=rows.filter(row=>row.state==='open'),many=rows.length>1,place=Math.min(at,Math.max(0,open.length-1));
  // 没认准人的，读到同事以后把候选列出来：同名的几位，或者平时最常安排的三位
  const suggest=useRef(()=>{});suggest.current=()=>{
    if(!team)return;
    const often=(id:string)=>team.tasks.filter(task=>task.owner_user_id===id).length;
    const usual=[...team.people].filter(person=>person.id!==me.id).sort((a,b)=>often(b.id)-often(a.id)).slice(0,3).map(person=>person.id);
    setRows(old=>old.map(row=>row.owner_id||row.ask?row:{...row,...(row.likely.length>1?{ask:row.likely,asWhom:'same' as const}:{ask:usual,asWhom:'none' as const})}));
  };
  useEffect(()=>suggest.current(),[team,me.id,rows.length]);
  const projects=useMemo(()=>[...(team?.projects.filter(item=>!item.ended)??[]).map(item=>({id:item.id,title:item.name,...projectLook(item.id,item)})),
    ...[...new Set(rows.map(row=>row.project_id).filter(id=>id?.startsWith(NEW)))].map(id=>({id:id!,title:id!.slice(NEW.length),...projectLook(id!)}))],[team,rows]);
  const change=(key:string,patch:Partial<Row>)=>setRows(old=>old.map(row=>row.key===key?{...row,...patch}:row));
  const personOf=(id:string|null)=>people.find(person=>person.id===id);
  const nameOf=(row:Row)=>row.owner_id==='ai'?'AI':personOf(row.owner_id)?.name??(row.owner_id===me.id?me.display_name:'');
  const needs=(row:Row)=>Boolean(team&&!row.owner_id);
  const whoAsk=(row:Row)=>row.asWhom==='same'?`哪位${row.said||'同事'}`:'交给谁';

  /* —— 清单 —— */
  const keys=rows.map(row=>row.key).join();
  // 打开时排一次，改日期时不乱跳
  const sorted=useRef({of:'',order:[] as string[]}),of=keys+spread;
  if(sorted.current.of!==of)sorted.current={of,order:[...rows].sort((a,b)=>rankOf(a)-rankOf(b)||(a.due||'9').localeCompare(b.due||'9')).map(row=>row.key)};
  const {order}=sorted.current;
  const inOrder=order.map(key=>rows.find(row=>row.key===key)!).filter(row=>row&&row.state!=='done'),waiting=inOrder.filter(row=>!row.yes&&row.state==='open');
  const current=spread?inOrder.find(row=>row.key===picked)??waiting[0]:open[place];
  const looked=(row:Row)=>row.yes||row.state==='off';
  const lines=[...inOrder.filter(row=>looked(row)&&row!==current).sort((a,b)=>(a.seen??0)-(b.seen??0)),...waiting.filter(row=>row!==current).reverse()];
  const seen=useRef(0);

  /* —— 上面那句 —— */
  const silent=open.filter(row=>!row.note.trim()).length,asking=open.find(needs),single=rows[0];
  /** 说的是别人，却记在了自己名下：只能给自己记任务的人会这样 */
  const held=(row:Row)=>row.owner_id===me.id&&Boolean(row.missed);
  const miss=(row:Row)=>row.missed==='no'?`你不能给${row.said}派活`:`没找到「${row.said}」`;
  const lead=!many?held(single)?`${miss(single)}，先记在你名下`:needs(single)?single.asWhom==='same'?`有${counted(single.ask?.length??2)}位${single.said}，先选是哪位`:single.said?`${miss(single)}，先选交给谁`:'整理好了，还没说交给谁'
      :single.due&&single.due<beijingDay(new Date())?'这个日期已经过了，看看是不是写错':single.due?'整理好了，看一眼就可以安排':'整理好了，还没说什么时候要'
    :long?!waiting.length?'都看过了，可以安排':waiting.length<inOrder.length?`看过 ${inOrder.length-waiting.length} 件，还剩 ${waiting.length} 件`:`一共 ${inOrder.length} 件，${silent?`先看 ${silent} 件还没说要求的`:open.some(row=>row.priority===priorities[0])?'先看重要且紧急的':'按日期排好了'}`
    :`${rows.some(row=>row.state==='done')?`还剩 ${open.length} 件`:`排好了 ${open.length} 件`}${asking?`。先选${asking.asWhom==='same'?'是'+whoAsk(asking):whoAsk(asking)}`:open.some(held)?'。你不能给别人派活，先都记在你名下':silent?`。${silent} 件还没说要求`:''}`;
  const tell=useRef(onLead);tell.current=onLead;
  useEffect(()=>{if(team||error)tell.current?.(lead);},[lead,team,error]);

  const finish=(next:Row[])=>{setRows(next);if(next.some(row=>row.state==='open'))return;
    for(const row of next)keepSignal(me.id,'arrange',row.state==='done'?'start':'cancel',row.title,changed(row));
    const sent=next.filter(row=>row.state==='done'),count=sent.length;if(count){remember(sent);fly(document.querySelector('.new-conversation-empty')?'.home-prompts__item--just':`[data-work-id="${sent[sent.length-1].key}"]`);}if(count>1)toast(`已安排 ${count} 件。`);onDone();};
  // 主页最上面留一行：一件写名字和给了谁，几件写一共几件
  const remember=(sent:Row[])=>{
    const row=sent[sent.length-1],byAi=sent.length===1&&row.owner_id==='ai',project=row.project_id;
    keepJust({owner:me.id,mark:byAi?null:project?projectLook(project,team?.projects.find(item=>item.id===project)):null,...(byAi?{chat:chats.current.get(row.key)}:{task:sent.find(item=>item.owner_id!=='ai')?.key}),
      title:sent.length>1?`已安排 ${sent.length} 件`:row.title.trim(),
      note:byAi?'AI 正在做 · 今天':sent.length>1?[...new Set(sent.filter(item=>item.owner_id!==me.id).map(nameOf))].join('、')||'都是我的':[row.owner_id===me.id?'':nameOf(row),row.due?nearDay(row.due):'随时'].filter(Boolean).join(' · ')});
  };
  /** 卡片上起的新项目，真要安排时才建 */
  const settle=async(chosen:Row[])=>{
    const made=new Map<string,string>();
    for(const id of new Set(chosen.filter(row=>row.owner_id!=='ai').map(row=>row.project_id).filter((id):id is string=>!!id?.startsWith(NEW)))){
      const name=id.slice(NEW.length),same=team?.projects.find(item=>item.name===name&&!item.ended);
      if(same){made.set(id,same.id);continue;}
      const today=beijingDay(new Date()),last=chosen.map(row=>row.due??'').sort().at(-1)||today,was=new Set(team?.projects.map(item=>item.id));
      const next=await saveWorkManagementProject({name,ownerUserId:me.id,start:today,end:last<today?today:last,ended:false});setTeam(next);
      made.set(id,next.projects.find(item=>item.name===name&&!was.has(item.id))!.id);
    }
    if(made.size)setRows(old=>old.map(row=>row.project_id&&made.has(row.project_id)?{...row,project_id:made.get(row.project_id)!}:row));
    return chosen.map(row=>row.project_id&&made.has(row.project_id)?{...row,project_id:made.get(row.project_id)!}:row);
  };
  const arrange=async(picks:Row[])=>{
    if(sending.current||picks.some(row=>!row.owner_id||!row.title.trim()))return;
    sending.current=true;setBusy(true);setError('');
    const done=new Set<string>();
    try{
      const chosen=await settle(picks),own=chosen.filter(row=>row.owner_id!=='ai');
      if(own.length){
        const saved=await saveWorkManagementState(own.map(row=>toApi({...blank(row.due??''),id:row.key,title:row.title.trim(),note:row.note.trim(),ownerUserId:row.owner_id!,projectId:row.project_id??undefined,priority:row.priority||'重要不紧急',repeat:row.due?row.repeat:'',start:row.start||undefined,
          subs:row.steps.map(step=>({id:step.id,title:step.title,done:false,due:step.due,files:[],step:true}))})),[]);
        own.forEach(row=>done.add(row.key));window.dispatchEvent(new Event(WORK_SAVED));
        // 任务已经存好，企业微信那边没建成只提醒一句
        const also=own.filter(row=>row.owner_id===me.id&&(row.also??wants)&&wecom==='connected'),made=await Promise.all(also.map(row=>wecomTodo(row.key,me.id).catch(reason=>({state:'failed',message:(reason as Error).message}))));
        const missed=made.find(one=>one.state!=='done');if(missed)toast(`企业微信里没有建成：${missed.message||'再到企业微信里补一条'}`,{tone:'error'});
        const sent=saved.notice?.sent??[],failed=saved.notice?.failed??[];
        if(rows.length===1||sent.length||failed.length)toast((own.length>1?`已安排 ${own.length} 件。`:own[0].owner_id===me.id?made.length&&!missed?'已加到你的任务，企业微信也建了一条。':'已加到你的任务。':`已安排给${nameOf(own[0])}。`)+(sent.length?`已用企业微信通知${sent.join('、')}。`:'')+(failed.length?`企业微信没有送达${failed.join('、')}，自己说一声。`:''),{tone:failed.length?'info':'success'});
      }
      for(const row of chosen.filter(item=>item.owner_id==='ai')){
        const made=await handOver(null,{title:row.title.trim(),content:[row.title.trim(),row.note.trim(),...row.steps.map(step=>step.title),row.due&&`${dayText(row.due)}前要。`].filter(Boolean).join('。'),submission_key:row.key,project_id:null,with_context:false,execution_mode:'default',file_ids:[],skill_ids:[]},me.id,selection);
        chats.current.set(row.key,made.conversation.id);done.add(row.key);if(rows.length===1)toast('已经交给 AI，做好了会提醒你。');
      }
    }catch(failure){setError((failure as Error).message||'没有安排成，再试一次');}
    finally{
      sending.current=false;
      if(done.size&&many&&!spread)await away(true);
      setBusy(false);if(done.size)finish(rows.map(row=>done.has(row.key)?{...row,state:'done'}:row));
    }
  };
  // 补一句：连同卡片上改过的一起重新整理，已经安排的不再动
  const add=async()=>{
    const extra=more.trim();if(!extra||adding)return;
    const steps=extra.match(/^步骤[：:](.+)/s);
    if(steps&&current){change(current.key,{steps:[...current.steps,...steps[1].split(/[、，,；;\n]/).map(title=>title.trim()).filter(Boolean).map(title=>({id:createClientId(),title:title.slice(0,200),due:''}))]});setMore('');return;}
    setAdding(true);setError('');
    const told=open.map(row=>`${nameOf(row)||row.said||'我'}：${row.title}${row.due?`，${row.due} 前`:''}${row.repeat?'，每周重复':''}${row.note?`，要求：${row.note}`:''}${row.project_id?`，项目：${projects.find(item=>item.id===row.project_id)?.title??''}`:''}。`).join('\n');
    const sorted=await sortSentence(`${told}\n补充：${extra}`,me.id,'team').catch(()=>null);
    setAdding(false);
    if(sorted?.kind==='arrange'&&sorted.items.length){
      // 件数没变就接着用原来的卡片，自己改过的优先级、步骤还在
      const kept=sorted.items.length===open.length?rowsOf(sorted.items).map((row,index)=>({...row,was:open[index].was,key:open[index].key,start:open[index].start,steps:open[index].steps,priority:row.priority||open[index].priority,yes:open[index].yes,seen:open[index].seen})):rowsOf(sorted.items);
      setRows([...rows.filter(row=>row.state!=='open'),...kept]);setMore('');setAt(0);if(kept.length>LONG){setLong(true);setSpread(true);}
    }else setError('这句没有补进去，换个说法再试一次。');
  };

  /* —— 动起来 —— */
  const away=async(sent:boolean)=>{
    const card=box.current?.querySelector('.arrange__deck > .hand-off__card');if(!card||lessMotion())return;
    card.nextElementSibling?.setAttribute('data-up','');
    await card.animate([{},{transform:sent?'translate(70%,-26px) scale(.9) rotate(7deg)':'translate(-34%,14px) scale(.86) rotate(-5deg)',opacity:0}],{duration:230,easing:'cubic-bezier(.4,0,.8,.6)',fill:'forwards'}).finished.catch(()=>{});
  };
  const nudge=()=>{
    if(!lessMotion())box.current?.querySelector('.arrange__who')?.animate([0,-7,6,-4,2,0].map(x=>({transform:`translateX(${x}px)`})),{duration:340});
    const row=asking&&needs(current??asking)?current??asking:asking;if(row)toast(row.asWhom==='same'?`先选是${whoAsk(row)}`:'先选交给谁',{tone:'info'});
    if(row&&spread)setPicked(row.key);else if(row&&many)setAt(open.indexOf(row));
  };
  // 翻一件：手上那张始终在最上面。往后，它带着角度甩到左边，再插回最底下；往前，最底下那张从左边抽出来盖上。其余几张在三层姿态之间升降
  const turned=useRef<{step:1|-1,from:Map<string,string>,height:number}|null>(null),drag=useRef<{card:HTMLElement,x:number,y:number,at:number,on:boolean,by:number,end:boolean}|null>(null);
  const landed=useRef(0);
  const deckCards=()=>[...box.current?.querySelectorAll<HTMLElement>('.arrange__deck > .hand-off__card')??[]];
  const turn=(step:1|-1)=>{
    const next=place+step;if(busy||next<0||next>=open.length)return;
    if(!lessMotion()){const cards=deckCards();turned.current={step,from:new Map(cards.map(card=>[card.dataset.key!,getComputedStyle(card).transform])),height:cards[0]?.offsetHeight??0};
      // 卡上的字一直在，等整张被盖住才收
      cards.forEach((card,index)=>card.toggleAttribute('data-up',!index));box.current?.querySelector('.arrange__deck')?.setAttribute('data-turning','');window.clearTimeout(landed.current);}
    setAt(next);
  };
  const flip=({step,from,height}:NonNullable<typeof turned.current>)=>{
    const css=getComputedStyle(document.documentElement),curve=(name:string)=>css.getPropertyValue(name).trim()||'ease-out',spring=curve('--ds-spring-soft'),cards=deckCards(),mover=step>0?cards.at(-1):cards[0];
    for(const card of cards){
      card.getAnimations().forEach(animation=>animation.id==='turn'&&animation.cancel());
      const start=from.get(card.dataset.key!)??'none';
      if(card!==mover){card.animate([{transform:start},{}],{id:'turn',duration:480,easing:spring});continue;}
      // 甩到几乎离开这一摞才换上下层，看不出跳
      const out={transform:'translateX(-92%) rotate(-7deg)',offset:.36},[above,below]=[12,1],now=step>0?above:below,later=step>0?below:above,tall=step>0?{height:height+'px'}:{};
      const settled=step>0?{height:card.offsetHeight+'px'}:{};
      card.animate([{transform:start,zIndex:now,...tall,easing:'cubic-bezier(.3,.1,.4,1)'},{...out,zIndex:now,...tall},{...out,zIndex:later,...settled,easing:spring},{zIndex:later,...settled}],{id:'turn',duration:600});
    }
    landed.current=window.setTimeout(()=>{cards.forEach(card=>card.removeAttribute('data-up'));cards[0]?.parentElement?.removeAttribute('data-turning');landed.current=0;},600);
  };
  const grab=(event:ReactTouchEvent<HTMLElement>)=>{
    const touch=event.touches[0],card=event.currentTarget;
    drag.current=open.length<2||busy||event.touches.length>1||(card.contains(document.activeElement)&&document.activeElement instanceof HTMLTextAreaElement)?null:{card,x:touch.clientX,y:touch.clientY,at:event.timeStamp,on:false,by:0,end:false};
  };
  const pull=(event:ReactTouchEvent<HTMLElement>)=>{
    const held=drag.current;if(!held)return;const dx=event.touches[0].clientX-held.x,dy=event.touches[0].clientY-held.y;
    if(!held.on){if(Math.hypot(dx,dy)<8)return;if(Math.abs(dy)>Math.abs(dx)){drag.current=null;return;}held.on=true;held.x=event.touches[0].clientX;held.card.nextElementSibling?.setAttribute('data-up','');return;}
    held.end=dx>0?!place:place>=open.length-1;held.by=held.end?dx*.22:dx;
    if(!lessMotion())held.card.style.transform=`translateX(${held.by}px) rotate(${held.by*.022}deg)`;
  };
  const release=(event:ReactTouchEvent<HTMLElement>)=>{
    const held=drag.current;drag.current=null;if(!held?.on)return;
    const {card,by,end}=held,far=Math.abs(by),quick=far/(event.timeStamp-held.at)>.45&&far>24,was=card.style.transform;
    if(event.type==='touchend'&&!end&&(quick||far>=card.offsetWidth*.26))turn(by<0?1:-1);
    else if(was)card.animate([{transform:was},{transform:'none'}],{duration:400,easing:getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-tap').trim()||'ease-out'});
    if(!landed.current)card.nextElementSibling?.removeAttribute('data-up');
    card.style.transform='';
  };
  const top=spread?'list':current?.key,before=useRef(top);
  useLayoutEffect(()=>{
    if(before.current===top)return;const was=before.current;before.current=top;if(lessMotion()||!box.current)return;
    const spring=getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-soft').trim()||'ease-out';
    if(top==='list'){[...box.current.querySelectorAll('.arrange__list > li')].reverse().forEach((row,index)=>row.animate([{transform:`translateY(${index*22+24}px) scale(.96)`,opacity:0},{transform:'none',opacity:1}],{duration:505,easing:spring,delay:index*28,fill:'backwards'}));return;}
    const turning=turned.current;turned.current=null;if(turning){flip(turning);return;}
    box.current.querySelectorAll<HTMLElement>('.arrange__deck > .hand-off__card').forEach((card,index)=>{const deep=index+1;
      card.animate([was==='list'?{transform:`translateY(${index*70}px)`,opacity:.3}:{transform:`translateY(${deep*11}px) scale(${1-deep*.045}) rotate(${[1.3,-1.5,0][index]}deg)`,opacity:index>1?0:1},{}],{duration:505,easing:spring});});
  },[top]);
  // 清单：看完的飞到最上面，下一件从列表落进下面的操作区
  const spots=useRef(new Map<string,[number,boolean]>()),tall=useRef(0);
  useLayoutEffect(()=>{
    const list=box.current?.querySelector<HTMLElement>('.arrange__list');if(!spread||!list){spots.current.clear();tall.current=0;return;}
    const card=list.parentElement!,act=card.querySelector<HTMLElement>('.arrange__op'),home=card.getBoundingClientRect().top,all=[...list.querySelectorAll<HTMLElement>('li')];
    const full=48+all.length*44+12+(act?.offsetHeight??0);tall.current=long?tall.current||full:act?.dataset.key?full:tall.current||full;card.style.setProperty('--tall',tall.current+'px');
    const read=[...all].reverse().find(row=>row.dataset.state);if(read)list.scrollTop=Math.max(list.scrollTop,read.offsetTop+read.offsetHeight*2.5-list.clientHeight);
    const old=spots.current,next=new Map<string,[number,boolean]>();
    all.forEach(row=>next.set(row.dataset.key!,[row.getBoundingClientRect().top-home,false]));
    if(act?.dataset.key)next.set(act.dataset.key,[act.querySelector('.hand-off__title')!.getBoundingClientRect().top-home,true]);
    spots.current=next;if(!old.size||lessMotion())return;const move={duration:460,easing:CURVE};
    all.forEach(row=>{const from=old.get(row.dataset.key!),to=next.get(row.dataset.key!)![0];if(!from)return;
      if(from[1]){const copy=document.createElement('ul');copy.className='arrange__list arrange__fly';copy.inert=true;copy.append(row.cloneNode(true));copy.style.top=to+'px';row.style.visibility='hidden';card.append(copy);
        copy.animate([{transform:`translateY(${from[0]-to-8}px)`},{transform:'none'}],move).finished.catch(()=>{}).then(()=>{copy.remove();row.style.visibility='';});}
      else if(from[0]!==to)row.animate([{transform:`translateY(${from[0]-to}px)`},{transform:'none'}],move);});
    const came=act?.dataset.key?old.get(act.dataset.key):undefined;
    if(act&&(came&&!came[1]||!act.dataset.key&&[...old.values()].some(spot=>spot[1])))[...act.children].forEach(part=>part.animate([{transform:'translateY(-18px)',opacity:0},{transform:'none',opacity:1}],move));
  });
  const settled=(row:Row,patch:Partial<Row>)=>{change(row.key,{...patch,seen:row.seen??++seen.current});setPicked('');};
  const agree=(row:Row)=>{if(needs(row))return nudge();if(lessMotion())return settled(row,{yes:true});setSaid(true);setTimeout(()=>{setSaid(false);settled(row,{yes:true});},600);};

  /* —— 卡片上的几样东西 —— */
  const owner=(row:Row)=><WorkbenchOptionMenu label="负责人" value={row.owner_id??''} disabled={busy||!team} className="arrange__pick"
    display={<>{row.owner_id==='ai'?<Bot size={20} aria-hidden="true"/>:row.owner_id&&<UserAvatar className="arrange__face" user={{id:row.owner_id,display_name:nameOf(row)||'同',avatar_id:row.owner_id===me.id?me.avatar_id:personOf(row.owner_id)?.avatar_id}}/>}<span data-empty={!row.owner_id||undefined}>{row.owner_id===me.id?'我':nameOf(row)||(team?'别人':'正在读取')}</span><ChevronDown size={16} aria-hidden="true"/></>}
    options={[...(ai?[{value:'ai',label:'AI',icon:<Bot size={20} aria-hidden="true"/>}]:[]),...people.map(person=>({value:person.id,label:person.id===me.id?`我（${person.name}）`:person.name,icon:<UserAvatar className="arrange__face" user={{id:person.id,display_name:person.name,avatar_id:person.id===me.id?me.avatar_id:person.avatar_id}}/>,description:person.department||undefined}))]} onSelect={value=>change(row.key,{owner_id:value})}/>;
  /** 同名的写部门，部门也一样就写名字；清单里两样都写 */
  const who=(row:Row,full:boolean)=>{
    const some=(row.ask??[]).map(personOf).filter(person=>!!person),apart=new Set(some.map(person=>person.department)).size===some.length&&some.every(person=>person.department);
    return <div className="arrange__who" role="group" aria-label={whoAsk(row)}>{some.slice(0,4).map(person=><button key={person.id} type="button" disabled={busy} aria-pressed={row.owner_id===person.id} onClick={()=>change(row.key,{owner_id:person.id})}>{row.asWhom==='none'?person.name:full?[person.name,person.department].filter(Boolean).join(' · '):apart?person.department:person.name}</button>)}
      {(row.asWhom==='none'&&people.length>some.length||some.length>4)&&owner(row)}</div>;
  };
  const choosing=(row:Row)=>Boolean(row.ask&&(!row.owner_id||row.ask.includes(row.owner_id)));
  const day=(row:Row,brief=false)=><QuickDay label="截止日期" value={row.due??''} disabled={busy} onChange={date=>change(row.key,{due:date||null})} display={<><span>{row.due?brief?shortDay(row.due):dayLabel(row.due):brief?'选日期':'随时'}</span><ChevronDown size={16} aria-hidden="true"/></>}/>;
  const priority=(row:Row)=><WorkbenchOptionMenu label="优先级" value={row.priority} disabled={busy} options={[...priorities.map(name=>({value:name,label:name})),{value:'',label:'不标优先级'}]} onSelect={value=>change(row.key,{priority:value})} display={<><span>{row.priority}</span><ChevronDown size={16} aria-hidden="true"/></>}/>;
  const mayMake=(team?.level??0)>=3;
  const project=(row:Row)=><ProjectPill plain={many} projects={projects} value={row.project_id} disabled={busy||!team} onChange={id=>change(row.key,{project_id:id})} onName={mayMake?name=>change(row.key,{project_id:NEW+name}):undefined}/>;
  const words=(row:Row)=><><textarea className="hand-off__title" rows={1} aria-label="做什么" placeholder="要做什么" maxLength={200} value={row.title} disabled={busy} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} onChange={event=>change(row.key,{title:event.target.value.replace(/\n/g,'')})}/>
    <textarea className="hand-off__want" rows={1} aria-label="要求" placeholder="还没说要求" maxLength={2000} value={row.note} disabled={busy} onChange={event=>change(row.key,{note:event.target.value})}/>
    {row.steps.length>0&&<ol className="arrange__steps">{row.steps.map(step=>{const set=(patch:Partial<Step>|null)=>change(row.key,{steps:row.steps.flatMap(item=>item.id!==step.id?[item]:patch?[{...item,...patch}]:[])});
      return <li key={step.id}><i aria-hidden="true"/><span>{step.title}</span><QuickDay label={`${step.title}哪天做完`} none="去掉这一步" value={step.due} onChange={date=>set(date?{due:date}:null)} display={step.due?shortDay(step.due):'选日期'}/></li>;})}</ol>}</>;
  const reviewers=(row:Row)=>row.owner_id==='ai'?'你':personOf(row.owner_id)?.reviewers?.map(name=>name===me.display_name?'你':name).join('、')||(row.owner_id&&team?'还没有':'看交给谁');
  const leave=(outcome:'cancel'|'ask')=>{for(const row of rows)keepSignal(me.id,'arrange',row.state==='done'?'start':row.state==='off'?'cancel':outcome,row.title,changed(row));};
  const cancel=()=>{leave('cancel');onCancel(rows.some(row=>row.state==='done'));};
  const drop=async(row:Row)=>{if(!many)return cancel();await away(false);finish(rows.map(item=>item.key===row.key?{...item,state:'off',seen:++seen.current}:item));};
  const yes=(row:Row)=>{const name=nameOf(row),stuck=needs(row);
    return <button type="button" className="primary-button" disabled={busy||!team||!row.title.trim()} aria-disabled={stuck||undefined} onClick={()=>stuck?nudge():void arrange([row])}>{busy?'正在安排':many?'确认':stuck?row.asWhom==='same'?'先选'+whoAsk(row):'先选交给谁':row.owner_id==='ai'?'交给 AI':row.owner_id===me.id?'加到我的任务':team||name?`安排给${name}`:'安排'}</button>;};
  const trouble=error&&<p role="alert">{error} {!team&&<button type="button" className="source-link" onClick={read}>重试</button>}</p>;
  const everything=(chosen:Row[])=>chosen.some(needs)?nudge():void arrange(chosen);
  const card=(row:Row,index:number)=><div className="hand-off__card" key={row.key} data-key={row.key} inert={index>0} style={{'--deep':index,zIndex:9-index} as CSSProperties}
    onTouchStart={index?undefined:grab} onTouchMove={index?undefined:pull} onTouchEnd={index?undefined:release} onTouchCancel={index?undefined:release}>
    <div className="hand-off__top">{project(row)}{many?<small>{rows.indexOf(row)+1}/{rows.length}</small>
      :<WorkbenchOptionMenu label="更多选项" className="arrange__more" align="r" value="" disabled={busy} display={<MoreDots size={18} aria-hidden="true"/>}
        options={[...(row.priority?[]:[{value:'priority',label:'优先级',children:priorities.map(name=>({value:name,label:name}))}]),...(row.start?[]:[{value:'start',label:'开始日期'}]),{value:'steps',label:'步骤'},{value:'all',label:'文件和更多'}]}
        onSelect={value=>{if(value==='start')change(row.key,{start:beijingDay(new Date())});else if(value==='steps'){setMore('步骤：');requestAnimationFrame(()=>line.current?.focus());}
          else if(value==='all')onMore({title:row.title,note:row.note,due:row.due??'',start:row.start||undefined,projectId:row.project_id?.startsWith(NEW)?undefined:row.project_id??undefined,priority:row.priority||'重要不紧急',repeat:row.repeat,subs:row.steps.map(step=>({id:step.id,title:step.title,done:false,due:step.due,files:[],step:true})),...(row.owner_id&&row.owner_id!=='ai'?{ownerUserId:row.owner_id,owner:nameOf(row)}:{})});
          else change(row.key,{priority:value});}}/>}</div>
    {words(row)}
    <dl><div><dt>{choosing(row)?whoAsk(row):'负责人'}</dt><dd>{choosing(row)?who(row,false):owner(row)}</dd></div><div><dt>验收人</dt><dd>{reviewers(row)}</dd></div><div><dt>截止</dt><dd data-menu-end>{day(row)}</dd></div>
      {row.was?.repeat&&<div><dt>重复</dt><dd data-menu-end>{row.owner_id==='ai'?'交给 AI 的只做这一次':!row.due?'选了截止日期才能重复':<WorkbenchOptionMenu label="重复" value={row.repeat??''} disabled={busy} className="arrange__pick" display={<><span>{row.repeat?'每周':'不重复'}</span><ChevronDown size={16} aria-hidden="true"/></>} options={[{value:'weekly',label:'每周',description:'做完这次，自动排下周的'},{value:'',label:'不重复'}]} onSelect={value=>change(row.key,{repeat:value as Row['repeat']})}/>}</dd></div>}
      {row.start&&<div><dt>开始</dt><dd data-menu-end><QuickDay label="开始日期" none="不写开始" value={row.start} onChange={date=>change(row.key,{start:date})} display={<><span>{dayLabel(row.start)}</span><ChevronDown size={16} aria-hidden="true"/></>}/></dd></div>}
      {row.priority&&<div><dt>优先级</dt><dd data-menu-end>{priority(row)}</dd></div>}
      {row.owner_id===me.id&&(wecom==='connected'||wants&&wecom==='off')&&<div><dt className="arrange__also"><PluginIcon name="企业微信" kind="link" size={24}/>企业微信也建一条</dt><dd>{wecom==='connected'?<button type="button" className="arrange__on" role="switch" aria-checked={row.also??wants} aria-label="企业微信也建一条" disabled={busy} onClick={()=>change(row.key,{also:!(row.also??wants)})}><i className="plugin-track"/></button>:'还没连'}</dd></div>}</dl>
    {index===0&&trouble}
    <footer><button type="button" className="secondary-button" disabled={busy} onClick={()=>void drop(row)}>{many?'不要':'取消'}</button>{yes(row)}</footer>
  </div>;
  if(!current&&!spread)return null;
  const together=new Set(open.map(row=>row.project_id)).size===1?open[0].project_id:null,go=inOrder.filter(row=>row.state==='open');
  return <section ref={box} tabIndex={-1} className="hand-off arrange" role="dialog" aria-label={many?'新任务，几件':'新任务'} onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();cancel();}
    else if(many&&!spread&&(event.key==='ArrowLeft'||event.key==='ArrowRight')&&!event.defaultPrevented&&!(event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)&&!(event.target as HTMLInputElement).value&&!(event.target as Element).closest('[role=menu],[role=listbox],details[open]')){event.preventDefault();turn(event.key==='ArrowLeft'?-1:1);}}}>
    {spread?<div className="hand-off__card arrange__sheet" data-end={!current||undefined}>
      <div className="hand-off__top"><ProjectPill plain projects={projects} value={together} disabled={busy||!team} onChange={id=>setRows(old=>old.map(row=>row.state==='open'?{...row,project_id:id}:row))} onName={mayMake?name=>setRows(old=>old.map(row=>row.state==='open'?{...row,project_id:NEW+name}:row)):undefined}/>
        <span className="arrange__acts">{waiting.length>1&&<button type="button" disabled={busy} onClick={()=>{if(waiting.some(needs))return nudge();setRows(old=>old.map(row=>row.state==='open'&&!row.yes?{...row,yes:true,seen:++seen.current}:row));setPicked('');}}>全部确认</button>}{!long&&<button type="button" disabled={busy} onClick={()=>{setSpread(false);if(!open.length)finish(rows);}}>收起来</button>}</span><small>{inOrder.filter(looked).length}/{inOrder.length}</small></div>
      <ul className="arrange__list">{lines.map(row=><li key={row.key} data-key={row.key} data-state={row.state==='off'?'off':row.yes?'yes':undefined}>
        <button type="button" role="checkbox" aria-checked={Boolean(row.yes&&row.state==='open')} aria-label={row.title} disabled={busy} onClick={()=>{if(needs(row))setPicked(row.key);else if(looked(row))change(row.key,{state:'open',yes:false,seen:undefined});else change(row.key,{yes:true,seen:++seen.current});}}>{row.yes&&row.state==='open'&&<Check size={14}/>}</button>
        <button type="button" disabled={busy} aria-label={row.state==='off'?`恢复${row.title}`:undefined} onClick={()=>{if(row.state==='off')change(row.key,{state:'open',yes:false,seen:undefined});else setPicked(row.key);}}><b>{row.title}</b>{row.priority?<mark>{row.priority}</mark>:!row.note.trim()&&<small>还没说要求</small>}
          {row.state==='off'?<i><PutBack size={18}/></i>:<time>{[row.owner_id===me.id?'我':nameOf(row)||row.said,row.due&&shortDay(row.due)].filter(Boolean).join(' · ')}</time>}</button></li>)}</ul>
      {current?<div className="arrange__op" data-key={current.key}>{words(current)}{choosing(current)&&who(current,true)}
        <div className="arrange__line">{!choosing(current)&&owner(current)}{day(current,true)}{current.priority&&priority(current)}</div>{trouble}
        <footer>{said?<span className="arrange__ok"><Check size={18}/>已确认</span>:<><button type="button" className="secondary-button" disabled={busy} onClick={()=>settled(current,{state:'off',yes:false})}>不要</button><button type="button" className="primary-button" disabled={busy||!team||!current.title.trim()} aria-disabled={needs(current)||undefined} onClick={()=>agree(current)}>确认</button></>}</footer></div>
        :<div className="arrange__op">{trouble}<button type="button" className="primary-button arrange__go" disabled={busy||!go.length} onClick={()=>everything(go)}>{busy?'正在安排':`安排 ${go.length} 件`}</button></div>}
    </div>:<div className="arrange__deck" data-more={many||undefined}>
      {[...open.slice(place),...open.slice(0,place)].map(card)}
      {open.length>1&&<><button type="button" className="arrange__turn" aria-label="上一件" disabled={!place||busy} onClick={()=>turn(-1)}><ChevronLeft size={20}/></button><button type="button" className="arrange__turn" aria-label="下一件" disabled={place===open.length-1||busy} onClick={()=>turn(1)}><ChevronRight size={20}/></button></>}
      {open.length>1&&<div className="arrange__all"><button type="button" disabled={busy} onClick={()=>setSpread(true)}>摊开看</button><button type="button" disabled={busy} onClick={()=>everything(open)}>全部确认</button></div>}
    </div>}
    <div className="hand-off__row">{many&&<button type="button" className="arrange__close" aria-label="取消" data-tooltip="都不安排了" disabled={busy} onClick={cancel}><X size={20} aria-hidden="true"/></button>}
      <label data-on={more.trim()?'':undefined}><input ref={line} type="text" enterKeyHint="send" aria-label="再补一句" placeholder={adding?'正在补进卡片':'再补一句'} maxLength={1000} value={adding?'':more} disabled={busy} readOnly={adding} onChange={event=>setMore(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void add();}}}/>
        <button type="button" aria-label="补进卡片" disabled={adding||!more.trim()} onClick={()=>void add()}><ArrowUp size={18}/></button></label>
      <button type="button" disabled={busy} title={text} onClick={()=>{leave('ask');onAsk();}}><AskArrow size={20} aria-hidden="true"/>去提问</button></div>
  </section>;
}
