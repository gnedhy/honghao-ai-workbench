// 名单揭晓的画布：两侧喷出的纸片，以及随后从上方慢慢飘下的金箔和小积木。
// 分前后两层：后层在名单后面，前层只放少量。每片的轨迹只由时间算出，所以可以跳到任意时刻、改窗口大小后也接得上。
type Bit={front:boolean;born:number;life:number;x:number;y:number;vx:number;vy:number;drag:number;fall:number;size:number;thin:number;turn:number;spin:number;flip:number;flipBy:number;sway:number;phase:number;color:string[];round:boolean};
type Leaf={front:boolean;brick:boolean;born:number;life:number;x:number;y:number;down:number;end:number;size:number;thin:number;sway:number;pace:number;phase:number;turn:number;spin:number;flip:number;flipBy:number;color:string[]};
const PAPER=[['#FDE047','#EAB308'],['#FACC15','#CA8A04'],['#FEF3C7','#FDE047'],['#FFFFFF','#F4E9C4'],['#FBD94A','#E0A106'],['#DDD6FE','#B9AEF5']];
const FOIL=[['#F6D25A','#D9A21B'],['#FBE08A','#E2B33A'],['#FFF1BF','#E8C158'],['#EFC03C','#C98F12']];
/** 礼花放完、金箔落完要多久（毫秒）。 */
export const SKY_SPAN=7000;

