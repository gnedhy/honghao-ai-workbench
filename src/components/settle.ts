// 页面里点完以后内容怎么动：白底滑过去、展开收起让位、卡片一张接一张、换了的内容淡入、挪了位置的滑过去。
// 整站只装一次（App 里加载），数值照动效规范，只从 MOVE 里取。
import {lessMotion} from '../motion';

const OUT='cubic-bezier(.22,1,.36,1)';
/** 弹性：几秒到位、弹多少 */
const spring=(time:number,bounce:number)=>{
  const z=1-bounce,w=2*Math.PI/time,end=Math.min(1.4,6.2/(z*w)),d=w*Math.sqrt(1-z*z),n=44;
  const at=(t:number)=>1-Math.exp(-z*w*t)*(Math.cos(d*t)+z*w/d*Math.sin(d*t));
  return {duration:end*1000,easing:`linear(${Array.from({length:n+1},(_,index)=>index===n?1:at(end*index/n).toFixed(4)).join()})`};
};
export const MOVE={
  /** 松手回弹、打勾 */back:spring(.34,.4),
  /** 东西换位置、变宽 */move:spring(.42,.14),
  /** 数字滚动、进度条 */count:spring(.5,.08),
  /** 内容出现 */show:{duration:220,easing:OUT},
  /** 离开，比出现快 */hide:{duration:150,easing:'cubic-bezier(.4,0,1,1)'},
};
/** 小窗口和卡片自己出来、换位置、收走用的三种，比页面里的东西慢一点 */
export const SPRING={tap:spring(.32,.22),move:spring(.44,.14),close:spring(.36,.02)};
const all=(selector:string,root:ParentNode=document)=>[...root.querySelectorAll<HTMLElement>(selector)];
const wide=()=>innerWidth>=768;
const quiet=(run:Animation)=>run.finished.catch(()=>null);
/** 赶在画到屏幕之前接上，用 setTimeout 会晚一帧，新内容先闪出来 */
const later=(run:()=>void)=>requestAnimationFrame(run);

/** 数字只滚变了的那一位 */
export function roll(node:HTMLElement,from:string,to:string){
  if(lessMotion()||!/^\d+$/.test(from+to))return;
  const range=document.createRange();range.selectNodeContents(node);const box=range.getBoundingClientRect(),middle=box.top+box.height/2;if(!box.height)return;
  const width=Math.max(from.length,to.length),old=from.padStart(width,' '),next=to.padStart(width,' '),up=Number(to)>Number(from);
  const line=document.createElement('span');line.className='roll';line.setAttribute('role','img');line.setAttribute('aria-label',to);
  const cell=(text:string)=>{const item=document.createElement('span');item.textContent=text;return item;};
  [...next].forEach((text,index)=>{const slot=document.createElement('span');if(old[index]===text)slot.textContent=text;else{slot.dataset.roll='';slot.append(cell(up?old[index]:text),cell(up?text:old[index]));}line.append(slot);});
  node.replaceChildren(line);line.style.top=`${middle-line.getBoundingClientRect().top-line.getBoundingClientRect().height/2}px`;
  void Promise.all(all('[data-roll]',line).map(slot=>quiet(slot.animate((up?['0','-1.4em']:['-1.4em','0']).map(y=>({transform:`translateY(${y})`})),{...MOVE.count,delay:120,fill:'both'})))).then(()=>{if(line.isConnected)node.textContent=to;});
}

/** 选中的白底滑过去 */
function glide(group:HTMLElement,old:DOMRect,vertical:boolean){
  const on=group.querySelector<HTMLElement>('[aria-pressed=true], [aria-current]:not([aria-current=false])');if(!on)return;
  const look=getComputedStyle(on),now=on.getBoundingClientRect(),base=group.getBoundingClientRect(),off=vertical?group.scrollTop:group.scrollLeft;
  const at=(box:DOMRect)=>(vertical?box.top-base.top:box.left-base.left)+off,size=(box:DOMRect)=>vertical?box.height:box.width,[start,span]=vertical?['top','height']:['left','width'];
  const x0=at(old),x=at(now),a0=size(old),a1=size(now),low=Math.min(x,x0),high=Math.max(x+a1,x0+a0);if(Math.abs(x-x0)<1)return;
  const pill=document.createElement('i');pill.setAttribute('aria-hidden','true');
  Object.assign(pill.style,{position:'absolute',zIndex:'0',top:`${now.top-base.top}px`,left:`${now.left-base.left}px`,width:`${now.width}px`,height:`${now.height}px`,[start]:`${x}px`,borderRadius:look.borderRadius,background:look.backgroundColor,boxShadow:look.boxShadow,pointerEvents:'none'});
  group.dataset.gliding='';group.append(pill);
  void quiet(pill.animate([{[start]:`${x0}px`,[span]:`${a0}px`,easing:'cubic-bezier(.3,0,.3,1)'},{[start]:`${low+4}px`,[span]:`${high-low-8}px`,offset:.4,easing:OUT},{[start]:`${x}px`,[span]:`${a1}px`}],{duration:380})).then(()=>{pill.remove();delete group.dataset.gliding;});
}

