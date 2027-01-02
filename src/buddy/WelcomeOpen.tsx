import {useEffect,useRef,useState} from 'react';
import {BrandPair,SLOGAN} from '../components/BrandPair';
import {BrickScene} from '../components/BrickScene';
import {RotateCcw} from '../icons';
import {lessMotion} from '../motion';
import './welcomeOpen.css';

const WORDS=['AI','IT','营销','研发','职能','制造','销售','合规','客服','推广','人事','采购','财务'];
/** 第几个词了。第一个词随开场填进去，之后一拍换一个，转完一圈回到第一个就停；点重播再转一圈 */
function useTurn(on:boolean) {
  const [turn,setTurn]=useState(0),[round,setRound]=useState(0);
  useEffect(()=>{
    if(!on||lessMotion())return;let at=round*WORDS.length,timer:ReturnType<typeof setTimeout>;const end=at+WORDS.length;
    const next=()=>{at+=1;setTurn(at);if(at<end)timer=setTimeout(next,1400);};timer=setTimeout(next,round?120:5000);
    return()=>clearTimeout(timer);
  },[on,round]);
  return {turn,rested:turn===(round+1)*WORDS.length,replay:()=>setRound(value=>value+1)};
}
const Word=({at,move}:{at:number;move:string})=><span className="wopen__word" data-move={move}>{[...WORDS[at%WORDS.length]].map((letter,index)=><b key={index}>{letter}</b>)}</span>;
/** 底板上的凸点：六格见方，积木站在正中两格。每格横 130、竖 75 */
const DOTS=Array.from({length:36},(_,at)=>{const row=Math.floor(at/6)-2.5,col=at%6-2.5;return {x:(col-row)*130,y:(col+row)*75};});
/** 白底板，照品牌手册封面那块。原点是积木底面的正中 */
const Board=()=><svg className="wopen__board" viewBox="-1000 -600 2000 1300">
  <defs><linearGradient id="wopen-face" x1=".1" y1=".75" x2=".7" y2="0"><stop/><stop offset="1"/></linearGradient><linearGradient id="wopen-left" x2="1" y2=".6"><stop/><stop offset="1"/></linearGradient><filter id="wopen-blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="34"/></filter><filter id="wopen-soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="13"/></filter></defs>
  <path className="is-under" filter="url(#wopen-blur)" d="M-800 70 0 530 800 70V170L0 640-800 170Z"/>
  <path className="is-left" d="M-779 0 0 450V544L-779 94Z"/><path className="is-right" d="M779 0 0 450V544L779 94Z"/>
  <path className="is-face" d="M0-450 779 0 0 450-779 0Z"/><path className="is-edge" d="M-779 0 0 450 779 0"/>
  {DOTS.map(({x,y})=><ellipse key={`${x}:${y}`} cx={x} cy={y} rx="55" ry="32"/>)}
  <path className="is-glow" filter="url(#wopen-blur)" d="M70-120 330 30 70 180-190 30Z"/><path className="is-shade" filter="url(#wopen-soft)" d="M8-140 268 8 8 160-252 8Z"/>
</svg>;

/** 开场：宏昊和搭子先并排亮相，再让到角上；话里的空格填上词，透明的那块积木同时扣上去 */
export function WelcomeOpen({onStart}:{onStart:()=>void}) {
  const page=useRef<HTMLFormElement>(null),[ready,setReady]=useState(false),[gone,setGone]=useState(false),{turn,rested,replay}=useTurn(ready&&!gone);
  // 图都取到了再出场，不会先空着或跳一下；取不到也照常往下走
  useEffect(()=>{
    let left=false;const show=()=>{if(!left)setReady(true);},late=setTimeout(show,2500);
    void Promise.allSettled([...page.current!.querySelectorAll('img')].filter(img=>img.offsetParent).map(img=>img.decode())).then(show);
    return()=>{left=true;clearTimeout(late);};
  },[]);
  const start=()=>{if(gone)return;setGone(true);setTimeout(onStart,lessMotion()?0:420);};
  // 还没点过别处时，直接按回车也能往下走
  const enter=useRef(start);enter.current=start;
  useEffect(()=>{if(!ready)return;const on=(event:KeyboardEvent)=>{if(event.key==='Enter'&&!event.repeat&&!(event.target as Element).closest?.('button'))enter.current();};addEventListener('keydown',on);return()=>removeEventListener('keydown',on);},[ready]);
  return <form ref={page} className="wopen" data-show={ready||undefined} data-gone={gone||undefined} onSubmit={event=>{event.preventDefault();start();}}>
    <BrickScene beat={turn}><Board/></BrickScene>
    <div className="wopen__logos"><BrandPair/></div>
    <div className="wopen__say">
      <h1 id="welcome-title" aria-label={SLOGAN}><span aria-hidden="true">宏昊人自己的</span><span className="wopen__line" aria-hidden="true"><span className="wopen__blank"><svg><rect width="100%" height="100%" pathLength="100"/></svg><span>{turn>0&&<Word key={turn-1} at={turn-1} move="out"/>}<Word key={turn} at={turn} move={turn?'in':'first'}/></span></span>搭子</span></h1>
      <button type="button" className="wopen__again" data-on={rested||undefined} disabled={!rested} aria-label="再看一遍" data-tooltip="再看一遍" onClick={replay}><RotateCcw size={22}/></button>
      <button type="submit">开始认识搭子</button>
    </div>
  </form>;
}
