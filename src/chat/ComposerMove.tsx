import {Component} from 'react';
import {lessMotion} from '../motion';

type Place='home'|'talk'|'page'|'side'|'phone';
type Shot={box:DOMRect;look:CSSStyleDeclaration;tools:{node:Element;right:number;bottom:number}[];bell:{box:DOMRect;node:Element}|null}|null;
const SHOW='cubic-bezier(.22,1,.36,1)';
const BARS='.composer, .page-find';
// 回答的卡片开着时，页面自己的输入框藏在下面，不算
const seen=(selector:string)=>[...document.querySelectorAll<HTMLElement>(selector)].find(node=>node.checkVisibility({visibilityProperty:true})&&node.getBoundingClientRect().width>0);
const spring=()=>getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-soft').trim()||'ease-out';
const TOOLS='.conversation-model-controls, .composer__send';
const shown=(bar:Element)=>[...bar.querySelectorAll<HTMLElement>(TOOLS)].filter(node=>node.checkVisibility({visibilityProperty:true,opacityProperty:true}));
const ghost=(node:Element,box:DOMRect,host:Element=document.body)=>{
  const copy=node.cloneNode(true) as HTMLElement;copy.inert=true;copy.setAttribute('aria-hidden','true');
  Object.assign(copy.style,{position:'fixed',zIndex:'2',inset:'auto',top:`${box.top}px`,left:`${box.left}px`,width:`${box.width}px`,height:`${box.height}px`,margin:'0',translate:'none',pointerEvents:'none'});
  host.append(copy);return copy;
};
const gone=(node:Element,frames:Keyframe[],duration:number,easing='ease-out')=>{const run=node.animate(frames,{duration,easing,fill:'forwards'});run.finished.then(()=>node.remove(),()=>node.remove());};

/**
 * 电脑上看起来始终是同一个输入框：主页在中间，别的页面在底部，换位置时滑过去，大小跟着变。
 * 铃铛在主页是长条，去别的页面收成输入框旁边的圆；进出聊天时不飞，旧的收起、新的冒出来。
 */
