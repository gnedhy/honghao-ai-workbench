/**
 * 弹出的菜单放在哪里，全站只有这一处算：
 * 电脑先往下，放不下往上，上下都放不下就放到旁边；按钮在哪半边就和哪边对齐；
 * 离按钮 8，离屏幕边至少 12；侧栏里的「…」往右开，从一整行长出来的贴着那一行；从按钮那个角长出来。
 * 给了 clear（筛选改的那块内容）就不盖住它：先放它右边，再放它下面，再放按钮上面，都放不下才照常。
 */
export function placeMenu(panel:HTMLElement,anchor:Element,gap=8,align?:'l'|'r',clear?:Element|null) {
  const EDGE=12,phone=innerWidth<768,TOP=phone?56:EDGE,W=innerWidth,H=innerHeight,style=panel.style,at=anchor.getBoundingClientRect();
  style.maxHeight='';style.overflowY='';
  const w=panel.offsetWidth,h=panel.offsetHeight,home=anchor.closest('.wd-panel,dialog,.sidebar,.page-dock,.app-main')?.getBoundingClientRect()??new DOMRect(0,0,W,H);
  const center=at.x+at.width/2,sides={l:at.left,r:at.right-w},fits=(x:number)=>x>=EDGE&&x+w<=W-EDGE;
  const below=H-EDGE-at.bottom-gap,above=at.top-gap-TOP,beside=at.right+gap+w<=W-EDGE?at.right+gap:at.left-gap-w>=EDGE?at.left-gap-w:null;
  const keep=!phone&&clear?clear.getBoundingClientRect():null;
  let left:number,top:number,room=H-EDGE*2,up=false;
  if(anchor.closest('.sidebar')&&!anchor.closest('.project-mark')&&at.right+gap+w<=W-EDGE){left=at.right+gap;top=at.top+h<=H-EDGE?at.top:at.bottom-h;}
  else if(keep&&keep.right-at.right<60&&keep.right+gap+w<=W-EDGE){left=keep.right+gap;top=Math.min(at.top,H-EDGE-h);}
  else if(keep&&keep.bottom+gap+h<=H-EDGE){left=center>keep.x+keep.width/2?at.right-w:at.left;top=keep.bottom+gap;}
  else if(keep&&h<=above){left=at.right-w;top=at.top-gap-h;room=above;up=true;}
  else if(!phone&&h>below&&h>above&&beside!==null){left=beside;top=at.top+h/2>H/2?at.bottom-h:at.top;}
  else{
    up=phone?h<=above||h>below&&above>below:h>below&&(h<=above||above>below);room=up?above:below;top=up?at.top-gap-Math.min(h,room):at.bottom+gap;
    const side=align??(center>home.x+home.width*.55?'r':'l'),other=side==='l'?'r':'l';left=fits(sides[side])||!fits(sides[other])?sides[side]:sides[other];
  }
  left=Math.max(EDGE,Math.min(W-w-EDGE,left));top=Math.max(TOP,Math.min(H-EDGE-Math.min(h,room),top));
  style.left=`${left}px`;style.maxHeight=`${room}px`;if(h>room)style.overflowY='auto';
  if(up){style.top='auto';style.bottom=`${H-at.top+gap}px`;}else{style.top=`${top}px`;style.bottom='auto';}
  const next=left>=at.right||left+w<=at.left,x=left>=at.right?0:left+w<=at.left?100:align?(align==='l'?8:92):Math.max(6,Math.min(94,(center-left)/w*100));
  style.transformOrigin=`${x}% ${up?100:next?Math.max(0,Math.min(100,(at.top+at.height/2-top)/h*100)):0}%`;
  panel.dataset.up=String(up);
}
/** 菜单里的几行依次出现 */
export function rowsIn(panel:HTMLElement,calm:boolean) {
  if(calm)return;
  const up=panel.dataset.up==='true',rows=[...panel.children].filter(row=>row.getClientRects().length);
  rows.forEach((row,index)=>row.animate({opacity:[0,1],transform:[`translateY(${up?10:-10}px)`,'none']},{duration:505,easing:getComputedStyle(panel).getPropertyValue('--ds-spring-soft')||'ease-out',delay:Math.min(8,up?rows.length-1-index:index)*24,fill:'backwards'}));
}
