// 时间一律按北京时间显示；带时区的先换算
export function readTime(value:unknown):{at:number;day:boolean}|null {
  const parts=String(value??'').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/);
  if(!parts)return null;
  const [,year,month,day,hour,minute,zone]=parts;
  let at=Date.UTC(+year,+month-1,+day,+(hour??0),+(minute??0));
  if(zone){const [,sign,h,m]=zone.match(/([+-])(\d{2}):?(\d{2})/)??[,'+','0','0'];at+=(480-(sign==='-'?-1:1)*(+h!*60+ +m!))*6e4;}
  return {at,day:hour===undefined};
}
export const HOUR=36e5,DAY=24*HOUR;
const round=(value:number,digits:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:digits}),two=(value:number)=>String(value).padStart(2,'0');
export const clock=(at:number)=>{const date=new Date(at);return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;};
export const date=(at:number)=>{const day=new Date(at);return `${day.getUTCMonth()+1}/${day.getUTCDate()}`;};
export const stamp=(time:{at:number;day:boolean})=>time.day?date(time.at):`${date(time.at)} ${clock(time.at)}`;
export const lasting=(from:number,to:number)=>{const size=to-from;return size<HOUR?`${round(size/6e4,0)} 分钟`:size<2*DAY&&size%DAY?`${round(size/HOUR,1)} 小时`:`${round(size/DAY,1)} 天`;};
// 所在那一周的星期一
export const monday=(at:number)=>Math.floor(at/DAY)*DAY-(new Date(at).getUTCDay()+6)%7*DAY;
// 起止时间写成一段：同一天的只写一次日期
export const period=(start:{at:number;day:boolean},end:{at:number;day:boolean})=>stamp(start)===stamp(end)?stamp(start):`${stamp(start)} – ${!start.day&&!end.day&&date(start.at)===date(end.at)?clock(end.at):stamp(end)}`;
