import {ChevronRight} from '../icons';
import {linkState,type LinkState} from './linkState';

export const Dot=({state,text}:{state:LinkState|'checking';text?:string})=>state==='checking'?<span className="plugin-dot"><i className="pane-spin"/>检测中</span>:<span className="plugin-dot" data-state={state}><i/>{text??linkState[state]}</span>;
/** 一句现成的话：点了就开一个新聊天，话已经写在输入框里 */
export const Ask=({text,onAsk,tile=false,disabled=false}:{text:string;onAsk:(text:string)=>void;tile?:boolean;disabled?:boolean})=><button type="button" className={tile?'say-tile':'say-line'} disabled={disabled} onClick={()=>onAsk(text)}><span>{text}</span><ChevronRight size={16}/></button>;
