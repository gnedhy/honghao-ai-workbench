// 一项成果在各处的样子：大数字、谁做的、案例卡片、类型背景上的封面。
import type {ReactNode} from 'react';
import {UserAvatar} from '../components/UserAvatar';
import {ArrowRight} from '../icons';
import {Art} from './airesultsArt';
import type {Case} from './airesultsData';
import {cx,oneLine,peopleOf,Tag} from './airesultsKit';
import './airesultsCases.css';

/** 「120 → 20 分钟」拆成数字和单位；不是数字的原样写。 */
const PAIR=/^(\D*?)([\d.,]+|半)\s*(.*)$/;
export const figureText=(c:Case)=>{const cover=c.playbook?.cover;return cover?.fig?[cover.fig,cover.unit].filter(Boolean).join(' '):'';};
export function Figure({text,note}:{text:string;note?:string}){
 if(!text)return null;
 const sides=text.split(/\s*(?:→|->|－>)\s*/).map(part=>part.trim().match(PAIR)),[a,b]=sides;
 const tail=note&&<small>{note}</small>;
 if(sides.length===2&&a&&b){const unit=b[3]||a[3];return <strong className="aw-fig">{a[1]&&<small>{a[1]}</small>}<s>{a[2]}{a[3]&&a[3]!==unit&&<small>{a[3]}</small>}</s><ArrowRight size={18}/>{b[2]}<small>{[unit,note].filter(Boolean).join('，')}</small></strong>;}
 if(sides.length===1&&a&&a[3].length<8)return <strong className="aw-fig">{a[1]&&<small>{a[1]}</small>}{a[2]}<small>{[a[3],note].filter(Boolean).join('，')}</small></strong>;
 return <strong className="aw-fig is-text">{text}{tail}</strong>;
}
/** 一句话说清现在怎么做。 */
export const nowOf=(c:Case)=>oneLine(c.playbook?.cover?.change||c.after||c.why);

export function Who({c,end}:{c:Case;end?:ReactNode}){
 return <small className="aw-who"><UserAvatar className="aw-face" user={{id:c.id,display_name:peopleOf(c.owner)[0]??c.owner,avatar_id:c.ownerAvatar}}/><span>{[c.owner,c.dept].filter(Boolean).join(' · ')}</span>{end&&<em className="aw-num">{end}</em>}</small>;
}
/** 按类型看、搜索和有分享 PPT 时用的小卡片。 */
export const CaseCard=({c,onOpen}:{c:Case;onOpen:(c:Case)=>void})=><button type="button" className="aw-box aw-mini" onClick={()=>onOpen(c)}><b><span>{c.name}</span><Tag tier={c.tier} rec={c.rec}/></b><p>{nowOf(c)}</p><Who c={c} end={figureText(c)}/></button>;

/** 类型背景上的一块：弹窗最上面、按类型看时的标题。 */
export const Scene=({kind,className,children}:{kind:string;className?:string;children:ReactNode})=><div className={cx('aw-scene',className)}><Art kind={kind}/>{children}</div>;

/** 最后半句画一道黄：现在到底变成了什么样。 */
function Now({text}:{text:string}){
 const at=text.lastIndexOf('，'),tail=text.slice(at+1);
 return <p>{text.slice(0,at+1)}<mark data-short={tail.length<=12||undefined}>{tail}</mark></p>;
}
/** 获奖卡：概览那一排和揭晓的名单共用。 */
export function WinCard({c,mine,onOpen}:{c:Case;/** 我自己的成果 */mine?:boolean;onOpen:(c:Case)=>void}){
 return <button type="button" className="aw-win" onClick={()=>onOpen(c)}><span className="aw-scene"><Art kind={c.mainKind}/><span><Tag tier={c.tier}/>{c.rec&&<Tag tier={null} rec/>}{mine&&<span className="aw-g">你的成果</span>}</span><small>原来，{oneLine(c.playbook?.cover?.pain||c.before).split(/[，。]/)[0]}</small><Now text={nowOf(c)}/></span><span><b>{c.name}</b><Who c={c} end={figureText(c)}/></span></button>;
}
