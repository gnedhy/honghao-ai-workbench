import {formatDateTime} from "../formatDateTime";
import {pollVisible} from '../pollVisible';
import {useEffect, useRef, useState} from 'react';
import {Check, ChevronRight, Circle, CircleAlert, LoaderCircle, PanelsTopLeft, UserRound} from 'lucide-react';
import {fetchJson, workspaceHeaders} from '../api';
import {Drawer} from '../components/Drawer';
import {PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {SearchField} from '../components/SearchField';

const states = {connected: '运行正常', degraded: '工具异常', unavailable: '连接异常', unconfigured: '待配置'};
type Connection = {
  name: string;
  description: string;
  state: keyof typeof states;
  checked_at: string;
  message: string;
  version?: string;
  tools?: string[];
  tool_checks?: {name: string; status: string; reason?: string}[];
  steps: {label: string; status: string; detail?: string; ms?: number}[];
};

function Status({text}: {text: string}) {
  const pending = ['待配置','未执行'].includes(text);
  const error = /异常|失败/.test(text);
  const Icon = text === '检测中' ? LoaderCircle : error ? CircleAlert : pending ? Circle : Check;
  return <span className="mcp-status" data-tone={error ? 'error' : pending || text === '检测中' || text === '定义通过' ? undefined : 'ok'}>
    <Icon className={Icon === LoaderCircle ? 'run-activity__spinner' : undefined} size={14} aria-hidden="true"/>{text}
  </span>;
}

export default function McpConnections({owner,admin}: {owner:string;admin:boolean}) {
  return admin?<McpDiagnostics owner={owner}/>:<ServiceDirectory owner={owner}/>;
}

function ServiceDirectory({owner}:{owner:string}){
  const [rows,setRows]=useState<{name:string;description:string}[]>([]);
  const [selected,setSelected]=useState('');
  const [content,setContent]=useState('');
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');setContent('');
    const request={signal:controller.signal,headers:workspaceHeaders(owner)};
    async function read(){
      try {
        if(selected){
          const result=await fetchJson<{content:string}>('/api/mcp-connections/'+selected+'/tables',request);
          if(!controller.signal.aborted)setContent(result.content);
        } else {
          const list=await fetchJson<typeof rows>('/api/mcp-connections',request);
          if(!controller.signal.aborted)setRows(list);
        }
      } catch(reason){
        if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'读取失败');
      } finally {if(!controller.signal.aborted)setLoading(false);}
    }
    void read();
    return ()=>controller.abort();
  },[owner,selected,attempt]);
  const state=error?<PageState error onRetry={()=>retry(n=>n+1)}>{error}</PageState>:loading?<WorkbenchLoading local title="正在读取连接…"/>:null;
  return <><header className="skills-header"><h2>MCP 服务</h2></header>
    {!selected&&state||<div className="plugin-connections">{rows.map(row=><button key={row.name} className="skills-row" onClick={()=>{setContent('');setError('');setLoading(true);setSelected(row.name);}}>
      <span className="skills-row-text"><strong>{row.name}</strong><small>{row.description}</small></span><ChevronRight size={16}/></button>)}</div>}
    {selected&&<Drawer title={selected+' 只读目录'} onClose={()=>setSelected('')}>{state||<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{content}</pre>}</Drawer>}
  </>;
}

