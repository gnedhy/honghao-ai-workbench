import {Component,type ReactNode,type RefObject} from 'react';
import {lessMotion} from '../motion';
import {MOVE,SPRING} from './settle';

type Spot={id:string;stage:string};
type Props={rows:Spot[];box:RefObject<HTMLElement|null>;/** 正拖着：落点动画由拖动自己做 */dragging?:boolean;/** 换了人看时整页一起变，卡片不各自挪 */scene?:string;children:ReactNode};
const cards=(box:HTMLElement|null)=>[...box?.querySelectorAll<HTMLElement>('[data-work-id]')??[]].filter(card=>card.offsetWidth);
const LIFTED='0 18px 36px -10px rgb(0 0 0 / .24)';

/** 看板上的卡片换了位置：换列的浮起来飞过去，不被列边切掉；其余的跟着让位；新来的淡入。筛选时留下的上下让位。 */
export class BoardMoves extends Component<Props> {
  /* 改动之前量旧位置，只有类组件拿得到这一刻 */
  getSnapshotBeforeUpdate(prev:Props) {
    const {rows,box,dragging,scene}=this.props;if(prev.rows===rows||prev.scene!==scene||dragging||prev.dragging||lessMotion())return null;
    const old=new Map(prev.rows.map((row,index)=>[row.id,{stage:row.stage,index}])),now=new Set(rows.map(row=>row.id));
    const crossed=new Set(rows.filter(row=>old.has(row.id)&&old.get(row.id)!.stage!==row.stage).map(row=>row.id)),added=rows.filter(row=>!old.has(row.id)).length,gone=prev.rows.filter(row=>!now.has(row.id)).length;
    const kept=rows.filter(row=>old.has(row.id)),shuffled=kept.some((row,index)=>index>0&&old.get(kept[index-1].id)!.index>old.get(row.id)!.index);
    if(!crossed.size&&!added&&!gone&&!shuffled)return null;
    return {crossed,many:!crossed.size&&added+gone>1,at:new Map(cards(box.current).map(card=>[card.dataset.workId!,card.getBoundingClientRect()]))};
  }
  componentDidUpdate(_:Props,__:unknown,was:{crossed:Set<string>;many:boolean;at:Map<string,DOMRect>}|null) {
    if(!was)return;
    for(const card of cards(this.props.box.current)){
      const id=card.dataset.workId!,from=was.at.get(id),to=card.getBoundingClientRect();
      if(!from&&was.many){card.animate([{opacity:0},{opacity:1}],MOVE.show);continue;}
      if(!from){card.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:MOVE.show.duration,easing:'ease-out'});continue;}
      const dx=from.x-to.x,dy=from.y-to.y;if(Math.abs(dx)<=.5&&Math.abs(dy)<=.5)continue;
      if(was.crossed.has(id))fly(card,from,to);
      else card.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],was.many?MOVE.move:SPRING.move);
    }
  }
  render() {return this.props.children;}
}

function fly(card:HTMLElement,from:DOMRect,to:DOMRect) {
  const copy=card.cloneNode(true) as HTMLElement,rest=getComputedStyle(card).boxShadow;
  copy.removeAttribute('data-work-id');copy.inert=true;copy.classList.add('drag-card');
  Object.assign(copy.style,{width:`${to.width}px`,height:`${to.height}px`,left:`${to.x}px`,top:`${to.y}px`});
  document.body.append(copy);card.style.visibility='hidden';card.dataset.flying='';
  copy.animate([{boxShadow:LIFTED},{boxShadow:rest}],{...MOVE.move,fill:'both'});
  copy.animate([{transform:`translate(${from.x-to.x}px,${from.y-to.y}px)`},{transform:'none'}],{...MOVE.move,fill:'both'}).finished.catch(()=>null).then(()=>{copy.remove();card.style.visibility='';delete card.dataset.flying;});
}
