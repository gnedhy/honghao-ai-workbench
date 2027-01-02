import {onDemand} from '../components/onDemand';
import {useCompanion} from './companion';
import type {PalMood} from './Pal';

// 画和动作单独下载；没下载到就不出现，不影响这一页
const Pal=onDemand(()=>import('./Pal').then(module=>module.Pal,()=>(()=>null) as unknown as typeof import('./Pal')['Pal']));

/** 主页以外露一下头：空页面、AI 做好了、断网。聊天里不出现。站在外面那一块的上沿。 */
export function Perch({mood='',on=true}:{mood?:PalMood;on?:boolean}) {
  const who=useCompanion();
  return who&&<span className="perch" data-who={who}><Pal who={who} mood={mood} on={on}/></span>;
}
