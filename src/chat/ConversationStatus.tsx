import {useEffect,useState} from 'react';
import {Database, History, Plug} from 'lucide-react';
import {PropertyRow} from '../components/ContextSidebar';
import {fetchJson, type ConversationExecution} from '../api';
import {PageState, WorkbenchLoading} from '../components/WorkbenchLayout';

const titles = {procurement:'采购台账',research:'研发工作台',sales:'销售工作台',crm:'CRM',mes:'MES'};
type Snapshot = {
  scopes:(keyof typeof titles)[];
  referenced_scopes:(keyof typeof titles)[];
  checks:Partial<Record<'crm'|'mes',{state:string;checked_at:string}>>;
  last_run: {id:string;instructions:'project'|'personal'|null;tokens:number|null;unsettled:boolean;context_usage?:ConversationExecution['context_usage']}|null;
};

export function ConversationStatus({conversation,revision}:{conversation:string;revision?:string}) {
  const [status,setStatus]=useState<Snapshot|null>(null);
  const [error,setError]=useState(false);
  const [reload,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const refresh=()=>setRevision(value=>value+1);
    setStatus(null); setError(false);
    fetchJson<Snapshot>(`/api/conversations/${encodeURIComponent(conversation)}/status`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setStatus(value)})
      .catch(()=>{if(!controller.signal.aborted)setError(true)});
    window.addEventListener('focus',refresh);
    return ()=>{controller.abort();window.removeEventListener('focus',refresh)};
  },[conversation,revision,reload]);
  if(error)return <PageState error onRetry={()=>setRevision(value=>value+1)}>会话状态暂不可读</PageState>;
  if(!status)return <WorkbenchLoading compact title="正在读取会话状态…"/>;
  const run=status.last_run;
  const connections=status.scopes.filter((scope): scope is 'crm'|'mes'=>scope==='crm'||scope==='mes');
  const checks=connections.every(scope=>!status.checks[scope])
    ? connections.map(scope=>titles[scope]).join('、')+' · 暂无检测记录'
    : connections.map(scope=>{
        const check=status.checks[scope];
        const result=check?`${check.state==='connected'?'通过':'未通过'} · ${new Date(check.checked_at).toLocaleString('zh-CN',{hour12:false})}`:'暂无检测记录';
        return `${titles[scope]} · ${result}`;
      }).join('\n');
  const context=run?.context_usage;
  const round=run&&[
    run.instructions==='project'?'项目指令':run.instructions==='personal'?'个人指令':'无已记录的指令',
    run.tokens===null?(run.unsettled?'用量待核算':'暂无用量回执'):`用量　${run.tokens.toLocaleString()} Token${run.unsettled?' · 部分待核算':''}`,
  ].join('\n');
  const percent=context && context.window_tokens>0 ? Math.min(100,100*context.used_tokens/context.window_tokens) : null;
  return <>
    <PropertyRow icon={Database} label="会话数据源" value={status.scopes.length ? undefined : '暂无授权数据源'}>
      {status.scopes.length > 0 && <ul className="conversation-sources" aria-label="本会话的授权数据源">
        {status.scopes.map(scope => {
          const used = status.referenced_scopes?.includes(scope);
          return <li key={scope}><span>{titles[scope]}</span><small data-used={used}>{used ? '已引用' : used === false ? '未引用' : '状态未知'}</small></li>;
        })}
      </ul>}
    </PropertyRow>
    {connections.length>0&&<PropertyRow icon={Plug} label="连接检测" value={checks} multiline/>}
    {round&&<PropertyRow className="conversation-round" icon={History} label="最近一轮" value={round} multiline>
      {context && percent!==null && <details className="context-usage-detail">
        <summary title="查看上下文用量明细"><span>上下文</span><meter aria-label="上下文占用" min={0} max={100} value={percent}/><span>{Number(percent.toFixed(1))}%</span></summary>
        <small>已用 {context.used_tokens.toLocaleString()} / {context.window_tokens.toLocaleString()} Token</small>
      </details>}
    </PropertyRow>}
  </>;
}
