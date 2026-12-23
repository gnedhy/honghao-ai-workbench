import {useCallback,useEffect,useRef,useState} from 'react';
import {createClientId} from '../clientId';
import {useUnsavedChanges} from '../components/Interaction';
import type {Submission} from './useChatWorkspace';

export function useMessageDraft(binding:string,request:Omit<Submission,'content'|'key'>,accept:(value:Submission,stored:(id:string)=>void)=>Promise<unknown>,onAccessLost:(error:unknown)=>boolean,files?:{dirty:boolean;busy:boolean;pending:boolean},initialValue='',expand?:(value:string)=>string) {
  const [value,write]=useState(initialValue);
  const edited=useRef(false);
  const setValue=useCallback((text:string)=>{edited.current=true;write(text);},[]);
  const [sending,setSending]=useState<{binding:string;content:string}|null>(null);
  const outgoing=sending?.binding===binding?sending.content:null;
  const acceptedConversation=useRef<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [unknown,setUnknown]=useState(false);
  const pending=useRef<{request:Submission;original:string|null}|null>(null);
  const running=useRef(false);
  const live=useRef(true);
  const current=useRef(binding);current.current=binding;
  const previous=useRef(binding);
  useEffect(()=>{if(previous.current!==binding){
    previous.current=binding;
    if(!request.conversationId||acceptedConversation.current!==request.conversationId)write(initialValue);
    acceptedConversation.current=null;setSending(null);setError('');setUnknown(false);pending.current=null;
  }},[binding,request.conversationId,initialValue]);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const leave=useUnsavedChanges(Boolean(value.trim())&&value!==initialValue||unknown||Boolean(files?.dirty),busy||Boolean(files?.busy),'放弃当前草稿？已接收的消息会保留。','workbench-before-leave');
  // direct：直接发送这段文字（例如点“接着问”），输入框里的草稿保持不动
  const submit=async(onStored:(sent:Submission,unchanged:boolean)=>void,direct?:string,mode=request.executionMode)=>{
    if(running.current||files?.busy||files?.pending||(!pending.current&&!(direct??value).trim())||(direct&&pending.current))return;
    running.current=true;setBusy(true);setError('');
    const target=binding;
    if(!pending.current){
      pending.current={request:{...request,executionMode:mode,...(direct?{content:direct.trim(),fileIds:[],skillIds:[]}:{content:(expand?expand(value):value).trim()}),key:createClientId()},original:direct?null:value};
      edited.current=Boolean(direct);
    }
    const {request:snapshot,original}=pending.current;
    if(!edited.current)write('');
    setSending({binding,content:snapshot.content});
    try{
      await accept(snapshot,id=>{
        if(!live.current||current.current!==target)return;
        if(!snapshot.conversationId)acceptedConversation.current=id;
        setSending(null);setUnknown(false);pending.current=null;
        onStored(snapshot,!edited.current);
      });
    }catch(failure){
      if(!live.current||current.current!==target)return;
      if(onAccessLost(failure)){write('');pending.current=null;setUnknown(false);return;}
      if(!edited.current&&original!==null)write(original);
      const status=(failure as {status?:number}).status;
      if(status&&status<500){pending.current=null;setUnknown(false);setError('提交未被接受。'+(edited.current?'待重发原文：'+snapshot.content:'原文已恢复，请核对后重试。'));}
      else{setUnknown(true);setError('提交结果尚未确认，请重试原请求。');}
    }finally{running.current=false;if(live.current){setSending(null);setBusy(false);}}
  };
  return {value,outgoing,setValue,busy,error,unknown,submit,confirmation:leave.confirmation};
}
