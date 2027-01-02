// 日历每格多高、还放不放得大。1240 是小的那档最宽，36 是星期那一行，232 是旁边「没定日期」加间距。
const BASE=1240,WEEK=36,SIDE=232;
/** 一格多高：和宽一样是方的；窗口差一点放得下时压到宽的 0.85，再矮就保持方形、整月上下滚 */
export const cellHeight=(width:number,room:number,weeks:number)=>room/weeks>=width*.85?Math.min(width,room/weeks):width;
/** `cell` 是小的那档一格多宽。放大以后宽和高哪边还有空就占哪边 */
export function calendarFit(room:number,height:number,side:boolean,weeks:number,large:boolean,cell=(Math.min(BASE,room)-(side?SIDE:0))/7) {
 const full=(height-WEEK)/weeks,small=cellHeight(cell,height-WEEK,weeks);
 const wider=Math.min(room,height*(side?2:1.68))>=Math.min(BASE,room)+60,taller=(full-small)*weeks>=40;
 return {can:wider||taller,wide:large&&wider,row:large&&taller?full:large&&wider?Math.min(small,full):small};
}
