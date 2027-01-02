import {useEffect,useState} from 'react';
import {fetchWorkNotices,saveWorkNotices,type WorkNoticeSettings} from '../api';
import {Dialog} from './frame';
import {reasonOf,sayBad} from './stack';
import {Toggle} from './ui';

const KINDS=[['submitted','提交验收','发给验收人'],['withdrawn','撤回验收','发给验收人'],['result','验收结果','通过或退回，发给负责人'],['assigned','指派任务','发给新的负责人'],['reminded','提醒','上级点「提醒」，发给负责人']] as const;

/** 团队工作的哪些改动发企业微信，全公司一套。没启用团队工作时读不到，入口就不出现。 */
export function useWorkNotices() {
  const [state,setState]=useState<WorkNoticeSettings|null>(null),[saving,setSaving]=useState('');
  useEffect(()=>{let live=true;void fetchWorkNotices().then(value=>{if(live)setState(value);}).catch(()=>{});return()=>{live=false;};},[]);
  const flip=async(kind:typeof KINDS[number][0])=>{if(!state)return;setSaving(kind);try{setState(await saveWorkNotices({[kind]:!state.enabled[kind]}));}catch(reason){sayBad(reasonOf(reason,'未能保存，请重试'));}finally{setSaving('');}};
  return {state,saving,flip};
}
export const WorkNoticesDialog=({state,saving,flip,onClose}:ReturnType<typeof useWorkNotices>&{onClose:()=>void})=>state&&<Dialog title="团队工作通知" width={400} onClose={onClose} acts={<button type="button" className="sx-btn" onClick={onClose}>关闭</button>}
  note={state.available?'任务发生以下变化时，通过企业微信通知对方。全公司统一设置，立即生效。':'尚未接入企业微信，目前不会发送。'}>
  <div className="pe-rows">{KINDS.map(([kind,title,note])=><div key={kind}><p>{title}<small>{note}</small></p><Toggle label={title} on={state.enabled[kind]} busy={saving===kind} disabled={!state.available||saving!==''} onChange={()=>void flip(kind)}/></div>)}</div></Dialog>;
