import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {ConversationMessage} from '../types';
import {messageText} from './messagePresentation';
import {replyPreview} from './replyPreview';
import './conversationMap.css';

const REST=.27,CURRENT=.62,REACH=4.5,EDGE=12,LENGTH=26,INDENT=4;
type Motion={pointer:number|null;active:number;current:number;ticks:number[];shades:number[][];top:number;height:number;frame:number;last:number};

/** 对话左侧的消息定位条：刻度随鼠标位置连续伸缩，旁边的卡片跟着滑动，显示这一问和回复开头。 */
export function ConversationMap({inputs,replyOf,current,onJump}:{
  inputs:ConversationMessage[];replyOf:(row:ConversationMessage)=>string|undefined;current:string|null;onJump:(id:string)=>void;
}){
  const [active,setActive]=useState<string|null>(null);
  // 离开后保留最后一条内容，卡片带着它淡出
  const [shown,setShown]=useState<string|null>(null);
  const rail=useRef<HTMLElement>(null),canvas=useRef<HTMLCanvasElement>(null),card=useRef<HTMLDivElement>(null),body=useRef<HTMLDivElement>(null);
  const motion=useRef<Motion>({pointer:null,active:-1,current:-1,ticks:[],shades:[],top:0,height:0,frame:0,last:0});
  const row=inputs.find(item=>item.id===shown);
  const reply=row&&replyPreview(replyOf(row)??'');

  // 每帧向目标靠近一段，鼠标中途改变方向也不会顿一下；到位后停止，不空转
  const step=useCallback((now:number)=>{
    const m=motion.current,nav=rail.current,sheet=canvas.current,pen=sheet?.getContext('2d'),box=card.current,inner=body.current;m.frame=0;
    if(!nav||!sheet||!pen||!box||!inner)return;
    const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dt=m.last?Math.min(now-m.last,50):16;m.last=now;
    const ease=(from:number,to:number,time:number)=>still||Math.abs(to-from)<.004?to:from+(to-from)*(1-Math.exp(-dt/time));
    const buttons=nav.children as HTMLCollectionOf<HTMLElement>,first=buttons[0],size=first?.offsetHeight??0;
    if(!size)return;
    const centre=(at:number)=>first.offsetTop+(at+.5)*size-nav.scrollTop;
    const focus=m.active<0?null:m.pointer??centre(m.active);
    let moving=false;
    // 刻度画在一张画布上，每帧整张重画：逐个元素改长短时，浏览器会漏擦边缘，留下竖线
    const ratio=devicePixelRatio||1,width=Math.round(nav.clientWidth*ratio),tall=Math.round(nav.clientHeight*ratio);
    if(sheet.width!==width||sheet.height!==tall){sheet.width=width;sheet.height=tall;sheet.style.width=`${width/ratio}px`;sheet.style.height=`${tall/ratio}px`;}
    sheet.style.top=`${nav.offsetTop}px`;
    const theme=getComputedStyle(nav),tone=(name:string)=>theme.getPropertyValue(name).trim().split(/\s+/).map(Number);
    const plain=tone('--c-surface-container-highest'),strong=tone('--c-inverse-surface'),muted=tone('--c-on-surface-variant');
    const left=Math.round(INDENT*ratio),thick=Math.max(1,Math.round(2*ratio));
    pen.clearRect(0,0,width,tall);pen.lineWidth=thick;pen.lineCap='round';
    for(let at=0;at<buttons.length;at++){
      const near=focus===null?0:Math.max(0,1-Math.abs(centre(at)-focus)/(size*REACH));
      const goal=focus===null?(at===m.current?CURRENT:REST):REST+(1-REST)*(1-Math.cos(Math.PI*near))/2;
      const next=ease(m.ticks[at]??goal,goal,focus===null?90:45);
      const shade=at===m.active||m.active<0&&at===m.current?strong:at===m.current?muted:plain;
      const paint=shade.map((value,channel)=>{const from=m.shades[at]?.[channel]??value;return Math.abs(value-from)<1?value:ease(from,value,at===m.active?20:60);});
      m.ticks[at]=next;m.shades[at]=paint;
      if(next!==goal||paint.some((value,channel)=>value!==shade[channel]))moving=true;
      pen.strokeStyle=`rgb(${paint.map(Math.round).join()})`;
      const y=Math.round(centre(at)*ratio-thick/2)+thick/2;
      pen.beginPath();pen.moveTo(left+thick/2,y);pen.lineTo(left+LENGTH*next*ratio-thick/2,y);pen.stroke();
    }
    if(m.active>=0){
      const height=inner.offsetHeight+box.offsetHeight-box.clientHeight,room=(box.offsetParent as HTMLElement|null)?.clientHeight??0;
      // 卡片以刻度为中心，靠近上下边缘时收回到画面内
      const top=Math.max(EDGE,Math.min(nav.offsetTop+centre(m.active)-height/2,room-height-EDGE));
      // 从隐藏到出现时直接就位，已经在画面上时才滑过去
      const fresh=Number(getComputedStyle(box).opacity)<.05;
      m.top=fresh?top:ease(m.top,top,60);m.height=fresh?height:ease(m.height,height,60);
      box.style.transform=`translateY(${m.top.toFixed(2)}px)`;box.style.height=`${m.height.toFixed(2)}px`;
      if(m.top!==top||m.height!==height)moving=true;
    }
    if(moving)m.frame=requestAnimationFrame(step);else m.last=0;
  },[]);
  const kick=useCallback(()=>{const m=motion.current;if(!m.frame)m.frame=requestAnimationFrame(step);},[step]);

  useLayoutEffect(()=>{
    const m=motion.current;m.active=inputs.findIndex(item=>item.id===active);m.current=inputs.findIndex(item=>item.id===current);
    // 首次显示和刚指到时，在画出来之前先算好位置
    if(!m.frame)step(performance.now());
  },[inputs,active,current,shown,step]);
  useEffect(()=>{
    const m=motion.current;addEventListener('resize',kick);
    // 输入框变高、侧栏收起和切换深浅色时也要重画
    const size=new ResizeObserver(kick),theme=new MutationObserver(kick);
    if(rail.current?.parentElement)size.observe(rail.current.parentElement);if(rail.current)size.observe(rail.current);
    theme.observe(document.documentElement,{attributes:true});
    return()=>{size.disconnect();theme.disconnect();removeEventListener('resize',kick);cancelAnimationFrame(m.frame);m.frame=0;};
  },[kick]);
  // 消息很多、定位条自己能滚动时，让当前位置保持可见
  useEffect(()=>{
    const node=rail.current,mark=node?.querySelector<HTMLElement>('[aria-current]');
    if(node&&mark&&(mark.offsetTop<node.scrollTop||mark.offsetTop+mark.offsetHeight>node.scrollTop+node.clientHeight))node.scrollTop=mark.offsetTop-node.clientHeight/2;
  },[current]);
  const point=(y:number)=>{const node=rail.current;if(node){motion.current.pointer=y-node.getBoundingClientRect().top;kick();}};
  const show=(id:string)=>{setActive(id);setShown(id);};
  const hide=()=>{motion.current.pointer=null;setActive(null);};
  return <>
    <nav ref={rail} className="conversation-map" aria-label="会话消息定位" onMouseMove={event=>point(event.clientY)} onMouseLeave={hide} onScroll={kick}>
      {inputs.map(item=><button type="button" key={item.id} aria-label={`定位到：${messageText(item)}`} aria-describedby={item.id===active?'conversation-map-preview':undefined}
        aria-current={current===item.id?'location':undefined}
        onMouseEnter={event=>{point(event.clientY);show(item.id);}} onFocus={event=>{if(event.currentTarget.matches(':focus-visible')){motion.current.pointer=null;show(item.id);}}} onBlur={hide} onClick={()=>onJump(item.id)}/>)}
    </nav>
    <canvas ref={canvas} className="conversation-map__ticks" aria-hidden="true"/>
    <div ref={card} id="conversation-map-preview" className="conversation-map__card" role="tooltip" data-open={active?true:undefined}>
      <div ref={body} className="conversation-map__body">{row&&<div key={row.id} className="conversation-map__content">
        <p className="conversation-map__question">{messageText(row)}</p>
        {reply?.map((line,at)=><p key={at} className="conversation-map__reply" data-bullet={line.bullet||undefined} style={{WebkitLineClamp:line.lines}}>{line.parts.map((part,n)=>part.strong?<strong key={n}>{part.text}</strong>:part.text)}</p>)}
      </div>}</div>
    </div>
  </>;
}
