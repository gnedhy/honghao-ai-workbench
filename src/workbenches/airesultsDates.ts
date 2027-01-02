// 日期：一律按东八区。
const TZ=8*3600000;
export const cnParts=(at:string)=>{const d=new Date(new Date(at).getTime()+TZ);return {y:d.getUTCFullYear(),m:d.getUTCMonth()+1,d:d.getUTCDate(),wk:'日一二三四五六'[d.getUTCDay()],time:`${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}`};};
export const cnDay=(at:string)=>{const p=cnParts(at);return `${p.m} 月 ${p.d} 日`;};
export const cnTime=(at:string)=>`${cnDay(at)} ${cnParts(at).time}`;
export const mmdd=(at:string)=>{const p=cnParts(at);return `${String(p.m).padStart(2,'0')}-${String(p.d).padStart(2,'0')}`;};
