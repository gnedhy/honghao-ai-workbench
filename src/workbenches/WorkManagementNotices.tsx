// 工作安排右上角的「通知」：哪些改动发企业微信，全公司一套，只有系统管理员能看到。改了就存。
import {useState} from 'react';
import {Bell} from 'lucide-react';
import {fetchWorkNotices,saveWorkNotices,type WorkNoticeSettings} from '../api';
import {Switch} from '../components/Switch';
import {toast} from '../components/Toaster';
import {useHeaderPanel} from './workManagementPanel';

const KINDS=[['submitted','提交验收','发给验收人'],['withdrawn','撤回验收','发给验收人'],['result','验收结果','通过或退回，发给负责人'],['assigned','指派任务','发给新的负责人'],['reminded','提醒','上级点「提醒」，发给负责人']] as const;

export function WorkManagementNotices({onSaved}:{onSaved:()=>void}) {
 const {open,setOpen,box}=useHeaderPanel(),[state,setState]=useState<WorkNoticeSettings|null>(null),[error,setError]=useState(''),[saving,setSaving]=useState('');
 const show=()=>{setOpen(!open);if(!open){setError('');fetchWorkNotices().then(setState).catch((reason:Error)=>setError(reason.message));}};
 const flip=async(kind:typeof KINDS[number][0])=>{setSaving(kind);try {setState(await saveWorkNotices({[kind]:!state!.enabled[kind]}));onSaved();} catch(reason) {toast('没有保存：'+(reason as Error).message,{tone:'error'});} finally {setSaving('');}};
 return <div ref={box} className="wmr-timer">
  <button type="button" className="wmr-timer-text" aria-haspopup="dialog" aria-expanded={open} onClick={show}><Bell size={16} strokeWidth={1.75} aria-hidden="true"/>通知</button>
  {open&&<div role="dialog" aria-label="企业微信通知" className="wmr-timer-panel">
   {error?<p role="alert">没有读取成功：{error}</p>:KINDS.map(([kind,title,who])=><div key={kind}><span><strong>{title}</strong><p>{who}</p></span>
    <Switch aria-label={title} aria-checked={state?.enabled[kind]??false} busy={saving===kind} disabled={!state?.available||saving!==''} onClick={()=>void flip(kind)}/></div>)}
   {state&&!state.available&&<p>还没有配置企业微信，现在不会发送。</p>}</div>}
 </div>;
}
