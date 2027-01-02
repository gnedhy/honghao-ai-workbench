import type {ConversationMessage} from '../types';
import {messageText} from './messagePresentation';
import {splitQuote} from './quoted';

/** 电脑上左边的目录：每一问一道短线，指上去列出来，点了跳过去。三问以上才有。 */
export function ConversationMap({inputs,current,onJump}:{inputs:ConversationMessage[];current:string|null;onJump:(id:string)=>void}){
  if(inputs.length<3)return null;
  const at=current??inputs.at(-1)!.id;
  return <nav className="conversation-map" aria-label="这段聊天问过的">
    <div className="conversation-map__ticks" aria-hidden="true">{inputs.slice(-24).map(row=><i key={row.id} data-on={row.id===at||undefined}/>)}</div>
    <div className="conversation-map__list">{inputs.map(row=><button type="button" key={row.id} aria-current={row.id===at||undefined} onClick={()=>onJump(row.id)}>{splitQuote(messageText(row)).text}</button>)}</div>
  </nav>;
}
