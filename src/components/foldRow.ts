import {lessMotion} from '../motion';

/** 列表里的一行收走，下面的补上来；on 是反过来，从原位撑开。收走后停在 0 高，不要了就由列表自己去掉，没成就撑开还原。 */
export async function foldRow(row:HTMLElement|null|undefined,on=false){
  if(!row)return;row.inert=!on;row.getAnimations().forEach(run=>{if(!('transitionProperty' in run))run.cancel();});
  if(lessMotion())return;
  const now=getComputedStyle(row),full={height:`${row.offsetHeight}px`,minHeight:'0px',opacity:1,marginTop:now.marginTop,marginBottom:now.marginBottom,paddingTop:now.paddingTop,paddingBottom:now.paddingBottom};
  const none={height:'0px',minHeight:'0px',opacity:0,marginTop:'0px',marginBottom:'0px',paddingTop:'0px',paddingBottom:'0px'};
  row.style.overflow='hidden';
  const run=row.animate(on?[none,{...full,opacity:0,offset:.45},full]:[full,{...full,opacity:0,offset:.35},none],{duration:on?300:240,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'});
  await run.finished.catch(()=>null);
  row.style.overflow=on?'':'hidden';if(on)run.cancel();
}