/** 整页换了一批内容：换人、换月、换周，轻轻亮一下，不挪动 */
export const refresh=(page:Element|null|undefined)=>{if(!lessMotion())page?.animate([{opacity:.25},{opacity:1}],{duration:200,easing:'ease-out'});};

/** 同一个小窗口里换一批内容：旧的先淡掉，新的接着淡入，都不挪动 */
function swap(list:HTMLElement){
  const old=list.cloneNode(true) as HTMLElement,top=list.scrollTop,box=list.parentElement!;all('[data-swap-old]',box).forEach(node=>node.remove());
  old.inert=true;old.dataset.swapOld='';old.setAttribute('aria-hidden','true');
  Object.assign(old.style,{position:'absolute',left:`${list.offsetLeft}px`,top:`${list.offsetTop}px`,width:`${list.offsetWidth}px`,height:`${list.offsetHeight}px`,overflow:'hidden',pointerEvents:'none'});
  later(()=>{list.animate([{opacity:0},{opacity:1}],{...MOVE.show,delay:70,fill:'backwards'});box.append(old);old.scrollTop=top;void quiet(old.animate([{opacity:1},{opacity:0}],{duration:100,fill:'forwards'})).then(()=>old.remove());});
}

/** 展开收起：高度变过去，里面的淡入淡出 */
function fold(row:HTMLElement,height:number,parts:HTMLElement[]){
  const now=row.getBoundingClientRect().height;if(Math.abs(height-now)<1)return;
  const grow=now>height,first=row.firstElementChild,ghosts=grow?[]:parts.map(part=>part.cloneNode(true) as HTMLElement),hidden=grow?[]:[...row.children].filter(node=>node!==first) as HTMLElement[];
  if(grow)[...row.children].forEach(node=>{if(node!==first)node.animate([{opacity:0},{opacity:1}],{...MOVE.show,delay:40,fill:'backwards'});});
  else{hidden.forEach(node=>{node.style.display='none';});ghosts.forEach(ghost=>{ghost.inert=true;ghost.setAttribute('aria-hidden','true');row.append(ghost);ghost.animate([{opacity:1},{opacity:0}],{...MOVE.hide,fill:'forwards'});});}
  row.style.overflow='hidden';row.style.boxSizing='border-box';
  const run=row.animate([{height:`${height}px`},{height:`${now}px`}],{duration:grow?300:220,easing:OUT,fill:'forwards'});
  void quiet(run).then(()=>{ghosts.forEach(ghost=>ghost.remove());hidden.forEach(node=>{node.style.display='';});row.style.overflow='';row.style.boxSizing='';run.cancel();});
}

/** 右边一栏推开、收回，左边跟着让位 */
function push(main:HTMLElement,was:number,pane:HTMLElement|null,ghost:HTMLElement|null){
  const box=main.parentElement,item=pane??ghost;if(!box||!item)return;
  const to=main.getBoundingClientRect().width;if(!pane){item.inert=true;item.removeAttribute('id');box.append(item);}
  const width=item.getBoundingClientRect().width,gap=parseFloat(getComputedStyle(box).columnGap)||0,look=getComputedStyle(item);
  const shut={width:'0px',marginLeft:`${-gap}px`,paddingLeft:'0px',paddingRight:'0px',opacity:0},full={width:`${width}px`,marginLeft:'0px',paddingLeft:look.paddingLeft,paddingRight:look.paddingRight,opacity:1};
  const kids=[...item.children] as HTMLElement[];kids.forEach(kid=>{kid.style.width=`${kid.getBoundingClientRect().width}px`;});Object.assign(item.style,{overflow:'hidden',boxSizing:'border-box',minWidth:'0',flex:'none'});
  const time={duration:pane?300:220,easing:OUT,fill:'forwards'} as const,grow=Math.abs(was-to)>1?main.animate([{width:`${was}px`},{width:`${to}px`}],time):null;
  const run=item.animate(pane?[shut,full]:[full,shut],time);
  void quiet(run).then(()=>{if(!pane)item.remove();else{item.style.cssText='';kids.forEach(kid=>{kid.style.width='';});run.cancel();}grow?.cancel();});
}