function McpDiagnostics({owner}:{owner:string}) {
  const [rows, setRows] = useState<Connection[] | null>([]);
  const [loading, setLoading] = useState('*');

  const run = useRef<(service?: string) => void>(() => {});
  const [search, setSearch] = useState('');
  const [selected, setDetail] = useState<string | null>(null);
  const detail = rows?.find(row => row.name === selected);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function check(service?: string) {
      if (document.hidden || busy) return;
      busy = true;
      setLoading(service || '*');
      try {
        const data = await fetchJson<Connection[]>('/api/admin/mcp-connections' + (service ? '?service=' + encodeURIComponent(service) : ''), {
          headers: workspaceHeaders(owner), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]), cache: 'no-store',
        });
        if (!controller.signal.aborted) {
          setRows(previous => service && previous ? previous.map(row => row.name === service ? data[0] : row) : data);

        }
      } catch {
        if (!controller.signal.aborted) {
          setRows(null);
          setDetail(null);
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted) setLoading('');
      }
    }
    run.current = check;
    pollVisible(() => void check(), 60000, controller.signal);
    return () => controller.abort();
  }, [owner]);

  const query = search.trim().toLowerCase();
  const visible = rows?.filter(row => (row.name + ' ' + row.description).toLowerCase().includes(query));
  const refresh = () => run.current();
  const checking = (row: Connection) => loading === '*' || loading === row.name;
  const failed = detail?.steps.find(step => step.status === '失败')?.label;
  const failedRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (failed) failedRow.current?.scrollIntoView({block:'nearest'});
  }, [selected, failed]);
  return <>
    <header className="skills-header">
      <div className="skills-heading"><h2>MCP 连接</h2><p>页面打开时每分钟检测一次。</p></div>
      <div className="skills-toolbar">
        <SearchField className="catalog-search" label="搜索 MCP" placeholder="搜索连接名称或描述" type="search" value={search} onValue={setSearch}/>
        <button className="secondary-button" disabled={!!loading} onClick={refresh}>重新检测</button>
      </div>
    </header>
    {!rows ? <PageState error onRetry={refresh}>无法读取连接状态。</PageState>
      : loading && !rows.length ? <WorkbenchLoading local title="正在检测连接…"/>
      : !visible?.length ? <PageState>未找到匹配的连接。</PageState>
      : <div className="plugin-connections">{visible.map(row => {
          const Icon = row.name === 'CRM' ? UserRound : PanelsTopLeft;
          return <button className="skills-row" key={row.name} onClick={() => setDetail(row.name)}>
            <span className="skills-icon"><Icon size={20} aria-hidden="true"/></span>
            <span className="skills-row-text"><strong>{row.name}</strong><small>{row.description} · {formatDateTime(row.checked_at)}</small></span>
            <span className="plugin-prepare">{row.tools && row.tools.length + ' 个工具'}</span>
            <Status text={checking(row) ? '检测中' : states[row.state]}/>
            <ChevronRight size={16} aria-hidden="true"/>
          </button>;
        })}</div>}
    {detail && <Drawer title={detail.name + ' 连接详情'} className="skill-detail" onClose={() => setDetail(null)}>
      <div className="skills-heading"><div className="mcp-heading"><h2><Status text={checking(detail) ? '检测中' : states[detail.state]}/></h2>
          <button className="secondary-button" disabled={!!loading} onClick={() => run.current(detail.name)}>重新测试</button></div>
        <p>{detail.message}</p><p>上次检测 {formatDateTime(detail.checked_at)}</p>
      </div>
      <section className="skill-package mcp-tests">
        <details key={failed} open={!!failed}>
          <summary>连接测试<ChevronRight size={16} aria-hidden="true"/></summary>
          <ol>{detail.steps.map((step, index) => <li key={step.label} ref={failed === step.label ? failedRow : undefined} data-failed={step.status === '失败'}>
            <span>{step.label}{step.detail && <small>{index === 0 && 'MCP 协议版本 '}{step.detail}</small>}</span>
            <Status text={step.status}/><small>{step.ms !== undefined ? step.ms + ' ms' : '—'}</small>
          </li>)}</ol>
        </details>
      </section>
      {!!detail.tool_checks?.length && <section className="skill-package mcp-tools"><h3>工具检测 <small>{detail.tool_checks.length} 项</small></h3>
        <p className="skill-source">完成只读实测的工具标为「调用通过」。</p>
        <ul>{detail.tool_checks.map(tool => {
          const label = <><span>{tool.name}</span>{tool.reason && <ChevronRight size={14} aria-hidden="true"/>}<Status text={tool.status}/></>;
          return <li key={tool.name}>{tool.reason
            ? <details><summary>{label}</summary><p>{tool.reason}</p></details>
            : <div>{label}</div>}</li>;
        })}</ul>
      </section>}
    </Drawer>}
  </>;
}
