import {newsText} from './newsText';
import './NewsBadge.css';

const digits=(count:number)=>count>99?'99+':String(count);
type Size={size?:'lg';/** 压在卡片、标签边上时外面留一圈底色。 */ring?:boolean;className?:string;label?:string};

/** 一直显示数字的角标：20px，首页卡片用 24px。 */
export function NewsBadge({count,size,ring,className='',label=newsText(count)}:Size&{count:number}){
  return count>0?<span className={'news-badge '+className} data-size={size} data-ring={ring||undefined} role="img" aria-label={label}><b aria-hidden="true">{digits(count)}</b></span>:null;
}

/** 有新消息但不用说几条：一个黄点。说明写在所在按钮的 aria-label 里。corner：压在图标的右上角。 */
export const NewsDot=({count,corner}:{count?:number|null;corner?:boolean})=>count?<i className="news-dot" data-corner={corner||undefined} aria-hidden="true"/>:null;
