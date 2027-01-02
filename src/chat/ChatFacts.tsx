import {useEffect,useState} from 'react';
import {fetchJson,workspaceHeaders,type ConversationExecution} from '../api';
import {PopPanel} from '../components/PopPanel';
import {taskLabel,taskTitle} from '../taskPresentation';
import type {ConversationMessage,TaskItem} from '../types';
import type {Evidence} from './AnswerEvidence';
import type {AnswerSourceCache} from './useAnswerSourceCache';
import {linkName,linkState as states} from './linkState';

export type Scope=Evidence['sources'][number]['scope'];
const NAMES:Record<Scope,string>={crm:'客户管理',mes:'生产系统',airesults:'AI成果共享',workmanagement:'团队工作'};
type Connection={name:string;state:keyof typeof states};
type LastRun={instructions:'both'|'project'|'personal'|null;tokens:number|null;unsettled:boolean}|null;
const READING='正在读取…',FAILED='没有读出来';
/** 资料和用量：这段聊天用过什么、能查什么、照着谁的要求、用了多少。 */
export function ChatFacts({anchor,onClose,sourceCache,messages,ready,scopes,mcp,task,project,context,percent,conversation,owner}:{
  anchor:()=>Element|null;onClose:()=>void;sourceCache:AnswerSourceCache;messages:ConversationMessage[];ready:boolean;scopes:Scope[];mcp:boolean;task:TaskItem|null;
  project?:string;context:ConversationExecution['context_usage'];percent:number;conversation:string;owner:string;
}){
  const ids=JSON.stringify(messages.filter(row=>row.role==='assistant'&&row.business_evidence).map(row=>row.id));
  const [used,setUsed]=useState<Set<Scope>|'failed'|null>(null),[links,setLinks]=useState<Connection[]|'failed'|null>(null),[run,setRun]=useState<LastRun|'failed'|undefined>();
  useEffect(()=>{
    if(!ready||!scopes.length)return;const stop=new AbortController();
    void sourceCache.summarize(JSON.parse(ids),stop.signal).then(found=>{if(!stop.signal.aborted)setUsed(found.failed?'failed':found.scopes);});
    return()=>stop.abort();
  },[ids,ready,sourceCache,scopes.length]);
  useEffect(()=>{
    const stop=new AbortController(),headers=workspaceHeaders(owner);
    if(mcp)fetchJson<Connection[]>('/api/mcp-connections?status=true',{signal:stop.signal,headers}).then(setLinks,()=>{if(!stop.signal.aborted)setLinks('failed');});
    fetchJson<{last_run:LastRun}>(`/api/conversations/${encodeURIComponent(conversation)}/status`,{signal:stop.signal,headers}).then(value=>setRun(value.last_run),()=>{if(!stop.signal.aborted)setRun('failed');});
    return()=>stop.abort();
  },[conversation,owner,mcp]);
  const tokens=run&&run!=='failed'?run.tokens===null?(run.unsettled?'还在核算':'没有记录'):`${Number(run.tokens).toLocaleString('zh-CN')} Token${run.unsettled?'，还有一部分在核算':''}`:run==='failed'?FAILED:run===null?'还没有用过':READING;
  const rows:[string,string][]=[
    ['用过的资料',!scopes.length?'没有可以查的':used==='failed'?FAILED:!used?READING:scopes.filter(scope=>used.has(scope)).map(scope=>NAMES[scope]).join('、')||'还没有'],
    ['能查的系统',[...scopes.filter(scope=>!Array.isArray(links)||!links.some(row=>linkName(row.name)===NAMES[scope])).map(scope=>NAMES[scope]),...(Array.isArray(links)?links.map(row=>row.state==='connected'?linkName(row.name):`${linkName(row.name)}（${states[row.state]}）`):[])].join('、')+(mcp&&links==='failed'?'，连接状态没有读出来':'')||'没有打开的'],
    ['照着谁的要求',run==='failed'?FAILED:run===undefined?READING:run?.instructions==='both'?'我的习惯，和项目说明':run?.instructions==='project'?'项目说明':run?.instructions==='personal'?'我的习惯':'没有特别的要求'],
    ...(project?[['在哪个项目',project] as [string,string]]:[]),
    ...(task?[['正在做的事',`${taskTitle(task)}（${taskLabel(task)}）`] as [string,string]]:[]),
    ['最近一次用量',tokens],
    ...(context&&context.window_tokens>0?[['这段聊天的长度',`${percent}%`] as [string,string]]:[]),
  ];
  return <PopPanel label="资料和用量" anchor={anchor} align="r" width={340} onClose={onClose}>
    <dl>{rows.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    {context&&context.window_tokens>0&&<><span className="pop-panel__meter" role="img" aria-label={`用了 ${percent}%`}><i style={{width:`${percent}%`}}/></span>
      <p>{percent>=80?'快满了，满了会自动把前面的内容整理成摘要':'到 100% 时，会自动把前面的内容整理成摘要'}</p></>}
  </PopPanel>;
}
