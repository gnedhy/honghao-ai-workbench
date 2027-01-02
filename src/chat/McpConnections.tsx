import {useEffect,useRef,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {Blank} from '../components/Blank';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {PluginIcon} from '../components/PluginIcon';
import {PageFind} from '../components/PageFind';
import {Plug,RotateCw,Search} from '../icons';
import {pollVisible} from '../pollVisible';
import {Marked} from './Marked';
import {Fold} from './SkillPane';
import {Ask,Dot} from './LinkParts';
import {LINK_TELL,linkName,toolText,toolTrouble,type LinkState} from './linkState';
import {WecomLink} from './WecomLink';
import {momentText} from './fileFacts';

type Connection={
  name:string;description:string;state:LinkState;checked_at:string;message:string;version?:string;tools?:string[];
  tool_checks?:{name:string;status:string;reason?:string}[];
  steps:{label:string;status:string;detail?:string;ms?:number}[];
};
const STEPS:Record<string,string>={建立连接:'连上系统',服务心跳:'有回应',读取工具清单:'读到能查的内容',只读调用:'试着查一次'};
const ago=(value:string)=>{const past=Date.now()-new Date(value).getTime();return past<60000?'刚刚':past<3600000?`${Math.floor(past/60000)} 分钟前`:`${momentText(value)} `;};
const broken=(row:Connection)=>row.tool_checks?.filter(tool=>tool.reason||/异常/.test(tool.status)).length??0;
function tell(row:Connection){
  if(row.state==='connected')return '能查，都正常。';
  if(row.state==='unavailable')return '现在连不上，暂时查不到里面的内容。';
  if(row.state==='unconfigured')return '等管理员在服务器上配置好就能用。';
  const count=broken(row),total=row.tool_checks?.length??0;
  return !total?'连上了，但没读到能查的内容。':count?`大部分能查，有 ${count} 项暂时查不了。`:'连上了，但检测没有全部通过。';
}

/** 连接器：状态是真的去测出来的。管理员每次都测；其他人平时看最近一次的结果，点「重新检测」才测。 */
export default function McpConnections({owner,admin,move,onAsk}:{owner:string;admin:boolean;move:number;onAsk?:(text:string)=>void}) {
  const [rows,setRows]=useState<Connection[]|null>(null),[failed,setFailed]=useState(false),[checking,setChecking]=useState(''),[query,setQuery]=useState(''),[reading,setReading]=useState<string|null>(null),[,tick]=useState(0);
  const run=useRef<(service?:string,manual?:boolean)=>void>(()=>{});
  useEffect(()=>{
    const stop=new AbortController();let busy=false,next:(()=>void)|null=null;
    async function check(service?:string,manual=false){
      if(document.hidden)return;
      if(busy){if(manual)next=()=>void check(service,true);if(manual)setChecking(service||'*');return;}
      busy=true;if(manual)setChecking(service||'*');
      try{
        const ask=new URLSearchParams();if(service)ask.set('service',service);if(!admin)ask.set('detail','true');if(!admin&&manual)ask.set('refresh','true');
        const found=await fetchJson<Connection[]>((admin?'/api/admin/mcp-connections?':'/api/mcp-connections?')+ask,{headers:workspaceHeaders(owner),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(16000)]),cache:'no-store'});
        if(!stop.signal.aborted){setFailed(false);setRows(all=>service&&all?all.map(row=>row.name===service?found[0]:row):found);}
      }catch{if(!stop.signal.aborted){setFailed(true);setRows(null);setReading(null);}}
      finally{busy=false;if(!stop.signal.aborted){tick(n=>n+1);const more=next;next=null;if(more)more();else setChecking('');}}
    }
    run.current=(service,manual)=>void check(service,manual);
    pollVisible(()=>void check(),60000,stop.signal);
    return()=>stop.abort();
  },[owner,admin]);
  const find=query.trim(),word=find.toLowerCase(),shown=rows?.filter(row=>(linkName(row.name)+' '+row.name+' '+row.description).toLowerCase().includes(word)),wecom='企业微信 wecom 日程 会议 待办 文档 邮件'.includes(word),last=rows?.reduce((at,row)=>row.checked_at>at?row.checked_at:at,'');
  const state=(row:Connection)=>checking==='*'||checking===row.name?'checking' as const:row.state;
  const detail=rows?.find(row=>row.name===reading),wrong=detail?.steps.find(step=>step.status==='失败')?.label;
  const redo=()=>{setFailed(false);run.current(undefined,true);};
  return <>
    <div className="library-body" data-by={move}>
      {failed?<div className="library-box"><Blank icon={<Search size={24}/>} title="连接状态没有读出来" action={<button type="button" onClick={redo}>再试一次</button>}>可能是网断了，连上后再试一次</Blank></div>
        :!rows||!shown?<div className="library-wait" role="status" aria-label="正在检测连接"><i className="is-list"/></div>
        :!shown.length&&!wecom?<div className="library-box"><Blank icon={<Search size={24}/>} title={`没有找到「${find}」`}>换个词试试</Blank></div>
        :<>
          {(shown.length>0||!find)&&<section className="library-group"><h3>MCP</h3>
            {shown.length?<div className="link-cards">{shown.map(row=>{const now=state(row),off=row.state==='unavailable'||row.state==='unconfigured',about=LINK_TELL[row.name];return <article key={row.name} className="link-card">
              <div className="link-card__head"><PluginIcon name={linkName(row.name)} kind="link" size={52}/>{/* ds-allow: 卡片图标照定稿 */}<div><button type="button" className="link-card__open" onClick={()=>setReading(row.name)}><Marked text={linkName(row.name)} find={find}/></button><p>{row.state==='unavailable'?'现在查不了，过一会儿再试':row.state==='unconfigured'?'等管理员配置好就能用':about?.can??row.description}</p></div><Dot state={now}/></div>
              {about&&onAsk&&<><h4>可以这样问</h4>{about.ask.map(text=><Ask key={text} text={text} onAsk={onAsk} disabled={off}/>)}</>}
            </article>;})}</div>:<div className="library-box"><Blank icon={<Plug size={24}/>} title="还没有接入">接入后，AI 就能使用这些应用和系统</Blank></div>}</section>}
          {wecom&&<section className="library-group"><h3>CLI</h3><WecomLink owner={owner} onAsk={onAsk}/></section>}
          {shown.length>0&&<p className="link-foot" aria-live="polite">{checking?'正在检测':`${last?ago(last):'刚刚'}检测过`}<button type="button" className="icon-button" aria-label="重新检测" title="重新检测" disabled={!!checking} onClick={redo}>{checking?<i className="pane-spin"/>:<RotateCw size={18}/>}</button></p>}
        </>}
    </div>
    <PageFind placeholder="搜连接器" value={query} onChange={setQuery}/>
    {detail&&<DialogPane label={linkName(detail.name)} className="plugin-pane" onClose={()=>setReading(null)} header={close=><><PluginIcon name={linkName(detail.name)} kind="link"/><b>{linkName(detail.name)}</b>{linkName(detail.name)!==detail.name&&<em>{detail.name}</em>}<span className="pane__gap"/><PaneClose onClick={close}/></>}>
      <div className="pane__body plugin-pane__body" tabIndex={-1}>
        <div className="plugin-sum is-in"><p><Dot state={state(detail)}/>{state(detail)!=='checking'&&<span>{ago(detail.checked_at)}检测过</span>}</p><button type="button" className="pane-act" disabled={!!checking} onClick={()=>run.current(detail.name,true)}>{state(detail)==='checking'?'检测中':'再测一次'}</button></div>
        <p className="plugin-about">{state(detail)==='checking'?'正在检测。':tell(detail)}</p>
        {!!detail.tool_checks?.length&&<><h4>能查什么</h4><ul className="plugin-tools">{detail.tool_checks.map(tool=>{const off=!!tool.reason||/异常/.test(tool.status),[name,about]=toolText(tool.name);return <li key={tool.name}><span><b title={tool.name}>{name}</b>{(off||about)&&<small title={off?tool.reason:undefined}>{off?toolTrouble(tool.reason):about}</small>}</span>{off&&<span className="plugin-dot" data-state="degraded"><i/>查不了</span>}</li>;})}</ul></>}
        {state(detail)!=='checking'&&detail.steps.length>0&&<Fold key={wrong} text="检测经过" open={!!wrong}><ol className="plugin-steps">{detail.steps.map((step,index)=><li key={step.label} data-bad={step.status==='失败'||undefined}><span>{STEPS[step.label]??step.label}{step.detail&&index===2&&<small>{step.detail.replace('个工具','样').replace('参数定义异常','写法不对')}</small>}</span><em>{step.status==='失败'?'没通过':step.status==='通过'?`${step.ms??0} 毫秒`:'没走到'}</em></li>)}</ol></Fold>}
      </div>
    </DialogPane>}
  </>;
}
