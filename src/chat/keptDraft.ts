import {useEffect,useRef} from 'react';
import type {ExecutionMode} from '../types';
import type {Entry} from './WorkspaceFiles';

/** 输入框里选好的技能 */
export type PickedSkill={id:string;title:string};
/** 没发出去的字、文件、技能和引用，每个聊天、每一页各留各的；只在这次打开期间记着。 */
export interface KeptDraft {text:string;files:Entry[];skills?:PickedSkill[];quote?:string;mode?:ExecutionMode}
const kept=new Map<string,KeptDraft>();

/** now 给 null 表示正在发送，这时离开不留。reset 变化时输入框会被清空，也要放回来。 */
export function useKeptDraft(place:string,reset:string,now:KeptDraft|null,restore:(draft:KeptDraft)=>void){
  const latest=useRef(now),putBack=useRef(restore),fresh=useRef(false);putBack.current=restore;
  useEffect(()=>{
    const before=kept.get(place);if(before){latest.current=before;fresh.current=true;putBack.current(before);}
    return()=>{const draft=latest.current;if(draft&&(draft.text.trim()||draft.files.length||draft.skills?.length||draft.quote||(draft.mode??'default')!=='default'))kept.set(place,draft);else kept.delete(place);};
  },[place,reset]);
  // 放在后面：换地方时，上面先用换之前的内容存好；刚放回来的那一下界面还没更新，不拿旧的盖掉
  useEffect(()=>{if(fresh.current)fresh.current=false;else latest.current=now;});
}