let slid=0;
export class ComposerMove extends Component<{place:Place;/** 页面在导航里的先后，决定新一页从哪边进来 */rank?:number}>{
  /** 新一页的输入框还没出来时先记着，出来了再滑过去 */
  late:{old:NonNullable<Shot>;from:Place;at:number}|null=null;
  getSnapshotBeforeUpdate(was:Readonly<{place:Place;rank?:number}>):Shot{
    if(was.place===this.props.place||lessMotion())return null;
    const bar=seen(BARS);if(!bar)return null;
    const box=bar.getBoundingClientRect(),bell=seen('.bell');
    return{box,look:{...getComputedStyle(bar)},bell:bell?{box:bell.getBoundingClientRect(),node:bell}:null,
      tools:shown(bar).map(node=>{const at=node.getBoundingClientRect();return{node,right:box.right-at.right,bottom:box.bottom-at.bottom};})};
  }
  componentDidUpdate(was:Readonly<{place:Place;rank?:number}>,_:unknown,old:Shot){
    const {place,rank}=this.props;
    if(rank!==undefined&&was.rank!==undefined&&was.rank!==rank)document.documentElement.style.setProperty('--page-from',rank<was.rank?'-10px':'10px');
    if(lessMotion())return;
    if(was.place===place){
      return;
    }
    this.late=null;
    if(place==='home'||place==='phone'&&seen('.home-greeting'))this.welcome(place==='phone'?120:300);
    // 从别的页面进聊天：只有内容滑进来，输入框自己走
    if(was.place==='page'&&place==='talk')document.querySelector('.work-thread__messages')?.animate([{opacity:0,transform:'translateX(-10px)'},{opacity:1,transform:'none'}],{duration:220,easing:SHOW});
    if(!old||place==='phone'||was.place==='phone')return;
    if(seen(BARS))this.slide(was.place,old);else{this.late={old,from:was.place,at:performance.now()};this.wait();}
  }
  wait=()=>{
    const late=this.late;if(!late)return;
    if(performance.now()-late.at>1200)this.late=null;
    else if(seen(BARS)){this.late=null;this.slide(late.from,late.old);}
    else requestAnimationFrame(this.wait);
  };
  slide(from:Place,old:NonNullable<Shot>){
    const {place}=this.props,bar=seen(BARS)!;
    // 发消息时先换了状态、版面下一步才变；也不和另一处重复滑
    const here=bar.getBoundingClientRect();
    if(performance.now()-slid<60||Math.abs(old.box.x-here.x)+Math.abs(old.box.y-here.y)<2)return;
    slid=performance.now();
    const move=spring(),size=bar.getBoundingClientRect(),look=getComputedStyle(bar),grow=old.box.width-size.width;
    if(Math.abs(grow)>1)bar.animate({width:[`${old.box.width}px`,`${size.width}px`],marginLeft:[`${-grow/2}px`,'0px'],marginRight:[`${-grow/2}px`,'0px']},{duration:400,easing:move});
    if(Math.abs(old.box.height-size.height)>1)bar.animate({height:[`${old.box.height}px`,`${size.height}px`],minHeight:['0px','0px']},{duration:300,easing:SHOW});
    bar.animate({borderRadius:[old.look.borderTopLeftRadius,look.borderTopLeftRadius]},{duration:300,easing:'ease'});
    bar.animate({boxShadow:[old.look.boxShadow,look.boxShadow]},{duration:200,easing:'ease'});
    const now=bar.getBoundingClientRect(),dx=old.box.x+old.box.width/2-now.x-now.width/2,dy=old.box.y-now.y;
    if(Math.abs(dx)+Math.abs(dy)>1)bar.animate({transform:[`translate(${dx}px,${dy}px)`,'none']},{duration:505,easing:move});
    const hint=bar.querySelector('.composer__hint, .page-find__hint');
    hint?.getAnimations().forEach(run=>run.cancel());hint?.animate({opacity:[0,1]},{duration:260,easing:'ease-out'});
    if((from==='page')!==(place==='page'))hint?.animate({transform:[`translateX(${place==='page'?-30:30}px)`,'none']},{duration:380,easing:move});
    const tools=shown(bar);
    if(tools.length&&!old.tools.length)tools.forEach(node=>node.animate({opacity:[0,1]},{duration:200,easing:'ease'}));
    else if(old.tools.length&&!tools.length)old.tools.forEach(({node,right,bottom})=>{const copy=node.cloneNode(true) as HTMLElement;copy.inert=true;copy.setAttribute('aria-hidden','true');Object.assign(copy.style,{position:'absolute',right:`${right}px`,bottom:`${bottom}px`,visibility:'visible'});bar.append(copy);gone(copy,[{opacity:1},{opacity:0}],200,'ease');});
    if(old.bell)this.bell(from,old.bell,dy,move);
  }
  /** 回主页：输入框先走，到位后问候和建议再出来 */
  welcome(wait:number){
    const rest={duration:240,easing:'cubic-bezier(.2,.7,.2,1)',fill:'backwards'} as const,step=wait===300?50:0;
    document.querySelector('.home-greeting')?.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{...rest,delay:wait});
    document.querySelectorAll('.home-prompts__item').forEach((row,index)=>{
      row.querySelector('.home-prompts__pick')?.getAnimations().forEach(run=>run.cancel());
      row.animate([{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'none'}],{...rest,delay:wait+step+index*45});
    });
  }
  bell(from:Place,old:NonNullable<NonNullable<Shot>['bell']>,dy:number,move:string){
    const {place}=this.props,node=seen('.bell');if(!node)return;
    const box=node.getBoundingClientRect();
    if(place==='home'||place==='talk'||from==='talk'){
      const copy=ghost(old.node,old.box);
      if(from==='home'){
        copy.style.overflow='hidden';copy.animate({transform:['none',`translateY(${-dy}px)`]},{duration:505,easing:move,fill:'forwards'});
        gone(copy,[{height:`${old.box.height}px`,opacity:1},{height:'0px',opacity:0}],200);
      }else gone(copy,[{opacity:1,scale:'1'},{opacity:0,scale:'.7'}],150);
      node.animate(place==='home'?[{opacity:0,transform:'translateY(-10px)'},{opacity:1,transform:'none'}]:[{opacity:0,transform:'scale(.6)'},{opacity:1,transform:'none'}],{duration:505,easing:move,delay:place==='home'?290:from==='home'?260:120,fill:'backwards'});
      return;
    }
    // 主页的长条收成圆：圆按钮从长条那么宽收窄，图标先隐再显
    const round=node.querySelector<HTMLElement>('.bell__open')??node;
    round.animate({left:['0px','0px'],right:['auto','auto'],width:[`${old.box.width}px`,`${box.width}px`],transform:[`translate(${old.box.x-box.x}px,${old.box.y-box.y}px)`,'none']},{duration:505,easing:move});
    round.querySelector('.bell__mark')?.animate({opacity:[0,1]},{duration:220,delay:120,fill:'backwards'});
  }
  render(){return null;}
}
