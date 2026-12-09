import {useEffect,useState} from 'react';
import {fetchJson} from '../api';
import {PageState, WorkbenchLoading} from '../components/WorkbenchLayout';

const titles = {procurement:'采购台账',research:'研发工作台',sales:'销售工作台',crm:'CRM',mes:'MES'};
type Snapshot = {
  scopes:(keyof typeof titles)[];
  checks:Partial<Record<'crm'|'mes',{state:string;checked_at:string}>>;
  last_run: {id:string;instructions:'project'|'personal'|null;tokens:number|null;unsettled:boolean}|null;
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
  return <dl className="conversation-status-facts">
    <dt>当前授权数据源</dt><dd>{status.scopes.map(scope=>titles[scope]).join('、')||'暂无'}</dd>
    {status.scopes.filter(scope=>scope==='crm'||scope==='mes').map(scope=>{
      const check=status.checks[scope as 'crm'|'mes'];
      return <div key={scope}><dt>{titles[scope]} 最近检测</dt><dd>{check?`${check.state==='connected'?'通过':'未通过'} · ${new Date(check.checked_at).toLocaleString('zh-CN',{hour12:false})}`:'暂无检测记录'}</dd></div>;
    })}
    {run&&<><dt>最近一轮指令</dt><dd>{run.instructions==='project'?'项目指令':run.instructions==='personal'?'个人指令':'无已记录的指令'}</dd>
    <dt>最近一轮用量</dt><dd>{run.tokens===null?(run.unsettled?'待核算':'暂无回执'):`${Number(run.tokens).toLocaleString()} Token${run.unsettled?' · 部分待核算':''}`}</dd></>}
  </dl>;
}
