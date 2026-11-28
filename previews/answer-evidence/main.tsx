import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft,ArrowUpRight,Check,ChevronDown,Clock3,FileCheck2,MessageSquare,PanelsTopLeft,ThumbsDown,ThumbsUp} from 'lucide-react';
import {Drawer} from '../../src/components/Drawer';
import {SegmentedControl} from '../../src/components/SegmentedControl';
import MessageBody from '../../src/chat/MessageBody';
import '../../src/styles.css';
import '../../src/chat/workspaceFiles.css';
import '../../src/components/FeedbackDialog.css';
import '../../src/chat/AnswerFeedback.css';
import './preview.css';

// Isolated design fixtures: no API, model, permission changes or persistent feedback writes.
type State='完整依据'|'旧回答'|'读取失败'|'权限失效';
const question='CF007B 的行情价和库存价分别是多少？相差多少？';
const answer='CF007B 的行情价为 **5.00 元/kg**，库存价为 **4.00 元/kg**，价差为 **1.00 元/kg**。\n\n| 项目 | 价格 |\n| --- | ---: |\n| 行情价 | 5.00 元/kg |\n| 库存价 | 4.00 元/kg |\n| 价差 | 1.00 元/kg |\n\n价格日期为 **2026-09-11**。库存数量未记录，暂不能计算库存总金额。';