/** panel 是名单的位置，listTop 是第一张奖卡的上沿。返回按时刻画一帧的函数，时刻从放礼花那一下算起（毫秒）。 */
export function sky(back:HTMLCanvasElement,front:HTMLCanvasElement,panel:DOMRect,listTop:number){
 const w=innerWidth,h=innerHeight,small=w<700,gap=panel.left,tight=gap<90,ratio=Math.min(devicePixelRatio||1,1.5);
 let seed=11;const rnd=(a=0,b=1)=>{seed=seed*16807%2147483647;return a+seed/2147483647*(b-a);},pick=(list:string[][])=>list[Math.floor(rnd(0,list.length))];
 const layers=[back,front].map(canvas=>{canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);return canvas.getContext('2d');});
 const bits:Bit[]=[],leaves:Leaf[]=[];
 for(const [wait,count,power] of [[0,small?44:120,1],[.22,small?30:80,.8],[.5,small?24:56,1.05]])for(const side of [-1,1])for(let i=0;i<count;i++){
  const lean=tight?rnd(-.62,-.03):rnd(-.42,.5),speed=Math.min(h,950)*rnd(.9,3.1)*power;
  bits.push({born:wait+rnd(0,.08),x:tight?(side<0?0:w):side<0?gap*.55:w-gap*.55,y:h+8,vx:Math.sin(lean)*speed*side,vy:-Math.cos(lean)*speed,drag:rnd(1.7,2.5),fall:rnd(210,360),size:rnd(6,12)*(small?.85:1),thin:rnd(.35,.8),turn:rnd(0,6.3),spin:rnd(-4,4),flip:rnd(0,6.3),flipBy:rnd(5,13),sway:rnd(12,34),phase:rnd(0,6.3),color:pick(PAPER),life:rnd(3,4.6),round:rnd()<.16,front:rnd()<(tight?.3:.14)});
 }
 // 上方的余韵：两侧喷到最高之后才落。宽屏走名单两边和后面；窄屏没有空位，就从前面过，碰到第一张奖卡前淡完
 const total=small?16:32,every=small?8:6;
 for(let i=0;i<total;i++){
  const brick=i%every===3,nth=Math.floor(i/every),edge=!tight&&(brick||i%5<3),left=(brick?nth:i)%2===0,over=!edge&&(tight||i%5===3),along=(Math.floor(i/2)+rnd(.15,.85))/(total/2);
  const x=brick&&edge?(left?0:w-gap)+gap*[.62,.3,.25,.7,.8][nth]:edge?(left?rnd(.04,.96)*gap:w-rnd(.04,.96)*gap):tight?(brick?w*(nth?rnd(.64,.69):rnd(.55,.6)):(i+rnd(.15,.85))/total*w):panel.left+(over?.27+along*.5:along)*panel.width;
  leaves.push({brick,x,y:-rnd(10,60),down:(brick?rnd(100,125):rnd(80,118))*(over?.62:1),born:1+(brick?nth*.4:rnd(0,1.5)),life:rnd(3.6,4.3),end:edge?h*rnd(.55,.9):over?listTop-6:panel.top+30,front:over,size:brick?rnd(9,12)*(small?.8:1):rnd(10,16)*(small?.75:1),thin:rnd(.42,.7),sway:rnd(16,34),pace:rnd(1.1,1.8),phase:rnd(0,6.3),turn:rnd(-.6,.6),spin:rnd(-.5,.5),flip:rnd(0,6.3),flipBy:rnd(2,3.6),color:pick(FOIL)});
 }
 const place=(pen:CanvasRenderingContext2D,x:number,y:number,turn:number)=>{const c=Math.cos(turn)*ratio,s=Math.sin(turn)*ratio;pen.setTransform(c,s,-s,c,x*ratio,y*ratio);};
 return (ms:number)=>layers.forEach((pen,n)=>{if(!pen)return;
  const now=ms/1000;pen.setTransform(1,0,0,1,0,0);pen.clearRect(0,0,pen.canvas.width,pen.canvas.height);if(ms<0||ms>SKY_SPAN)return;
  for(const p of bits){const age=now-p.born;if(p.front!==(n===1)||age<0||age>p.life)continue;
   const far=(1-Math.exp(-p.drag*age))/p.drag,x=p.x+p.vx*far+Math.sin(p.phase+age*2.6)*p.sway*Math.min(1,age),y=p.y+p.vy*far+p.fall*(age-far);if(y>h+20)continue;
   const face=Math.cos(p.flip+p.flipBy*age);place(pen,x,y,p.turn+p.spin*age);pen.globalAlpha=Math.min(1,(p.life-age)/.8);pen.fillStyle=p.color[face>0?0:1];
   if(p.round){pen.beginPath();pen.ellipse(0,0,p.size*.42,p.size*.42*Math.max(.12,Math.abs(face)),0,0,7);pen.fill();}else{const tall=p.size*p.thin*Math.max(.1,Math.abs(face));pen.fillRect(-p.size/2,-tall/2,p.size,tall);}}
  for(const p of leaves){const age=now-p.born;if(p.front!==(n===1)||age<0||age>p.life)continue;
   const swing=p.phase+age*p.pace,y=p.y+p.down*age+Math.cos(swing*2)*5,show=Math.min((p.life-age)/.9,(p.end-y)/70);if(show<=0)continue;
   place(pen,p.x+Math.sin(swing)*p.sway,y,p.turn+(p.brick?p.spin*.5*age:p.spin*age+Math.cos(swing)*.35));pen.globalAlpha=Math.min(1,show);
   if(p.brick){brickAt(pen,p.size);continue;}
   const face=Math.cos(p.flip+p.flipBy*age),s=p.size,tall=s*p.thin*Math.max(.08,Math.abs(face));pen.fillStyle=p.color[face>0?0:1];pen.beginPath();pen.moveTo(-s/2,-tall/2);pen.lineTo(s*.38,-tall*.62);pen.lineTo(s/2,tall*.4);pen.lineTo(-s*.36,tall/2);pen.closePath();pen.fill();
   // 翻到正对的一瞬间反一下光
   if(face>.93){pen.globalAlpha*=(face-.93)/.07*.75;pen.fillStyle='#FFFDF2';pen.fill();}}
  pen.globalAlpha=1;});
}

/** 小积木：和 LOGO 下面那块同一个角度、同一组颜色。 */
function brickAt(pen:CanvasRenderingContext2D,s:number){
 const side=(color:string,...points:number[][])=>{pen.fillStyle=color;pen.beginPath();points.forEach(([x,y],i)=>i?pen.lineTo(x*s,y*s):pen.moveTo(x*s,y*s));pen.closePath();pen.fill();};
 side('#FFD23F',[0,-.72],[1,-.15],[0,.42],[-1,-.15]);side('#F8B30A',[-1,-.15],[0,.42],[0,.98],[-1,.41]);side('#D98F00',[1,-.15],[0,.42],[0,.98],[1,.41]);
 for(const [x,y] of [[0,-.43],[-.5,-.15],[.5,-.15],[0,.13]])for(const [color,up] of [['#E9A40C',0],['#FFE57A',.12]] as const){pen.fillStyle=color;pen.beginPath();pen.ellipse(x*s,(y-up)*s,.23*s,.14*s,0,0,7);pen.fill();}
}
