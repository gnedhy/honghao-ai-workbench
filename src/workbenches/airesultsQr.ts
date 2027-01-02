// 提报二维码：不依赖外部库，在本机算出来，也在本机画成图片。
/* qr:start —— 二维码编码：字节模式、纠错等级 M、版本 1–9，自动选掩码。不依赖外部库。 */
// 每个版本：[每块纠错码字数, 第一组块数, 第一组每块数据码字, 第二组块数, 第二组每块数据码字]
const QR_BLOCKS:number[][]=[[10,1,16,0,0],[16,1,28,0,0],[26,1,44,0,0],[18,2,32,0,0],[24,2,43,0,0],[16,4,27,0,0],[18,4,31,0,0],[22,2,38,2,39],[22,3,36,2,37]];
const QR_ALIGN:number[][]=[[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46]];
const QR_MASKS:((x:number,y:number)=>boolean)[]=[(x,y)=>(x+y)%2===0,(_x,y)=>y%2===0,x=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,
 (x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0];
export function qrMatrix(text:string,forceMask?:number):boolean[][]{
 const bytes=Array.from(new TextEncoder().encode(text));
 const ver=QR_BLOCKS.findIndex(b=>bytes.length<=b[1]*b[2]+b[3]*b[4]-2)+1;
 if(!ver)throw new Error('链接太长，生成不了二维码');
 const [ecLen,b1,d1,b2,d2]=QR_BLOCKS[ver-1],total=b1*d1+b2*d2,size=17+ver*4;
 // 数据码字：模式 0100、8 位长度、内容、结束符，补齐到整字节后用 EC/11 填满
 const bits:number[]=[];const push=(v:number,n:number)=>{for(let i=n-1;i>=0;i--)bits.push(v>>i&1);};
 push(4,4);push(bytes.length,8);bytes.forEach(b=>push(b,8));push(0,Math.min(4,total*8-bits.length));while(bits.length%8)bits.push(0);
 const data:number[]=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>a<<1|b,0));
 for(let pad=0xEC;data.length<total;pad^=0xEC^0x11)data.push(pad);
 // 里德-所罗门纠错（GF(256)，本原多项式 0x11D）
 const exp:number[]=[],log:number[]=[];for(let i=0,x=1;i<255;i++){exp[i]=x;log[x]=i;x<<=1;if(x&256)x^=0x11D;}
 const mul=(a:number,b:number)=>a&&b?exp[(log[a]+log[b])%255]:0;
 let gen=[1];for(let i=0;i<ecLen;i++){const next=new Array<number>(gen.length+1).fill(0);gen.forEach((c,j)=>{next[j]^=c;next[j+1]^=mul(c,exp[i]);});gen=next;}
 const ecOf=(block:number[])=>{const rem=new Array<number>(ecLen).fill(0);block.forEach(b=>{const f=b^(rem.shift() as number);rem.push(0);for(let i=0;i<ecLen;i++)rem[i]^=mul(gen[i+1],f);});return rem;};
 const blocks:number[][]=[];for(let i=0,at=0;i<b1+b2;i++){const n=i<b1?d1:d2;blocks.push(data.slice(at,at+n));at+=n;}
 const ecs=blocks.map(ecOf),words:number[]=[];
 for(let i=0;i<Math.max(d1,d2);i++)blocks.forEach(b=>{if(i<b.length)words.push(b[i]);});
 for(let i=0;i<ecLen;i++)ecs.forEach(e=>words.push(e[i]));
 // 功能图形：定时线、三个定位角、校正图形、格式与版本信息
 const m=Array.from({length:size},()=>new Array<boolean>(size).fill(false)),fn=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
 const set=(x:number,y:number,dark:boolean)=>{m[y][x]=dark;fn[y][x]=true;};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 [[3,3],[size-4,3],[3,size-4]].forEach(([cx,cy])=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const x=cx+dx,y=cy+dy,d=Math.max(Math.abs(dx),Math.abs(dy));if(x>=0&&x<size&&y>=0&&y<size)set(x,y,d!==2&&d!==4);}});
 const al=QR_ALIGN[ver-1];
 al.forEach((cy,i)=>al.forEach((cx,j)=>{if(i===0&&j===0||i===0&&j===al.length-1||i===al.length-1&&j===0)return;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(cx+dx,cy+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);}));
 const format=(mask:number)=>{let rem=mask;for(let i=0;i<10;i++)rem=rem<<1^(rem>>9)*0x537;const v=(mask<<10|rem)^0x5412,bit=(i:number)=>(v>>i&1)===1; // 纠错等级 M 的两位是 00
  for(let i=0;i<=5;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));for(let i=9;i<15;i++)set(14-i,8,bit(i));
  for(let i=0;i<8;i++)set(size-1-i,8,bit(i));for(let i=8;i<15;i++)set(8,size-15+i,bit(i));set(8,size-8,true);};
 format(0);
 if(ver>=7){let rem=ver;for(let i=0;i<12;i++)rem=rem<<1^(rem>>11)*0x1F25;const v=ver<<12|rem;for(let i=0;i<18;i++){const dark=(v>>i&1)===1,a=size-11+i%3,b=Math.floor(i/3);set(a,b,dark);set(b,a,dark);}}
 // 数据从右下角起两列一组蛇形填入
 for(let right=size-1,i=0;right>=1;right-=2){if(right===6)right=5;
  for(let vert=0;vert<size;vert++)for(let j=0;j<2;j++){const x=right-j,y=(right+1&2)===0?size-1-vert:vert;if(!fn[y][x]&&i<words.length*8){m[y][x]=(words[i>>>3]>>7-(i&7)&1)===1;i++;}}}
 // 逐个掩码计算扣分，取最低的
 const flip=(mask:number)=>{for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!fn[y][x]&&QR_MASKS[mask](x,y))m[y][x]=!m[y][x];};
 const penalty=()=>{let score=0,dark=0;
  const lines=[...m.map(row=>row.map(v=>v?'1':'0').join('')),...m.map((_,x)=>m.map(row=>row[x]?'1':'0').join(''))];
  lines.forEach(line=>{(line.match(/0{5,}|1{5,}/g)??[]).forEach(run=>{score+=run.length-2;});for(let i=0;i+11<=line.length;i++){const s=line.slice(i,i+11);if(s==='10111010000'||s==='00001011101')score+=40;}});
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){if(m[y][x])dark++;if(x<size-1&&y<size-1&&m[y][x]===m[y][x+1]&&m[y][x]===m[y+1][x]&&m[y][x]===m[y+1][x+1])score+=3;}
  return score+Math.floor(Math.abs(dark*20-size*size*10)/(size*size))*10;};
 let best=forceMask??0;
 if(forceMask===undefined)for(let mask=0,low=Infinity;mask<8;mask++){flip(mask);format(mask);const p=penalty();if(p<low){low=p;best=mask;}flip(mask);}
 flip(best);format(best);
 return m;
}
/* qr:end */

// 位图里的黑白是二维码数据，不是界面配色
export function qrCanvas(matrix:boolean[][],scale:number,poster?:{title:string;lines:string[]}){
 const quiet=4,side=(matrix.length+quiet*2)*scale,W=poster?side+160:side,top=poster?180:0,H=poster?top+side+56*poster.lines.length+96:side,left=(W-side)/2;
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('浏览器不支持生成图片');
 ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H); // ds-allow: 导出图片的底色
 ctx.fillStyle='#000000'; // ds-allow: 二维码码点
 matrix.forEach((row,y)=>row.forEach((on,x)=>{if(on)ctx.fillRect(left+(x+quiet)*scale,top+(y+quiet)*scale,scale,scale);}));
 if(poster){ctx.textAlign='center';const family='"Microsoft YaHei","PingFang SC",sans-serif';
  ctx.font=`600 64px ${family}`;ctx.fillText(poster.title,W/2,128);
  ctx.font=`400 32px ${family}`;poster.lines.forEach((line,i)=>ctx.fillText(line,W/2,top+side+56*(i+1)));}
 return canvas;
}
export function saveCanvas(canvas:HTMLCanvasElement,filename:string){
 canvas.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);},'image/png');
}
