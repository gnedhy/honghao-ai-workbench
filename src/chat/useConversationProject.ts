import {useEffect, useRef, useState} from 'react';
import {updateConversation} from '../api';
import {useUnsavedChanges} from '../components/Interaction';
import type {Conversation} from '../types';

export function useConversationProject(onSaved: (value: Conversation) => void, read: (signal:AbortSignal)=>Promise<Conversation[]|undefined>, onAccessLost: (error:unknown)=>boolean, owner:string, selectedId:string|null) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lifetime=useRef<AbortController|null>(null);
  const running=useRef(false);
  const target=useRef<string|null>(null);
  const operation=useRef(Promise.resolve(true));
  useUnsavedChanges(false,busy,'项目关联正在保存，请稍后再离开。','workbench-before-leave');
  useEffect(()=>{const controller=new AbortController();lifetime.current=controller;return()=>controller.abort();},[]);
  const live=()=>Boolean(lifetime.current&&!lifetime.current.signal.aborted);
  const reconcile=async(notice:string)=>{
    let confirmed=false;
    try {
      confirmed=Boolean(await read(lifetime.current!.signal));
    } catch(error) {if(live())onAccessLost(error);}
    if(live())setError(confirmed?notice:'项目关联结果尚未确认，请重新读取后再发送。');
    return confirmed;
  };
  const track=(pending:Promise<boolean>)=>{
    running.current=true;setBusy(true);
    operation.current=pending.finally(()=>{running.current=false;if(live())setBusy(false);});
    return operation.current;
  };
  const change=async(conversation: Conversation,projectId: string | null)=>{
    if (running.current) return false;
    target.current=conversation.id;setError('');
    const write=updateConversation(conversation,{project_id:projectId},owner).then(saved=>{
      if(live())onSaved(saved);
      return live();
    });
    await track(write.catch(error=>live()&&!onAccessLost(error)&&reconcile('已重新读取当前项目归属，请核对后继续。')));
    return write;
  };
  const retry=()=>{if(!running.current)void track(reconcile(''));};
  const selected=selectedId!==null&&target.current===selectedId;
  return {busy:selected&&busy,error:selected?error:'',change,retry,wait:async(id:string|null)=>{if(id!==null&&id===target.current&&!await operation.current)throw new Error('Project association is unconfirmed');}};
}