function Preview(){
 const [view,setView]=useState('回答示例'),[state,setState]=useState<State>('完整依据'),[expanded,setExpanded]=useState(false),[record,setRecord]=useState(false),[detail,setDetail]=useState(false),[feedback,setFeedback]=useState(false),[vote,setVote]=useState(''),[reason,setReason]=useState(''),[note,setNote]=useState(''),[included,setIncluded]=useState(false),[notice,setNotice]=useState('');
 function changeState(value:State){setState(value);setExpanded(false);setNotice('');}
 const evidence=<section className="evidence" aria-label="回答依据">
  <button type="button" className="evidence-toggle" aria-expanded={expanded} aria-controls="answer-sources" onClick={()=>setExpanded(!expanded)}><FileCheck2 size={16}/><span>{state==='旧回答'?'查看来源记录':'查看依据'}</span><span className="source-count">1 项来源</span><ChevronDown size={14} className={expanded?'rotated':''}/></button>
  {expanded&&<div className="evidence-content" id="answer-sources">
   <div className="source-heading"><PanelsTopLeft size={17}/><div><strong>采购价格台账 · CF007B</strong><p>回答时读取的正式台账</p></div></div>
   <dl className="source-meta"><div><dt>查询时间</dt><dd>2026-11-12 16:40</dd></div><div><dt>价格日期</dt><dd>{state==='旧回答'?'未留存独立快照':'2026-09-11'}</dd></div><div><dt>价格口径</dt><dd>行情价与库存价分别引用</dd></div><div><dt>计价单位</dt><dd>{state==='旧回答'?'以原回答为准，待核对':'元/kg'}</dd></div></dl>
   {state==='旧回答'?<p className="source-note">这条旧回答仅保留了查询来源，无法独立还原当时的价格。当前台账不能作为旧回答的证明。</p>:<p className="source-note">这份依据对应回答生成时的数据。当前台账可能已经更新。</p>}
   <button type="button" className="source-link" onClick={()=>setRecord(true)}>查看当前记录<ArrowUpRight size={14}/></button>
  </div>}
 </section>;
 const checks=<section className="evaluation" aria-label="评测结果"><div className="section-heading"><h3>业务评测</h3><span>示例结果</span></div><ul><li><Check size={16}/><span>存在业务读取记录</span><span>规则通过</span></li><li><Check size={16}/><span>价格、单位与日期齐全</span><span>规则通过</span></li><li><Clock3 size={16}/><span>回答是否准确解决用户问题</span><span>待人工复核</span></li></ul><p className="source-note">规则检查通过不等于完整业务验收通过。</p></section>;
 return <div className="evidence-preview">
  <header className="preview-toolbar"><a href="/" className="back-app"><ArrowLeft size={16}/>返回项目</a><span className="preview-mark">设计预览 · 合成数据</span><SegmentedControl label="预览视角" options={['回答示例','管理员反馈']} value={view} onChange={v=>{setView(v);setExpanded(false)}}/></header>
  <main className="preview-main">
   {view==='回答示例'?<><div className="preview-context"><div><h1>原料价格查询</h1><p>采购工作台 · 采购价格台账</p></div><label>演示状态<select value={state} onChange={e=>changeState(e.target.value as State)}>{(['完整依据','旧回答','读取失败','权限失效'] as State[]).map(s=><option key={s}>{s}</option>)}</select></label></div>
    {state==='权限失效'?<section className="unavailable" role="status"><FileCheck2 size={25}/><h2>此会话暂不可查看</h2><p>相关业务权限已失效，历史回答、依据与报告已停止展示。原记录仍保留。</p><button className="secondary-button" onClick={()=>changeState('完整依据')}>演示恢复权限</button></section>:<article className="preview-conversation"><div className="preview-question">{question}</div><div className="run-line">用时 8 秒 <ChevronDown size={12}/></div><MessageBody content={state==='读取失败'?'本次业务读取未完成，目前没有可验证的价格结果。你可以稍后重新查询；我不会用未核实的数据作答。':answer}>{state!=='读取失败'&&evidence}</MessageBody><div className="preview-votes" aria-label="回答反馈"><button className="icon-button answer-feedback-action" aria-label="回答有帮助" aria-pressed={vote==='up'} onClick={()=>{setVote(vote==='up'?'':'up');setNotice('演示反馈已更新')}}><ThumbsUp size={14}/></button><button className="icon-button answer-feedback-action" aria-label="回答需改进" aria-pressed={vote==='down'} onClick={()=>{if(vote==='down'){setVote('');setNotice('演示反馈已撤销')}else setFeedback(true)}}><ThumbsDown size={14}/></button></div></article>}
    <p className="preview-footnote">本页仅演示布局与交互，不调用模型、不修改业务数据。</p>
   </>:<><div className="preview-context"><div><h1>用户反馈</h1><p>沿用现有反馈入口，回答反馈仅管理员可见</p></div></div><div className="feedback-tabs"><span>问题与建议</span><strong>回答反馈</strong></div><p className="list-caption">1 条示例反馈</p><button className="feedback-row" onClick={()=>setDetail(true)}><span className="feedback-symbol"><ThumbsDown size={18}/></span><span className="feedback-row-copy"><strong>CF007B 价格查询</strong><span>{note||'价格单位不清楚，希望能核对数据来源。'}</span><small>H08 演示员工 · 2026-11-12 16:42</small></span><span className="feedback-row-status">{included?'已纳入评测':'待查看'}<ArrowUpRight size={15}/></span></button><p className="preview-footnote">管理员视角为演示切换；正式接入继续由服务端校验权限。</p></>}
   <p className="preview-notice" role="status">{notice}</p>
  </main>
  {record&&<Drawer title="当前记录" className="workspace-file-dialog evidence-dialog" onClose={()=>setRecord(false)}><div className="record-content"><p className="source-note">合成数据 · 这是当前记录，不替换旧回答的依据。</p><h3>CF007B</h3><dl className="record-values"><div><dt>行情价</dt><dd>5.20 <small>元/kg</small></dd></div><div><dt>库存价</dt><dd>4.00 <small>元/kg</small></dd></div></dl><p>价格日期：2026-11-16</p><p className="source-note">正式接入后沿用现有工作台记录入口和权限校验，不另做台账。</p></div></Drawer>}
  {feedback&&<Drawer title="提交反馈" className="workspace-file-dialog feedback-dialog" closeLabel="关闭反馈" onClose={()=>setFeedback(false)}><form className="answer-feedback-form" onSubmit={e=>{e.preventDefault();setVote('down');setFeedback(false);setNotice('演示反馈已关联当前回答')}}><fieldset><div className="answer-feedback-reasons">{['内容不准确','没有完成要求','文件或排版问题','其他'].map(r=><button type="button" className="secondary-button" aria-pressed={reason===r} key={r} onClick={()=>setReason(reason===r?'':r)}>{r}</button>)}</div><textarea aria-label="补充反馈说明" placeholder="补充说明（选填）" value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/><footer className="feedback-actions"><small>仅管理员可见，自动关联当前回答</small><button className="primary-button" disabled={!reason&&!note.trim()}>提交反馈</button></footer></fieldset></form></Drawer>}
  {detail&&<Drawer title="回答反馈详情" className="workspace-file-dialog review-dialog" closeLabel="关闭反馈详情" onClose={()=>setDetail(false)}><div className="review-content"><div className="review-summary"><span className="review-kind"><ThumbsDown size={15}/>需改进</span><span>H08 演示员工 · 2026-11-12 16:42</span><p>{note||'价格单位不清楚，希望能核对数据来源。'}</p></div><section><h3>对应问题</h3><p>{question}</p></section><section><h3>模型回答</h3><MessageBody content={answer}/>{evidence}</section>{checks}<footer className="review-actions"><p>{included?'示例已进入回归题集，尚未运行评测。':'复用本次问题、来源与反馈建立回归题目。'}</p><button type="button" className="primary-button" disabled={included} onClick={()=>{setIncluded(true);setNotice('仅加入本页演示题集，未保存到系统')}}>{included?<><Check size={15}/>已纳入评测</>:<><MessageSquare size={15}/>纳入评测</>}</button></footer></div></Drawer>}
 </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);

