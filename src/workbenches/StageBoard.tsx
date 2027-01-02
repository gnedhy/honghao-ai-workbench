// 看板的骨架：列、拖动、手机的格子和长按菜单。卡片长什么样、能不能放由用它的页面给。
import {Fragment,useCallback,useEffect,useLayoutEffect,useRef,useState,type DragEvent,type PointerEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {EmptyList} from '../icons';
import {Blank} from '../components/Blank';
import {BoardMoves} from '../components/BoardMoves';
import {DragSlot,DropHint,dropColumnClass,glide,useDragCard,type DropTone} from '../components/BoardDrag';
import {Rolling} from '../components/Rolling';
import {useBackStep} from '../components/backStep';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {lessMotion} from '../motion';
import {rowsIn} from '../components/place';
import {MOVE} from '../components/settle';
import {StageMark,stages,type Stage} from './workManagementShared';

export type Drop={stage:Stage;anchorId:string|null;placement:'before'|'after'};
const TONE:Record<Stage,DropTone>={待执行:'idle',处理中:'active',待跟进:'attention',待验收:'review',已完成:'done'};
/** 按手里卡片的上边缘和其他卡片的中线比，得出插在谁前面。拖动会反复触发这里，所以只看位置，不看原顺序，插入点不会来回跳。 */
function reorderAt(column:HTMLElement,dragId:string,cardTop:number) {
 const list=column.querySelector<HTMLElement>('.wm-column-list'),cards=[...column.querySelectorAll<HTMLElement>('[data-work-id]')].filter(card=>card.dataset.workId!==dragId);
 if(!list||!cards.length)return {anchorId:null,placement:'after' as const};
 const y=cardTop-list.getBoundingClientRect().top+list.scrollTop,middle=(card:HTMLElement)=>{const slot=card.closest<HTMLElement>('.drag-slot')!;return slot.offsetTop+slot.offsetHeight/2;};
 const sorted=cards.sort((a,b)=>middle(a)-middle(b)),next=sorted.find(card=>y<middle(card));
 return next?{anchorId:next.dataset.workId!,placement:'before' as const}:{anchorId:sorted.at(-1)!.dataset.workId!,placement:'after' as const};
}
type Row={id:string;title:string;stage:Stage};
export type BoardGroup<T>={name:string;rows:T[];late?:boolean;/** 只是顺便列出来，不算要处理的 */ahead?:boolean};
export type Drawn<T>={named:boolean;onOpen:(row:T)=>void;onDragStart?:(event:DragEvent<HTMLElement>,row:T)=>void;onDragEnd?:()=>void};
type Props<T extends Row>={rows:T[];/** 现在看谁的 */scene?:string;/** 手机上记住停在哪一格，各页记各页的 */memo:{tab:number};movable:boolean;narrowed:boolean;groups:(rows:T[])=>BoardGroup<T>[];
 may:(row:T,to:Stage)=>boolean;/** 放不进去的原因；没说放到哪时是长按 */refuse:(row:T,to?:Stage)=>string;/** 松手会做什么 */release:(to:Stage,row:T)=>string;/** 长按菜单里的字 */moveText:(to:Stage,row:T)=>string;/** 要先问一句才换的，卡片先回原位 */asks?:(row:T,to:Stage)=>boolean;
 card:(row:T,drawn:Drawn<T>)=>ReactNode;onOpen:(row:T)=>void;onStage:(row:T,stage:Stage)=>void;/** 同一列里换顺序；不给就不能换 */onOrder?:(id:string,target:Drop)=>void;
 /** 筛完什么都没有时放在这里，手机上状态那一排还在 */none?:ReactNode;/** 手机上插在状态下面的一条 */notice?:ReactNode};
/** 五列看板：电脑拖着换状态；手机一次看一个状态，左右滑着换，长按移动。团队工作和 AI工作用同一个。 */
export function StageBoard<T extends Row>(props:Props<T>) {return useSheetMode()?<PhoneBoard {...props}/>:props.none??<WideBoard {...props}/>;}

function WideBoard<T extends Row>({rows,scene,movable,may,refuse,release,asks,card,onOpen,onStage,onOrder}:Props<T>) {
 const board=useRef<HTMLDivElement>(null),{start,stop,land,landing}=useDragCard(),held=useRef<{id:string;offsetY:number}|null>(null),frame=useRef(0),moved=useRef(false);
 const [dragId,setDragId]=useState<string|null>(null),[height,setHeight]=useState(0),[over,setOver]=useState<Drop|null>(null),drag=rows.find(row=>row.id===dragId);
 const finish=useCallback(()=>{cancelAnimationFrame(frame.current);stop();held.current=null;window.setTimeout(()=>{moved.current=false;},0);setDragId(null);setOver(null);},[stop]);
 // 拖动途中这张卡没了、或者被别处换了状态，原卡片可能收不到结束事件，这里清掉；只是列表刷新不打断；正滑向落点的让它滑完
 const heldStage=drag?.stage;
 useEffect(()=>{if(held.current&&dragId&&!heldStage&&!landing())finish();},[dragId,heldStage,finish,landing]);
 const stageAt=useRef<Stage|undefined>(undefined);
 useEffect(()=>{if(!dragId){stageAt.current=undefined;return;}if(stageAt.current&&heldStage&&stageAt.current!==heldStage&&held.current&&!landing())finish();stageAt.current=heldStage;},[dragId,heldStage,finish,landing]);
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
 const home=()=>board.current?.querySelector('.drag-slot.is-active');
 const lift=(event:DragEvent<HTMLElement>,work:T)=>{
  if(!movable){event.preventDefault();return;}
  event.dataTransfer.setData('text/plain',work.id);event.dataTransfer.effectAllowed='move';
  const started=start(event);held.current={id:work.id,offsetY:started.offsetY};moved.current=true;
  // 起拖这一帧不能改原卡片的布局，否则浏览器会取消拖动
  frame.current=requestAnimationFrame(()=>{setHeight(started.height);setDragId(work.id);});
 };
 const end=()=>{window.setTimeout(()=>{moved.current=false;},0);if(!landing())land(home(),finish);};
 const aim=(stage:Stage,column:HTMLElement,y:number):Drop|null=>{const now=held.current,item=now&&rows.find(row=>row.id===now.id);
  return !now||!item||item.stage!==stage&&!may(item,stage)||item.stage===stage&&!onOrder?null:item.stage===stage?{stage,...reorderAt(column,now.id,y-now.offsetY)}:{stage,anchorId:null,placement:'before'};};
 const drop=(stage:Stage,column:HTMLElement,y:number)=>{
  const id=held.current?.id,target=aim(stage,column,y),item=rows.find(row=>row.id===id),crossed=Boolean(item&&item.stage!==stage);
  if(item&&crossed&&!may(item,stage))toast(refuse(item,stage),{tone:'info'});
  // 要先确认的，卡片滑回原位等着
  land(id&&target&&crossed&&!asks?.(item!,stage)?column.querySelector('.drop-hint'):home(),()=>{finish();if(id&&target){if(crossed)onStage(item!,stage);else onOrder?.(id,target);}});
 };
 return <BoardMoves rows={rows} scene={scene} box={board} dragging={dragId!==null}><div className="wm-board" data-drag-board="" ref={board}>{stages.map(stage=>{
  const cards=rows.filter(row=>row.stage===stage),here=over?.stage===stage,receiving=Boolean(drag&&drag.stage!==stage&&may(drag,stage));
  // 列内换顺序时只改显示次序，不挪动正在拖的卡片节点
  let shown=cards.map(row=>row.id),reordering=false;
  if(drag&&!receiving&&here&&over.anchorId){shown=shown.filter(id=>id!==drag.id);shown.splice(shown.indexOf(over.anchorId)+Number(over.placement==='after'),0,drag.id);reordering=shown.some((id,index)=>id!==cards[index].id);}
  return <section key={stage} data-stage={stage} aria-label={stage} className={'wm-column'+dropColumnClass(receiving?here?'target':'open':drag&&drag.stage!==stage?'closed':null)}
   onDragEnter={event=>{if(held.current){event.preventDefault();event.dataTransfer.dropEffect='move';}}}
   onDragOver={event=>{if(!held.current)return;event.preventDefault();const target=aim(stage,event.currentTarget,event.clientY);if(!target)return;event.dataTransfer.dropEffect='move';
    if(landing()||over?.stage===target.stage&&over.anchorId===target.anchorId&&over.placement===target.placement)return;
    if(target.anchorId)glide(event.currentTarget,()=>setOver(target));else{event.currentTarget.querySelector('.wm-column-list')?.scrollTo(0,0);setOver(target);}}}
   onDragLeave={event=>{if(!landing()&&!event.currentTarget.contains(event.relatedTarget as Node))setOver(old=>old?.stage===stage?null:old);}}
   onDrop={event=>{event.preventDefault();drop(stage,event.currentTarget,event.clientY);}}>
   <h3><StageMark stage={stage} dot/>{stage}<Rolling value={cards.length}/></h3>
   <div className="wm-column-list" role="region" aria-label={stage+'任务列表'} tabIndex={0}>{receiving&&here&&<DropHint text={release(stage,drag!)} tone={TONE[stage]} height={height}/>}
    {cards.map(work=><DragSlot key={work.id} active={dragId===work.id} target={reordering} style={{order:shown.indexOf(work.id)}}>{card(work,{named:false,onOpen:item=>{if(!moved.current)onOpen(item);},onDragStart:lift,onDragEnd:end})}</DragSlot>)}</div>
  </section>;})}</div></BoardMoves>;
}

/* —— 手机 —— */
const TOLD='honghao-board-hold-hint',told=()=>{try{return Boolean(localStorage.getItem(TOLD));}catch{return true;}},tell=()=>{try{localStorage.setItem(TOLD,'1');}catch{/* 存不了时 told 也算说过 */}};
function PhoneBoard<T extends Row>({rows,scene,memo,movable,narrowed,groups:sort,may,refuse,moveText,card:draw,onOpen,onStage,none,notice}:Props<T>) {
 const [tab,setTabState]=useState(memo.tab),body=useRef<HTMLDivElement>(null),tabs=useRef<HTMLDivElement>(null),from=useRef(0),touch=useRef<{id:number;x:number;y:number;at:number;dx:number;on:boolean;timer:number}|null>(null),ate=useRef(0),[lifted,setLifted]=useState<{work:T;box:DOMRect}|null>(null);
 const setTab=(next:number)=>{if(next===tab||next<-1||next>=stages.length)return;from.current=next>tab?1:-1;memo.tab=next;setTabState(next);};
 const groups=sort(rows),pressing=groups.reduce((sum,group)=>sum+(group.ahead?0:group.rows.length),0),counts=stages.map(stage=>rows.filter(row=>row.stage===stage).length),here=tab<0?groups.reduce((sum,group)=>sum+group.rows.length,0):counts[tab];
 // 筛完这一格空了，换到有东西的那一格
 const fill=useRef(()=>{});fill.current=()=>{if(narrowed&&rows.length&&!here){const next=counts.findIndex(Boolean);from.current=0;memo.tab=next;setTabState(next);}};
 useEffect(()=>fill.current(),[narrowed,rows.length,here]);
 const turned=useRef(()=>{});turned.current=()=>{
  const on=tabs.current?.querySelector<HTMLElement>('[aria-selected=true]'),strip=tabs.current;
  if(on&&strip)strip.scrollTo({left:on.offsetLeft-(strip.clientWidth-on.offsetWidth)/2,behavior:from.current&&!lessMotion()?'smooth':'auto'});
  if(!from.current)return;
  body.current?.closest('.wm')?.parentElement?.scrollTo(0,0);
  if(!lessMotion())[...body.current?.querySelectorAll(':scope > *, :scope > section > *')??[]].filter(node=>node.tagName!=='SECTION').forEach((node,index)=>node.animate([{opacity:0,transform:`translateX(${from.current*22}px)`},{opacity:1,transform:'none'}],{duration:240,delay:Math.min(index,6)*22,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'}));
  // 第一次换到能移动的状态，说一声可以长按；只说一次
  if(movable&&tab>=0&&tab<3&&rows.length&&!told()){tell();toast('长按任务，可以移到别的状态',{tone:'info'});}
 };
 useLayoutEffect(()=>turned.current(),[tab]);
 const free=(dx=0)=>{const now=touch.current;if(now)clearTimeout(now.timer);touch.current=null;if(!body.current)return;body.current.style.transform='';if(dx&&!lessMotion())body.current.animate([{transform:`translateX(${dx*.4}px)`},{transform:'none'}],MOVE.move);};
 const press=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button||event.clientX<28)return;free();
  const card=(event.target as Element).closest<HTMLElement>('[data-work-id]'),work=card&&!(event.target as Element).closest('.wm-review')?rows.find(row=>row.id===card.dataset.workId):undefined;
  touch.current={id:event.pointerId,x:event.clientX,y:event.clientY,at:performance.now(),dx:0,on:false,timer:work?window.setTimeout(()=>{ate.current=performance.now()+100000;touch.current=null;
   if(!movable||!stages.some(stage=>stage!==work.stage&&may(work,stage)))toast(refuse(work),{tone:'info'});else{navigator.vibrate?.(12);setLifted({work,box:card!.getBoundingClientRect()});}},420):0};
 };
 const drag=(event:PointerEvent<HTMLDivElement>)=>{const now=touch.current;if(!now||now.id!==event.pointerId)return;const dx=event.clientX-now.x,dy=event.clientY-now.y;
  if(!now.on){if(Math.hypot(dx,dy)<9)return;clearTimeout(now.timer);if(Math.abs(dx)<Math.abs(dy)*1.3)return free();now.on=true;event.currentTarget.setPointerCapture(event.pointerId);}
  now.dx=dx;body.current!.style.transform=`translateX(${dx*(tab<0&&dx>0||tab===stages.length-1&&dx<0?.18:.55)}px)`;};
 const release=()=>{const now=touch.current;if(ate.current>performance.now()+1000)ate.current=performance.now()+250;if(!now)return;const {on,dx,at}=now,speed=Math.abs(dx)/(performance.now()-at),next=tab-Math.sign(dx);
  if(!on)return free();ate.current=performance.now()+250;const go=(Math.abs(dx)>64||speed>.45&&Math.abs(dx)>24)&&next>=-1&&next<stages.length;free(go?0:dx);if(go)setTab(next);};
 const before=useRef(rows);
 useLayoutEffect(()=>{const was=new Map(before.current.map(row=>[row.id,row.stage]));before.current=rows;if(lessMotion())return;
  const into=new Set(rows.filter(row=>was.has(row.id)&&was.get(row.id)!==row.stage).map(row=>row.stage));if(into.size===1)tabs.current?.querySelectorAll('b')[stages.indexOf([...into][0])+1]?.animate([{transform:'none'},{transform:'scale(1.35)'},{transform:'none'}],{duration:420,easing:'ease-in-out'});},[rows]);
 const card=(work:T,named=false)=><Fragment key={work.id}>{draw(work,{named,onOpen})}</Fragment>;
 return <div className="wmp"><div ref={tabs} className="wmp-tabs" role="tablist" aria-label="状态">{['要处理',...stages].map((name,index)=><button key={name} type="button" role="tab" aria-selected={tab===index-1} onClick={()=>setTab(index-1)}>{name}<Rolling as="b" value={index?counts[index-1]:pressing}/></button>)}</div>
  {notice}<BoardMoves rows={rows} scene={scene} box={body}><div ref={body} className="wmp-list" data-none={none?'':undefined} onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={()=>free()} onContextMenu={event=>event.preventDefault()} onClickCapture={event=>{if(performance.now()<ate.current){ate.current=0;event.stopPropagation();event.preventDefault();}}}>
   {none??(tab<0?<>{!pressing&&<Blank whole icon={<EmptyList size={24}/>} title="没有要处理的">有事要你处理时会出现在这里</Blank>}{groups.map(({name,rows:list,late})=>list.length>0&&<section key={name} aria-label={name}><h3 className={late?'is-late':undefined}>{name}<span>{list.length}</span></h3>{list.map(work=>card(work,true))}</section>)}</>
    :counts[tab]?rows.filter(row=>row.stage===stages[tab]).map(work=>card(work)):<Blank icon={<EmptyList size={24}/>} title="这里还没有任务"/>)}
  </div></BoardMoves>
  {lifted&&<MoveMenu work={lifted.work} may={may} text={moveText} box={lifted.box} onClose={()=>setLifted(null)} onPick={stage=>{setLifted(null);onStage(lifted.work,stage);}}>{card(lifted.work)}</MoveMenu>}
 </div>;
}
/** 长按：卡片浮起来，下面列出能移到的状态 */
function MoveMenu<T extends Row>({work,may,text,box,onPick,onClose,children}:{work:T;may:Props<T>['may'];text:Props<T>['moveText'];box:DOMRect;onPick:(stage:Stage)=>void;onClose:()=>void;children:ReactNode}) {
 const root=useRef<HTMLDivElement>(null),menu=useRef<HTMLDivElement>(null),pressed=useRef(false);useBackStep(true,onClose);
 useLayoutEffect(()=>{root.current!.showPopover();const list=menu.current!,below=box.bottom+12+list.offsetHeight<innerHeight-14;list.style.top=(below?box.bottom+12:Math.max(14,box.top-12-list.offsetHeight))+'px';list.style.left=Math.max(14,Math.min(box.left,innerWidth-14-list.offsetWidth))+'px';list.style.transformOrigin=below?'18% 0':'18% 100%';list.dataset.up=String(!below);rowsIn(list,lessMotion());list.querySelector('button')?.focus({preventScroll:true});},[box]);
 return createPortal(<div ref={root} popover="manual" className="wmp-move" role="menu" aria-label={'移动：'+work.title} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}} onPointerDown={()=>{pressed.current=true;}} /* 长按松手那一下不算点空白 */ onClick={event=>{if(pressed.current&&!(event.target as Element).closest('.wmp-move__menu'))onClose();}} onContextMenu={event=>event.preventDefault()}>
  <div className="wmp-move__card" inert style={{left:box.left,top:box.top,width:box.width}}>{children}</div>
  <div ref={menu} className="wmp-move__menu">{stages.filter(stage=>stage!==work.stage&&may(work,stage)).map(stage=><button key={stage} type="button" role="menuitem" onClick={()=>onPick(stage)}><StageMark stage={stage} dot/>{text(stage,work)}</button>)}</div></div>,document.body);
}
