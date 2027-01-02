import type {CurrentUser} from '../types';

/** 首屏就要用，只放文字，不带画。companion 为 null 是还没选过。 */
/** 称呼最多 4 个中文字；英文、数字窄一半，两个算一个字。后台 api/main.py 里是同一个算法。 */
export const fitNick=(text:string)=>{let left=8,kept='';for(const letter of text){left-=letter.charCodeAt(0)>255?2:1;if(left<0)break;kept+=letter;}return kept;};
export const cleanNick=(text:string)=>fitNick(text.replace(/[<>]/g,'').trim());
const partOfDay=()=>{const hour=new Date().getHours();return hour<5||hour>=18?'晚上好':hour<11?'早上好':hour<13?'中午好':'下午好';};
/** 主页的招呼分两句：手机上各占一行 */
export function hello({companion,nickname}:Pick<CurrentUser,'companion'|'nickname'>):[string,string]{
  const name=cleanNick(nickname??'');
  return companion==='cat'?[`${name}来啦`,'今天整点啥？']:[`${name&&`${name}，`}${partOfDay()}`,'今天先做哪件事？'];
}
