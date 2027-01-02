import type {ReactNode} from 'react';
import base from '../../design-system/assets/brand/dazi-brick-base.svg';
import './brickScene.css';

const top=new URL('../../design-system/assets/brand/dazi-brick-glass.webp',import.meta.url).href;
const STUDS=[[512,288.5],[642,363.5],[382,363.5],[512,438.5]];

/** 品牌手册里的那块积木，开场页和登录页共用。底板由放它的地方给；大小和位置用 --brick、--x、--y 定 */
export function BrickScene({children,beat,lifted}:{/** 底板 */children:ReactNode;/** 每变一次，上面那块提一下再扣回去 */beat?:number;/** 上面那块先提着 */lifted?:boolean}) {
  return <div className="brick-scene" aria-hidden="true">
    {children}
    <img src={base} alt=""/>
    <svg className="brick-scene__empty" viewBox="142 139.3 740 814.4"><path d="M512 246.5 772 396.5V539L512 689 252 539V396.5ZM252 396.5 512 546.5 772 396.5M512 546.5V689"/>{STUDS.map(([x,y])=><ellipse key={`${x}:${y}`} cx={x} cy={y} rx="55" ry="32"/>)}</svg>
    <span className="brick-scene__lift" data-on={lifted||undefined}><img src={top} alt="" data-beat={beat?beat%2:undefined}/></span>
  </div>;
}