/** 卡片一张接一张出现 */
function deal(){
  const rise=(card:HTMLElement,delay:number)=>card.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{...MOVE.show,delay,fill:'backwards'});
  if(wide())all('.wm-board > section').forEach((column,at)=>all('.wm-card',column).slice(0,16).forEach((card,index)=>rise(card,at*35+Math.min(index,7)*45)));
  else all('.wmp-list .wm-card').slice(0,16).forEach((card,index)=>rise(card,Math.min(index,7)*45));
}

/** 记下灰块现在的样子和位置 */
export function outline(waiting:Element|null|undefined){
  const home=waiting?.closest('.wm')?.getBoundingClientRect(),box=waiting?.getBoundingClientRect();if(!waiting||!home||!box)return null;
  const copy=waiting.cloneNode(true) as HTMLElement;Object.assign(copy.style,{left:`${box.left-home.left}px`,top:`${box.top-home.top}px`,width:`${box.width}px`,height:`${box.height}px`,margin:'0'});return copy;
}
/** 读到了：灰块一张张淡出，真卡片在原处淡入。waiting 是读之前画的灰块 */
export function arrive(waiting:Element|null){
  const wm=document.querySelector<HTMLElement>('.wm');if(!wm||lessMotion())return;
  const board=wm.querySelector('.wm-board'),lines=board?all(':scope > section',board).map(column=>all('.wm-card',column)):[all('.wmp-list .wm-card')];
  lines.forEach((cards,at)=>cards.slice(0,16).forEach((card,index)=>card.animate([{opacity:0},{opacity:1}],{duration:320,easing:OUT,delay:at*90+Math.min(index,7)*70,fill:'backwards'})));
  if(!waiting)return;const ghost=waiting as HTMLElement;ghost.inert=true;ghost.setAttribute('aria-hidden','true');ghost.removeAttribute('role');
  Object.assign(ghost.style,{position:'absolute',zIndex:'3',pointerEvents:'none',animation:'none'});wm.style.position='relative';wm.append(ghost);
  all(':scope > div',ghost).forEach(column=>{column.style.background='none';});
  void Promise.all(all(':scope > div',ghost).flatMap((column,at)=>all('i',column).map((item,index)=>quiet(item.animate([{opacity:1},{opacity:0}],{duration:320,easing:OUT,delay:at*90+index*70,fill:'both'}))))).then(()=>{ghost.remove();wm.style.position='';});
}

/* 兜底：点完内容变了、又没有别的动效时，新内容淡入，挪了位置的滑过去。
   先看每段文字是新的还是挪了，再合并到最大的一块一起动 */
