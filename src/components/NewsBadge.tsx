import type {CSSProperties} from 'react';
import {newsText} from './newsText';
import './NewsBadge.css';

// 「有新回复」角标：红色只表示有新消息。样式和动效见 docs/components.md。
const digits=(count:number)=>count>99?'99+':String(count);
type Size={size?:'lg';/** 压在卡片、标签边上时外面留一圈底色。 */ring?:boolean;className?:string;label?:string};

/** 一直显示数字的角标：20px，首页卡片用 24px。 */
export function NewsBadge({count,size,ring,className='',label=newsText(count)}:Size&{count:number}){
  return count>0?<span className={'news-badge '+className} data-size={size} data-ring={ring||undefined} role="img" aria-label={label}><b aria-hidden="true">{digits(count)}</b></span>:null;
}

/** 侧栏用：平时是名字后面垂直居中的小点，所在按钮悬停或键盘聚焦时放大成数字。说明写在按钮的 aria-description 里。corner：压在图标或按钮的右上角。 */
export function NewsDot({count,corner}:{count?:number|null;corner?:boolean}){
  return count?<span className="news-dot" data-corner={corner||undefined} data-wide={count>9||undefined} style={{'--n':digits(count).length} as CSSProperties} aria-hidden="true"><i><b>{digits(count)}</b></i></span>:null;
}
