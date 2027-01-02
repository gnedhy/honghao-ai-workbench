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
  /** 没发出去、输入框里也没有的那句话（直接发的，或发出后又接着写了别的） */
  const [stuck,setStuck]=useState('');
  const pending=useRef<{request:Submission;original:string|null}|null>(null);
  const running=useRef(false);
  const live=useRef(true);
  const current=useRef(binding);current.current=binding;
  const previous=useRef(binding);
  useEffect(()=>{if(previous.current!==binding){
    previous.current=binding;
    if(!request.conversationId||acceptedConversation.current!==request.conversationId)write(initialValue);
    acceptedConversation.current=null;setSending(null);setError('');setUnknown(false);setStuck('');pending.current=null;
  }},[binding,request.conversationId,initialValue]);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  // 去别的页不用问，写了一半的会留着（见 keptDraft.ts）；刷新或关掉页面才会丢，那时提醒
  const unsent=Boolean(value.trim())||Boolean(files?.dirty);
  useEffect(()=>{
    if(!unsent)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
  },[unsent]);
  const leave=useUnsavedChanges(unknown,busy||Boolean(files?.busy),'离开以后，这句话不会保留。已经发出去的还在。','workbench-before-leave',{title:'这句还没发出去，要离开吗？',confirm:'不要了',cancel:'留在这里'});
  // direct：直接发送这段文字（例如点“猜你想问”），输入框里的草稿保持不动
  const submit=async(onStored:(sent:Submission,unchanged:boolean)=>void,direct?:string,mode=request.executionMode,withFiles=false)=>{
    if(running.current||files?.busy||files?.pending||(!pending.current&&!(direct??value).trim())||(direct&&pending.current))return;
    running.current=true;setBusy(true);setError('');
    const target=binding;
    if(!pending.current){
      pending.current={request:{...request,executionMode:mode,...(direct?{content:direct.trim(),fileIds:withFiles?request.fileIds:[],skillIds:[]}:{content:(expand?expand(value):value).trim()}),key:createClientId()},original:direct?null:value};
      edited.current=Boolean(direct);
    }
    const {request:snapshot,original}=pending.current;
    if(!edited.current)write('');
    setStuck('');setSending({binding,content:snapshot.content});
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
      if(status&&status<500){pending.current=null;setUnknown(false);setError(edited.current?`没有发出去，刚才那句是：${snapshot.content}`:'没有发出去，写的字还在，再发一次就行');}
      else{setUnknown(true);setStuck(edited.current?snapshot.content:'');setError(status?'系统这会儿没有收下，这句还没发出去，不会重复发':'网不好，这句还没发出去，不会重复发');}
    }finally{running.current=false;if(live.current){setSending(null);setBusy(false);}}
  };
  return {value,outgoing,stuck,setValue,busy,error,unknown,submit,confirmation:leave.confirmation};
}