const ROOTS='.library-page, .screen-header, .workspace-layout, dialog.wd[open], .pop-panel';
const ids=new WeakMap<Element,number>();let count=0;
const idOf=(root:Element)=>{let id=ids.get(root);if(!id)ids.set(root,id=++count);return id;};
type Leaf={key:string;x:number;y:number;node:Element;root:Element};
function leaves():Leaf[]{
  const found:Leaf[]=[];
  all(ROOTS).forEach(root=>{
    const id=idOf(root);
    if(root.parentElement?.closest(ROOTS)&&!root.matches('dialog, .pop-panel'))return;
    root.querySelectorAll('*').forEach(node=>{
      if(node.closest('svg, .roll, [inert], canvas, [data-flying]'))return;
      const image=node instanceof HTMLImageElement;if(!image&&![...node.childNodes].some(child=>child.nodeType===3&&(child as Text).data.trim()))return;
      const box=node.getBoundingClientRect();if(box.width<1||box.height<1||box.bottom<-200||box.top>innerHeight+200)return;
      found.push({key:id+(image?node.src.slice(-30):node.textContent!.trim()),x:box.x,y:box.y,node,root});
    });
  });
  return found;
}
const tally=(list:Leaf[])=>{const map=new Map<string,number>();for(const leaf of list)map.set(leaf.key,(map.get(leaf.key)??0)+1);return map;};
function settle(before:Leaf[],roots:Set<Element>){
  const after=leaves(),was=tally(before),now=tally(after),old=new Map(before.map(leaf=>[leaf.key,leaf])),state=new Map<Element,string>(),busy=new Map<Element,boolean>();
  const moving=(node:Element|null):boolean=>{
    if(!node||node===document.body)return false;const known=busy.get(node);if(known!==undefined)return known;
    const on=node.getAnimations().some(run=>run.playState==='running'&&(run.effect as KeyframeEffect).getKeyframes().some(frame=>frame.opacity!=null||frame.transform||frame.height||frame.width||frame.translate))||moving(node.parentElement);
    busy.set(node,on);return on;
  };
  let any=false;
  for(const leaf of after){
    if(!roots.has(leaf.root))continue;let kind:string;
    if(moving(leaf.node))kind='x';else if(!was.has(leaf.key)){kind='new';any=true;}else if(was.get(leaf.key)!>1||now.get(leaf.key)!>1)kind='?';
    else{const from=old.get(leaf.key)!,dx=Math.round(from.x-leaf.x),dy=Math.round(from.y-leaf.y);kind=!dx&&!dy?'=':`${dx},${dy}`;if(kind!=='=')any=true;}
    for(let node:Element|null=leaf.node;node&&node!==leaf.root;node=node.parentElement){const seen=state.get(node);if(kind==='?'){if(seen===undefined)state.set(node,'?');}else state.set(node,seen===undefined||seen==='?'||seen===kind?kind:'mix');}
  }
  if(!any)return;
  for(const [node,kind] of state){
    if(['mix','?','=','x'].includes(kind)||state.get(node.parentElement!)===kind)continue;
    if(kind==='new'){node.animate([{opacity:0},{opacity:1}],MOVE.show);continue;}
    const [dx,dy]=kind.split(',').map(Number),far=Math.abs(dy)>innerHeight*.6||Math.abs(dx)>innerWidth*.6;
    node.animate(far?[{opacity:0},{opacity:1}]:getComputedStyle(node).display==='inline'?[{opacity:.3},{opacity:1}]:[{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],MOVE.show);
  }
}

/* 装在 window 的捕获阶段：赶在页面重画之前量旧位置 */
window.addEventListener('click',event=>{
  const target=event.target;if(lessMotion()||!(target instanceof Element))return;
  const button=target.closest('button');
  const group=button?.closest<HTMLElement>('[data-glide]'),chosen=group?.querySelector('[aria-pressed=true], [aria-current]:not([aria-current=false])');
  if(group&&chosen&&chosen!==button){
    const old=chosen.getBoundingClientRect(),kids=[...group.querySelectorAll('button')],way=kids.indexOf(button!)>kids.indexOf(chosen as HTMLButtonElement)?1:-1,view=group.dataset.glide==='view';
    later(()=>{const next=group.isConnected?group:document.querySelector<HTMLElement>(`[data-glide="${group.dataset.glide}"][aria-label="${group.getAttribute('aria-label')}"]`);if(next)glide(next,old,group.dataset.glide==='y');
      if(view)document.querySelector('.wm')?.animate([{opacity:0,transform:`translateX(${way*10}px)`},{opacity:1,transform:'none'}],MOVE.show);});
  }
  if(button?.closest('.wt-people__side')&&button!==chosen){const list=document.querySelector<HTMLElement>('.wt-people__list');if(list)swap(list);}
  if(button?.closest('.page-tabs')&&!button.hasAttribute('aria-current'))later(deal);
  if(target.closest('[data-fold] [aria-expanded]')){
    const rows=new Map(all('[data-fold]').map(row=>[row.dataset.fold,{height:row.getBoundingClientRect().height,parts:([...row.children] as HTMLElement[]).slice(1)}]));
    later(()=>all('[data-fold]').forEach(row=>{const old=rows.get(row.dataset.fold);if(old)fold(row,old.height,old.parts);}));
  }
  const turn=target.closest<HTMLElement>('[data-turn]');
  if(turn){const way=Number(turn.dataset.turn);later(()=>all('.pjs-track').forEach(track=>track.animate([{opacity:0,transform:`translateX(${way*24}px)`},{opacity:1,transform:'none'}],MOVE.show)));}
  if(target.closest('.wt-undated, .wmc-side h5 button')){
    const main=document.querySelector<HTMLElement>('.wmc-main'),pane=document.querySelector<HTMLElement>('.wmc-side'),ghost=pane?.cloneNode(true) as HTMLElement|undefined,width=main?.getBoundingClientRect().width??0;
    later(()=>{const now=document.querySelector<HTMLElement>('.wmc-side'),box=document.querySelector<HTMLElement>('.wmc-main');if(box&&Boolean(now)!==Boolean(pane))push(box,width,now,ghost??null);});
  }
  const roots=new Set<Element>(all(ROOTS));if(!roots.size||!target.closest(ROOTS)||target.closest('[data-still]'))return;
  const before=leaves();/* 上面几种先接好，再看还有什么没动 */later(()=>settle(before,roots));
},true);
