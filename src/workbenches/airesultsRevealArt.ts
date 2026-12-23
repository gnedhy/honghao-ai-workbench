// 名单揭晓用到的图形：LOGO 拆成底板和两块积木、扣合时的短线、一档闪卡的卡背。
// 图形颜色跟着 LOGO 原图走，深浅色主题下都一样，所以写在这里而不是设计变量里。
import mark from '../../design-system/assets/ai-xiaozu-mark.svg?raw';

/** 图形只来自仓库里的 LOGO 和下面算出来的坐标，直接生成节点，不往页面里插 HTML。 */
const parse=(text:string)=>document.importNode(new DOMParser().parseFromString(text,'image/svg+xml').documentElement,true);
const fill=(...draw:string[])=>(host:Element|null)=>{host?.replaceChildren(...draw.map(parse));};

/** 原图按层拆成三份：底板、实心积木、透明积木。颜色不变，只把落在深色底上的重阴影去掉。 */
const LOGO=(()=>{
 if(typeof DOMParser==='undefined')return [];
 // 编号加前缀，免得和页面里别的图形撞名
 const own=mark.replace(/\bid="([^"]+)"/g,'id="aw-$1"').replace(/url\(#([^)]+)\)/g,'url(#aw-$1)');
 const layers=[...new DOMParser().parseFromString(own,'image/svg+xml').documentElement.children],defs=layers.find(k=>k.tagName==='defs')?.outerHTML??'',cap=layers.findIndex(k=>k.tagName==='g'&&k.getAttribute('opacity')==='0.8');
 layers[cap]?.removeAttribute('style');
 const draw=(name:string,list:Element[])=>`<svg xmlns="http://www.w3.org/2000/svg" class="aw__${name}" viewBox="0 0 1024 1024">${defs}${list.map(k=>k.outerHTML.replace('filter="url(#aw-sh)"','')).join('')}</svg>`;
 return [draw('tile',layers.slice(1,3)),draw('body',layers.slice(4,cap)),draw('cap',layers.slice(cap))];
})();
export const drawLogo=fill(...LOGO);

const SIDE=[[196,508,112,462],[186,566,84,566],[204,622,124,672]];
export const drawTicks=fill(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${[...SIDE,...SIDE.map(([a,b,c,d])=>[1024-a,b,1024-c,d])].map(([a,b,c,d])=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" pathLength="1"/>`).join('')}</svg>`);

type At=[number,number];
const HULL:At[]=[[512,254],[772,404],[772,696],[512,846],[252,696],[252,404]],ENDS=[.7,1,.82,.6,.94,.74,1,.66,.88];

/** 卡背：LOGO 的两块积木做成暗纹，线路顺着积木的 30° 斜边往两侧展开，底下铺一层细圆点。
 * draw 画出平时看到的淡纹；mask 用来限定镭射光只在线路和暗纹上亮。 */
export function cardBack(w:number,h:number){
 const k=h*.7/592,cx=w/2,cy=h/2,X=(x:number)=>+(cx+(x-512)*k).toFixed(1),Y=(y:number)=>+(cy+(y-550)*k).toFixed(1),line=(points:At[])=>'M'+points.map(([x,y])=>X(x)+' '+Y(y)).join('L');
 const stud=([x,y]:At)=>`<path d="M${X(x-55)} ${Y(y-30)}V${Y(y)}A${55*k} ${32*k} 0 0 0 ${X(x+55)} ${Y(y)}V${Y(y-30)}"/><ellipse cx="${X(x)}" cy="${Y(y-30)}" rx="${55*k}" ry="${32*k}"/>`;
 const studs:At[]=[[512,329],[382,404],[642,404],[512,479]];
 const brick=`<path d="${line(HULL)}Z"/><path d="${line([[252,404],[512,554],[772,404]])}M${X(512)} ${Y(554)}V${Y(846)}${line([[252,554],[512,704],[772,554]])}"/>${studs.map(stud).join('')}`;
 const faces=`<path fill="#fff" fill-opacity=".09" d="${line([[512,254],[772,404],[512,554],[252,404]])}Z"/><path fill="#fff" fill-opacity=".045" d="${line([[252,404],[512,554],[512,846],[252,696]])}Z"/><path fill="#000" fill-opacity=".13" d="${line([[772,404],[512,554],[512,846],[772,696]])}Z"/>`;
 const n=Math.max(4,Math.floor((h-34)/17)),mid=(n-1)/2,gap=(h-44)/(n-1),start=260*k+9,room=w/2-24,slope=Math.tan(Math.PI/6);
 let wire='',node='';
 for(const side of [-1,1])for(let i=0;i<n;i++){
  const near=(i-mid)*gap*.42,far=(i-mid)*gap,bend=start+8+(mid-Math.abs(i-mid))*7,flat=bend+Math.abs(far-near)/slope,end=Math.max(flat+16,start+(room-start)*ENDS[(i*2+(side>0?3:0))%9]);
  const x=(v:number)=>+(cx+side*v).toFixed(1),y=(v:number)=>+(cy+v).toFixed(1);
  wire+=`M${x(start)} ${y(near)}H${x(bend)}L${x(flat)} ${y(far)}H${x(end-3)}`;node+=`<circle cx="${x(end)}" cy="${y(far)}" r="3"/>`;
  // 隔一条分一小叉
  if((i+(side>0?1:0))%2&&i<n-1){const fork=flat+(end-flat)*.3,low=fork+gap*.5/slope,tip=low+(room-low)*.42;
   if(tip<room-6&&end-fork>24){wire+=`M${x(fork)} ${y(far)}L${x(low)} ${y(far+gap*.5)}H${x(tip-2)}`;node+=`<circle cx="${x(tip)}" cy="${y(far+gap*.5)}" r="2"/>`;}}
 }
 const box=(body:string)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
 const lines=(color:string,thin:number,bold:number)=>`<g stroke="${color}" stroke-opacity="${thin}" stroke-width="1.1"><path d="${wire}"/>${node}</g><g stroke="${color}" stroke-opacity="${bold}" stroke-width="1.3">${brick}</g>`;
 const dots=(color:string,alpha:number)=>`<defs><pattern id="aw-dots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r=".85" fill="${color}" fill-opacity="${alpha}"/></pattern></defs><path fill="url(#aw-dots)" fill-rule="evenodd" d="M12 12H${w-12}V${h-12}H12Z${line(HULL)}Z"/>`;
 return {draw:fill(box(dots('#DCE6F2',.13)+faces+lines('#DCE6F2',.17,.26))),mask:`url("data:image/svg+xml,${encodeURIComponent(box(dots('#000',.3)+lines('#000',.8,1)))}") 0 0 / 100% 100% no-repeat`};
}
