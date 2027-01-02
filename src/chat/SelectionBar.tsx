import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {GitBranch,Quote} from '../icons';
import './selectionBar.css';

type Picked={id:string;text:string;top:number;bottom:number;x:number;touch:boolean};
const element=(node:Node|null)=>node instanceof Element?node:node?.parentElement;

/** 选中一条回复里的文字，返回这条回复和选中的话；跨了两条或选在别处都不算。 */
function pick(touch:boolean):Picked|null{
  const selection=getSelection();
  if(!selection?.rangeCount||selection.isCollapsed)return null;
  const text=selection.toString().replace(/\n{3,}/g,'\n\n').trim();
  const scope=element(selection.anchorNode)?.closest('.message-body__text'),entry=scope?.closest('.conversation-entry--assistant[id^="message-"]');
  if(!text||!scope||!entry)return null;
  const range=selection.getRangeAt(0);
  // 连点三下选整段时，终点会落在下一块的开头，这里只看有没有选进别的回复
  if([...document.querySelectorAll('.message-body__text')].some(other=>other!==scope&&selection.containsNode(other,true)&&range.toString().trim()!==''&&!scope.contains(range.endContainer)))return null;
  const rows=[...range.getClientRects()].filter(row=>row.width>1&&row.height>1);
  const view=scope.closest('.work-thread__messages')?.getBoundingClientRect();
  const first=rows[0],last=rows.at(-1);
  if(!first||!last||view&&(last.bottom<view.top||first.top>view.bottom))return null;
  const whole=range.getBoundingClientRect();
  return {id:entry.id.slice(8),text,top:Math.max(first.top,view?.top??0),bottom:Math.min(last.bottom,view?.bottom??innerHeight),x:whole.left+whole.width/2,touch};
}

/** 选中回复里的文字后出现的两个按钮。电脑上在选区上方；手机上系统自己的复制菜单在上方，这里放在下方。 */
export function SelectionBar({canAsk,onAsk,onQuote}:{canAsk:(id:string)=>boolean;onAsk:(id:string,text:string)=>void;onQuote:(text:string)=>void}){
  const [picked,setPicked]=useState<Picked|null>(null);
  const bar=useRef<HTMLDivElement>(null),pressing=useRef(false);
  useEffect(()=>{
    let touch=matchMedia('(pointer: coarse)').matches,held=false,timer=0;
    const read=()=>{if(!held&&!pressing.current)setPicked(pick(touch));};
    const later=()=>{clearTimeout(timer);timer=window.setTimeout(read,touch?250:60);};
    const inside=(event:Event)=>event.target instanceof Node&&bar.current?.contains(event.target);
    const down=(event:PointerEvent)=>{if(inside(event))return;pressing.current=false;touch=event.pointerType!=='mouse';held=!touch;};
    const up=()=>{held=false;later();};
    const change=()=>{if(getSelection()?.isCollapsed&&!pressing.current)setPicked(null);later();};
    const scroll=(event:Event)=>{if(inside(event))return;setPicked(null);later();};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){clearTimeout(timer);setPicked(null);}};
    document.addEventListener('pointerdown',down,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
    document.addEventListener('selectionchange',change);document.addEventListener('scroll',scroll,true);window.addEventListener('resize',scroll);
    document.addEventListener('keydown',key,true);
    return()=>{
      clearTimeout(timer);
      document.removeEventListener('pointerdown',down,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true);
      document.removeEventListener('selectionchange',change);document.removeEventListener('scroll',scroll,true);window.removeEventListener('resize',scroll);
      document.removeEventListener('keydown',key,true);
    };
  },[]);
  useLayoutEffect(()=>{
    const node=bar.current;
    if(!node||!picked)return;
    if(!node.matches(':popover-open'))node.showPopover();
    const width=node.offsetWidth,height=node.offsetHeight;
    const above=picked.top-50,below=picked.bottom+(picked.touch?14:8);// 手机上让开选区末尾的拖动手柄
    const top=picked.touch?below+height+8<=innerHeight?below:above:above>=8?above:below;
    node.style.left=`${Math.max(10,Math.min(picked.x-width/2,innerWidth-width-10))}px`;
    node.style.top=`${Math.max(8,Math.min(top,innerHeight-height-8))}px`;
  },[picked]);
  if(!picked)return null;
  const act=(run:()=>void)=>{pressing.current=false;setPicked(null);getSelection()?.removeAllRanges();run();};
  // 按下时不让选区消失；苹果手机会先取消选区再触发点击，所以按住期间保留这一条
  return <div ref={bar} popover="manual" className="selection-bar" role="toolbar" aria-label="对选中的文字" onPointerDown={()=>{pressing.current=true;}} onMouseDown={event=>event.preventDefault()}>
    <button type="button" onClick={()=>act(()=>onQuote(picked.text))}><Quote size={18} aria-hidden="true"/>引用</button>
    {canAsk(picked.id)&&<button type="button" onClick={()=>act(()=>onAsk(picked.id,picked.text))}><GitBranch size={18} aria-hidden="true"/>另开一段问</button>}
  </div>;
}
