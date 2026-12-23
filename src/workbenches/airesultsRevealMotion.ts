// 名单揭晓的时间线：两块积木扣合 → 飞到名单左上角拼成 LOGO → 三档、二档依次出现 → 一档以闪卡登场、翻面落进名单 → 礼花。
// 所有动画共用一个时钟，可以直接跳到揭晓那一刻；窗口大小变了就按当前时刻重排。只动 transform、opacity 和短线的描边。
import {cardBack} from './airesultsRevealArt';
import {sky,SKY_SPAN} from './airesultsRevealSky';

const OUT='cubic-bezier(.16,1,.3,1)',IN='cubic-bezier(.55,0,.9,.4)',MOVE='cubic-bezier(.65,0,.2,1)',GLINT='cubic-bezier(.4,.1,.5,.95)';
const LAND=620,CLICK=1420,FLY=2700,LIST=3350;
const stay={fill:'forwards'} as const;

/** root 是整个弹层，onEnd 在揭晓的那一刻调用一次。 */
export function playReveal(root:HTMLElement,onEnd:()=>void){
 const one=<T extends Element=HTMLElement>(name:string)=>root.querySelector<T>('.aw__'+name)!,all=(query:string)=>[...root.querySelectorAll<HTMLElement>(query)];
 const winners=all('.aw__ones > li'),seconds=all('.aw__twos > li'),thirds=all('.aw__threes > li'),cards=all('.aw__flip'),list=one('list');
 const second=LIST+(thirds.length?thirds.length*70+160:0),first=second+(seconds.length?seconds.length*110+260:0),flip=first+1180;
 const burst=winners.length?flip+(winners.length-1)*220+780:first+200;
 let anims:Animation[]=[],frame=0,zero=0,ended=false,paint:(ms:number)=>void=()=>{},timer=0;
 const run=(el:Element,frames:Keyframe[],delay:number,duration:number,easing=OUT,extra:KeyframeAnimationOptions={})=>{anims.push(el.animate(frames,{delay,duration,easing,fill:'both',...extra}));};

 function build(){
  anims.forEach(a=>a.cancel());anims=[];
  const W=innerWidth,H=innerHeight,small=W<700,size=small?330:Math.min(440,H*.56),slot=one('slot').getBoundingClientRect(),homes=winners.map(el=>el.getBoundingClientRect());
  const listTop=list.getBoundingClientRect().top,logo=one('logo'),ticks=one('ticks'),ground=one('ground'),say=one('say');
  const block=size*.6,top=(H-block-(small?150:190))/2,x=W/2-size/2,y=top-size*.235,floor=top+block,at=`translate(${x}px,${y}px)`;
  for(const el of [logo,ticks])Object.assign(el.style,{width:size+'px',height:size+'px'});
  ticks.style.transform=at;say.style.top=floor+(small?18:14)+'px';
  Object.assign(ground.style,{width:size*.7+'px',height:size*.17+'px',marginLeft:-size*.35+'px',top:floor-size*.13+'px'});
  // 实心积木先落下；透明积木悬停一下，不到 0.1 秒扣到底，短线一闪就收，再一起慢慢沉一下
  run(one('body'),[{transform:`translateY(${-H*.75}px) rotate(-7deg)`,easing:IN},{transform:'translateY(0) rotate(0)',offset:.56,easing:'ease-out'},{transform:'translateY(-5%) rotate(1.4deg)',offset:.74,easing:'ease-in'},{transform:'none'}],150,840,'linear');
  run(one('cap'),[{transform:`translateY(${-H*.75}px) rotate(9deg)`,easing:OUT},{transform:'translateY(-14%) rotate(0)',offset:.82},{transform:'translateY(-14%)',offset:.89,easing:'cubic-bezier(.6,0,1,.6)'},{transform:'none'}],LAND+120,CLICK-LAND-120,'linear');
  ticks.querySelectorAll('line').forEach(el=>run(el,[{strokeDasharray:'0 2',strokeDashoffset:0,opacity:0},{strokeDasharray:'.01 2',strokeDashoffset:0,opacity:1,offset:.02},{strokeDasharray:'1 2',strokeDashoffset:0,opacity:1,offset:.4},{strokeDasharray:'.01 2',strokeDashoffset:-1,opacity:1,offset:.96},{strokeDasharray:'0 2',strokeDashoffset:-1,opacity:0}],CLICK,260,'ease-out'));
  run(logo,[{translate:'0 0'},{translate:'0 9px',offset:.3,easing:'ease-out'},{translate:'0 -4px',offset:.65},{translate:'0 0'}],CLICK,420,'ease-out');
  run(ground,[{opacity:0,transform:'scale(.3)'},{opacity:1,transform:'none'}],250,380,IN);run(ground,[{opacity:1},{opacity:0}],FLY-80,250,'linear',stay);
  [...say.children].forEach((el,i)=>{run(el,[{opacity:0,transform:'translateY(22px)'},{opacity:1,transform:'none'}],CLICK+60+i*110,620);run(el,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-14px)'}],FLY-160,260,'ease-in',stay);});
  // 飞到标题旁停稳，底板再从身后渐出，拼成完整 LOGO
  run(one('tile'),[{opacity:0,transform:'scale(.72)'},{opacity:1,transform:'none'}],FLY+800,520);
  run(logo,[{transform:at},{transform:`translate(${slot.left}px,${slot.top}px) scale(${slot.width/size})`}],FLY,760,MOVE);run(logo,[{opacity:1},{opacity:0}],FLY+1360,60,'linear');
  run(one('slot').firstElementChild!,[{opacity:0},{opacity:1}],FLY+1345,10,'linear');
  run(one('panel'),[{opacity:0,transform:'translateY(36px) scale(.965)'},{opacity:1,transform:'none'}],FLY+180,760);
  run(one('title'),[{opacity:0,transform:'translateX(-14px)'},{opacity:1,transform:'none'}],FLY+620,520);run(one('sum'),[{opacity:0},{opacity:1}],FLY+760,500);
  all('.aw__list h3').forEach(el=>run(el,[{opacity:0},{opacity:1}],LIST-80,400));
  const rise=[{opacity:0,transform:'translateY(20px)'},{opacity:1,transform:'none'}];
  thirds.forEach((el,i)=>run(el,rise,LIST+i*70,560));seconds.forEach((el,i)=>run(el,rise,second+i*110,600));
  // 一档：背面朝外升到中间，微微转动时镭射扫一次，左右翻面并落进名单
  const count=homes.length,veil=one('veil'),gapY=18,tall=homes.reduce((sum,h)=>sum+h.height,0);
  const grow=count?Math.min((W-(small?32:120))/homes[0].width,(H-48-gapY*(count-1))/tall,count>1?1.22:1.42):1;
  if(count){run(veil,[{opacity:0},{opacity:1}],first,380);run(veil,[{opacity:1},{opacity:0}],flip+(count-1)*220+260,480,'ease-in',stay);}
  let down=(H-tall*grow-gapY*(count-1))/2;
  homes.forEach((home,i)=>{const card=cards[i],inner=card.firstElementChild!,start=first+i*90,go=flip+i*220,{art,mask}=cardBack(Math.round(home.width),Math.round(home.height)),foil=card.querySelector<HTMLElement>('.aw__foil')!;
   Object.assign(card.style,{width:home.width+'px',height:home.height+'px',zIndex:String(count-i)});card.querySelector('.aw__art')!.innerHTML=art;foil.style.webkitMask=mask;foil.style.mask=mask;
   const cx=(W-home.width)/2,cy=down+home.height*(grow-1)/2,mid=`translate(${cx}px,${cy}px) scale(${grow})`,end=`translate(${home.left}px,${home.top}px)`;down+=home.height*grow+gapY;
   run(card,[{transform:`translate(${cx}px,${cy+H*.3}px) scale(${grow*.72})`,opacity:0},{opacity:1,offset:.35},{transform:mid,opacity:1}],start,620);
   run(card,[{transform:mid,easing:MOVE},{transform:`${end} scale(1.03)`,offset:.86,easing:'ease-in'},{transform:`${end} scale(1)`}],go,800,'linear',stay);
   run(inner,[{transform:'rotateY(150deg) rotateX(8deg)'},{transform:'rotateY(166deg) rotateX(3deg)',offset:.35},{transform:'rotateY(196deg) rotateX(-2deg)'}],start,go-start,'cubic-bezier(.3,.1,.5,1)');
   run(inner,[{transform:'rotateY(196deg) rotateX(-2deg)'},{transform:'rotateY(360deg) rotateX(0deg)'}],go,690,'cubic-bezier(.6,0,.25,1)',stay);
   card.querySelectorAll('.aw__foil i,.aw__film i').forEach(el=>run(el,[{transform:'translateX(-112%) skewX(-18deg)'},{transform:'translateX(80%) skewX(-18deg)'}],start+200,1250,GLINT));
   run(card.querySelector('.aw__glare')!,[{transform:'translateX(-120%) skewX(-16deg)'},{transform:'translateX(420%) skewX(-16deg)'}],start+420,820,GLINT);
   run(winners[i],[{opacity:0},{opacity:1}],go+800,1,'linear');run(card,[{opacity:1},{opacity:0}],go+830,140,'linear',stay);
   run(winners[i].querySelector('.aw__sheen')!,[{transform:'translateX(-140%) skewX(-16deg)'},{transform:'translateX(340%) skewX(-16deg)'}],burst+60,1000,MOVE);});
  // 名单边缘先亮，再转成浅金色慢慢呼吸
  const halo=one('halo');run(halo,[{opacity:0},{opacity:1,offset:.25},{opacity:.75}],burst,1100);run(halo,[{opacity:.75},{opacity:.22}],burst+1100,2600,'ease-in-out',{iterations:Infinity,direction:'alternate',fill:'forwards'});
  run(one('foot'),[{opacity:0},{opacity:1}],burst+350,450);
  paint=sky(one<HTMLCanvasElement>('back'),one<HTMLCanvasElement>('front'),one('panel').getBoundingClientRect(),listTop);
 }
 /** 名单比屏幕长时先停在三档，再滚回一档，和出现的顺序一致。 */
 function scroll(ms:number){const far=list.scrollHeight-list.clientHeight;if(far<8||ended)return;const k=Math.min(1,Math.max(0,(ms-LIST-450)/Math.max(1,first-LIST-350)));list.scrollTop=far*(1-(k<.5?2*k*k:1-(2-2*k)**2/2));}
 const clock=()=>(document.timeline.currentTime as number)-zero;
 function step(){const ms=clock();scroll(ms);paint(ms-burst);if(ms>=burst&&!ended){ended=true;list.scrollTop=0;onEnd();}if(ms<burst+SKY_SPAN)frame=requestAnimationFrame(step);}
 function seek(ms:number){cancelAnimationFrame(frame);zero=(document.timeline.currentTime as number)-ms;anims.forEach(a=>{a.currentTime=ms;});step();}
 // 重排时名单要先回到顶部，一档的落点才量得准
 const redo=()=>{const ms=clock(),was=list.scrollTop;list.scrollTop=0;build();list.scrollTop=was;seek(ms);};
 const resize=()=>{clearTimeout(timer);timer=window.setTimeout(redo,200);};
 list.scrollTop=0;build();seek(0);addEventListener('resize',resize);
 return {/** 点一下直接看结果。 */skip:()=>{if(clock()<burst)seek(burst);},
  stop:()=>{cancelAnimationFrame(frame);clearTimeout(timer);removeEventListener('resize',resize);anims.forEach(a=>a.cancel());}};
}
