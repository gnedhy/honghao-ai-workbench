// 任务详情的外框：电脑上只亮着点的那张卡，框贴在旁边；手机从底部升上来。团队工作和 AI工作共用。
import {useCallback,useLayoutEffect,useRef} from 'react';
import {openModal} from '../components/backStep';
import {MOVE} from '../components/settle';
import {lessMotion} from '../motion';

type Props={id:string;phone:boolean;/** 打开时光标放哪；没有就放在框上 */first?:(panel:HTMLElement)=>HTMLElement|null;onClose:()=>void};
export function useCardDialog(props:Props) {
 const {phone}=props,latest=useRef(props);latest.current=props;
 const dialog=useRef<HTMLDialogElement>(null),panel=useRef<HTMLDivElement>(null),lit=useRef<HTMLDivElement>(null),from=useRef(document.activeElement as HTMLElement|null),gone=useRef(false);
 const place=useCallback(()=>{
  const root=dialog.current,box=panel.current,glow=lit.current;if(!root||!box||!glow||phone)return;
  const id=latest.current.id,near=(card:Element|null|undefined):card is HTMLElement=>Boolean(card?.isConnected&&card.getClientRects().length);
  const card=[...document.querySelectorAll<HTMLElement>('.wm-column-list [data-work-id]')].find(node=>node.dataset.workId===id&&!root.contains(node)&&near(node)),held=root.contains(from.current)?null:from.current,H=innerHeight,W=innerWidth,h=Math.min(box.offsetHeight,H-32);
  document.querySelectorAll<HTMLElement>('[data-lit]').forEach(node=>{if(node!==card){node.style.visibility='';delete node.dataset.lit;}});
  const spot=card??(near(held)&&held.closest('.wm')&&held.offsetWidth<340?held:null);
  if(!spot){glow.replaceChildren();const main=document.querySelector('.wm')?.getBoundingClientRect()??new DOMRect(0,0,W,H);box.style.left=Math.max(12,main.left+(main.width-440)/2)+'px';box.style.top=Math.max(16,(H-h)/2)+'px';return;}
  if(card){
   const list=card.closest('.wm-column-list')!,a=card.getBoundingClientRect(),b=list.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)card.scrollIntoView({block:'nearest'});
   const copy=card.cloneNode(true) as HTMLElement;copy.style.visibility='';copy.removeAttribute('data-work-id');glow.replaceChildren(copy);card.style.visibility='hidden';card.dataset.lit='';
  } else glow.replaceChildren();
  const r=spot.getBoundingClientRect(),w=spot.offsetWidth,x=r.left+(r.width-w)/2,y=r.top+(r.height-spot.offsetHeight)/2;
  Object.assign(glow.style,{left:x+'px',top:y+'px',width:w+'px'});
  box.style.left=(x+w+12+440<=W-12?x+w+12:x-452>=12?x-452:Math.max(12,W-452))+'px';box.style.top=Math.max(16,Math.min(H-h-16,y))+'px';
 },[phone]);
 const start=useRef({phone,place});
 useLayoutEffect(()=>{
  const {phone,place}=start.current,opener=from.current;
  const root=dialog.current!,box=panel.current!;openModal(root);place();
  if(!lessMotion()){
   const dim=root.animate([{'--wd-dim':0},{'--wd-dim':1}] as Keyframe[],{duration:200});
   const style=getComputedStyle(root),spring=style.getPropertyValue('--ds-spring-soft')||'ease-out';
   if(phone){ // 页面和任务一起画的那一下很忙，等画完再升上来，不然一帧就蹦到顶
    const rise=box.animate([{transform:'translateY(100%)'},{transform:'none'}],{duration:505,easing:spring}),play=()=>{dim.play();rise.play();};
    dim.pause();rise.pause();requestAnimationFrame(()=>requestAnimationFrame(play));
   }
   else {const a=lit.current!.firstElementChild?.getBoundingClientRect(),b=box.getBoundingClientRect();box.style.transformOrigin=a?`${a.left+a.width/2-b.left}px ${a.top+a.height/2-b.top}px`:'50% 50%';box.animate({opacity:[0,1]},{duration:150,easing:'cubic-bezier(.22,1,.36,1)'});box.animate([{transform:'scale(.82)'},{transform:'none'}],{duration:410,easing:spring});}
  }
  (latest.current.first?.(box)??box).focus({preventScroll:true});
  const size=new ResizeObserver(()=>place());size.observe(box);addEventListener('resize',place);
  return()=>{size.disconnect();removeEventListener('resize',place);document.querySelectorAll<HTMLElement>('[data-lit]').forEach(node=>{node.style.visibility='';delete node.dataset.lit;});root.close();if(opener?.isConnected)opener.focus({preventScroll:true});};
 },[]);
 const shut=()=>{
  if(gone.current)return;gone.current=true;
  const root=dialog.current!,box=panel.current!,done=()=>latest.current.onClose();if(lessMotion())return done();
  lit.current!.replaceChildren();document.querySelectorAll<HTMLElement>('[data-lit]').forEach(node=>{node.style.visibility='';});
  root.animate([{'--wd-dim':1},{'--wd-dim':0}] as Keyframe[],{duration:170,fill:'forwards'});
  box.animate(phone?{transform:'translateY(100%)'}:{opacity:0,transform:'scale(.9)'},phone?{duration:180,fill:'forwards',easing:'ease-in'}:{...MOVE.hide,fill:'forwards'}).finished.then(done,done);
 };
 return {dialog,panel,lit,place,shut};
}
