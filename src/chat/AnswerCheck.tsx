import {useEffect,useState} from 'react';
import {fetchJson,workspaceJson} from '../api';
import MessageBody from './MessageBody';
import ReplyImage from './ReplyImage';
import {CopyButton} from './CopyButton';

type Check={problem:string;cause:string;suggestion:string};
/** 管理员处理反馈：上面是这条回答的图片，下面是问题说明，两样都能复制出去排查。 */
export default function AnswerCheck({id,question,answer,feedback,date,runId,onClose}:{id:string;question:string;answer:string;feedback:string;date:string;runId?:string;onClose:()=>void}){
  const [check,setCheck]=useState<Check|null>(null),[error,setError]=useState(''),[turn,setTurn]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();setError('');
    fetchJson<Check>(`/api/feedback/answers/${encodeURIComponent(id)}/check`,{...workspaceJson('POST',{}),signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setCheck(value);}).catch(failure=>{if(!controller.signal.aborted)setError((failure as Error).message);});
    return()=>controller.abort();
  },[id,turn]);
  const rows=[['员工反馈',feedback||'没有写说明'],['用户提问',question],...(check?[['问题',check.problem],['可能原因',check.cause],['处理建议',check.suggestion]]:[])].filter(row=>row[1]);
  const text=()=>[...rows,...(runId?[['运行编号',runId]]:[])].map(([label,value])=>`${label}：${value}`).join('\n');
  return <ReplyImage title="处理反馈" question={question} date={date} onClose={onClose} beside={<section className="answer-check" aria-label="问题说明">
    <header><h3>问题说明</h3><CopyButton label="复制问题说明" side="left" text={text}/></header>
    <dl>{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!check&&(error?<p role="alert">{error}<button type="button" className="secondary-button" onClick={()=>setTurn(value=>value+1)}>重试</button></p>:<p role="status"><span className="ui-shimmer-text">AI 正在分析问题…</span></p>)}
  </section>}><MessageBody content={answer}/></ReplyImage>;
}
