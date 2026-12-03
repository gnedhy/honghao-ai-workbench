import AnswerEvidence,{type Evidence,type Evaluation} from '../chat/AnswerEvidence';
import {Suspense} from 'react';
import MessageBody from '../chat/LazyMessageBody';
import {EmptyState,WorkbenchLoading} from "./WorkbenchLayout";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {MessageCircle,  ArrowLeft, X, ImagePlus, LockKeyhole, UserRound, Check } from "lucide-react";
import type { CurrentUser } from "../types";
import { DiscardChangesDialog, useExitTransition, useUnloadGuard } from "./Interaction";
import {WorkbenchOptionMenu} from "./WorkbenchMenus";
import {SegmentedControl} from "./SegmentedControl";

import {fetchJson,workspaceJson} from "../api";
type Retest = {run_id:string;ended_at:string;answer:string;status_label:string;rules:string;evidence:Evidence};
type Feedback = {
  id: string; owner_id: string; owner_name: string; kind: string; text: string;
  context: string; version: string; created_at: string; status: string; result: string;
  evidence?:Evidence;evaluation?:Evaluation|null;retest?:Retest|null;
  message_id?:string;answer?:string;question?:string;run_id?:string;files?:{id:string;path:string}[];
  result_at: string | null; revision: number; unread: boolean; has_image: boolean;
};

const statuses = ["待处理", "处理中", "已处理"];
import {emptyFeedbackDraft,type FeedbackDraft} from "../appFeedback";
const date = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });
function request<T>(path = "", method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>("/api/feedback"+path, {signal,...(body===undefined?{method}:workspaceJson(method,body))});
}

export function FeedbackDialog({ currentUser, chatEnabled, context, version, onClose, onUnreadChanged, draft, onDraftChange }: {
  currentUser: CurrentUser; chatEnabled: boolean; context: string; version: string; onClose: () => void; onUnreadChanged: () => void;
  draft: FeedbackDraft; onDraftChange: Dispatch<SetStateAction<FeedbackDraft>>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  const backButton = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const fileSequence = useRef(0);
  const lifetime = useRef<AbortController | null>(null);
  const readSequence = useRef(0);
  const listRequest = useRef<AbortController | null>(null);
  const alive = useCallback(() => lifetime.current !== null && !lifetime.current.signal.aborted, []);
  const { closing, close } = useExitTransition(onClose);
  const [answerTab,setAnswerTab]=useState(false);
  const [expected,setExpected]=useState('');
  const [offset,setOffset]=useState(0);
  const [records, setRecords] = useState<Feedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [imageLoading, setImageLoading] = useState(false);
  const hasDraft = !!(draft.text || draft.image || draft.kind !== "问题反馈");
  const [view, setView] = useState<"list" | "new" | "detail">(hasDraft ? "new" : "list");
  const [selected, setSelected] = useState<Feedback | null>(null);
  const [filter, setFilter] = useState("全部");
  const [onlyMine, setOnlyMine] = useState(false);
  const { kind, text, image } = draft;
  const setKind = (kind: string) => onDraftChange(old => ({ ...old, kind }));
  const setText = (text: string) => onDraftChange(old => ({ ...old, text }));
  const setImage = (image: string) => onDraftChange(old => ({ ...old, image }));
  const [status, setStatus] = useState("待处理");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<(() => void) | null>(null);
  const admin = currentUser.is_system_admin;
  const dirty = view === "new" ? hasDraft : view === "detail" && admin && !!selected && (answerTab?expected!==(selected.evaluation?.expected??''):(status !== selected.status || result !== (selected.result || "")));

  const answerFilter=answerTab?filter:"";
  const refresh=useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    try {
      const rows = await request<Feedback[]>(answerTab?`/answers?offset=${offset}&vote=${answerFilter==='有帮助'?'up':answerFilter==='需改进'?'down':'all'}`:"", "GET", undefined, controller.signal);
      if (!alive() || controller.signal.aborted) return [];
      setRecords(rows);
      return rows;
    } catch (error) {
      if (!alive() || controller.signal.aborted) return [];
      throw error;
    }
  },[alive,answerTab,offset,answerFilter]);
  useEffect(() => {
    const previous = previousFocus.current;
    const element = dialog.current;
    const files = fileSequence;
    const controller = new AbortController();
    lifetime.current = controller;
    element?.showModal();

    return () => { controller.abort(); listRequest.current?.abort(); files.current++; element?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(()=>{let active=true;setLoading(true);setRecords([]);setError("");void refresh().catch(e=>{if(active&&alive())setError(e.message)}).finally(()=>{if(active&&alive())setLoading(false)});return()=>{active=false};},[refresh,alive]);
  useUnloadGuard(dirty);
  useEffect(() => { bodyRef.current?.scrollTo(0, 0); if (view !== "list") backButton.current?.focus(); }, [view]);

  function leave(action: () => void) {
    if (busyRef.current || imageLoading || closing) return;
    if (dirty && view === "detail") setPending(() => action); else action();
  }
  function list() { const sequence = ++readSequence.current; setView("list"); setError(""); void refresh().catch(e => { if (alive() && sequence === readSequence.current) setError(e.message); }); }
  async function open(row: Feedback) {
    if (busyRef.current) return;
    const sequence = ++readSequence.current;
    setExpected('');setSelected(row); setStatus(row.status); setResult(row.result || ""); setError(""); setNotice(""); setView("detail");
    if(answerTab){try{const detail=await request<Feedback>(`/answers/${row.id}/detail`,"GET",undefined,lifetime.current?.signal);if(alive()&&sequence===readSequence.current){setSelected({...row,...detail});setExpected(detail.evaluation?.expected??'');}}catch(e){if(alive()&&sequence===readSequence.current){setSelected(null);setError((e as Error).message)}}return;}
    if (!row.unread) return;
    try {
      await request(`/${encodeURIComponent(row.id)}/read`, "POST", { revision: row.revision }, lifetime.current?.signal);
      if (!alive()) return;
      setRecords(old => old.map(item => item.id === row.id && item.revision === row.revision ? { ...item, unread: false } : item));
      onUnreadChanged();
    } catch { if (alive() && sequence === readSequence.current) setError("未能标记已读，消息提醒已保留。"); }
  }
  useEffect(()=>{if(!answerTab||view!=="detail"||!selected)return;const id=selected.id,controller=new AbortController();
    const recheck=()=>{void request<Feedback>(`/answers/${id}/detail`,"GET",undefined,controller.signal).catch(e=>{if(!controller.signal.aborted&&alive()&&[401,403,404].includes(e.status)){setSelected(null);setRecords([]);setExpected('');setError(e.message);}})};
    window.addEventListener('focus',recheck);return()=>{controller.abort();window.removeEventListener('focus',recheck)};
  },[answerTab,view,selected,alive]);
  async function saveEvaluation(runId?:string){
    if(!selected||busyRef.current)return;busyRef.current=true;setBusy(true);setError('');
    const path=`/answers/${selected.id}/evaluation`;
    try{
      if(runId){
        const retest=await request<Retest>(path+'/run','PUT',{run_id:runId,included_at:selected.evaluation?.included_at},lifetime.current?.signal);
        if(alive()){setSelected({...selected,retest});setNotice('已关联复测运行。');}
      }else{
        const value=await request<Evaluation>(path,'PUT',{expected},lifetime.current?.signal);
        if(alive()){setSelected({...selected,evaluation:value,retest:null});setNotice('评测标准已保存。');}
      }
    }catch(e){if(alive()){if(([401,403].includes((e as {status:number}).status)||(!runId&&(e as {status:number}).status===404))){setSelected(null);setRecords([]);setExpected('');}setError((e as Error).message)}}
    finally{busyRef.current=false;if(alive())setBusy(false)}
  }
  async function chooseImage(file?: File) {
    if (!file) return;
    const sequence = ++fileSequence.current;
    setImage(""); setError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024 || !file.size) { setError("请选择 5 MB 以内的 PNG、JPG 或 WebP 图片。"); return; }
    setImageLoading(true);
    try {
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("图片无法读取。")); reader.readAsDataURL(file); });
      await new Promise<void>((resolve, reject) => { const picture = new Image(); picture.onload = () => resolve(); picture.onerror = () => reject(new Error("图片无法读取，请重新选择。")); picture.src = data; });
      if (alive() && sequence === fileSequence.current) setImage(data);
    } catch (e) { if (alive() && sequence === fileSequence.current) setError((e as Error).message); }
    finally { if (alive() && sequence === fileSequence.current) setImageLoading(false); }
  }
  async function save() {
    if (busyRef.current || imageLoading) return;
    if (view === "new" && !text.trim()) { setError("请填写反馈内容。"); return; }
    if (view === "detail" && status === "已处理" && !result.trim()) { setError("请填写处理结果，再标记为已处理。"); return; }
    if (view === "detail" && status !== "已处理" && result.trim()) { setError("填写处理结果后，请选择已处理再保存。"); return; }
    busyRef.current = true; setBusy(true); setError("");
    try {
      if (view === "new") {
        await request("", "POST", { kind, text: text.trim(), context, version, ...(image ? { image } : {}) }, lifetime.current?.signal);
        if (!alive()) return;
        onDraftChange(emptyFeedbackDraft); setFilter("全部"); setView("list"); setNotice("反馈已提交，处理结果会在这里通知你。");
      } else if (selected) {
        const updated = await request<Feedback>(`/${encodeURIComponent(selected.id)}`, "PATCH", { status, result: result.trim(), revision: selected.revision }, lifetime.current?.signal);
        if (!alive()) return;
        setSelected(updated); setStatus(updated.status); setResult(updated.result || "");
        setNotice(status === "已处理" ? "处理结果已保存。" : "处理状态已保存。");
      }
      onUnreadChanged();
      await refresh().catch(() => { if (alive()) setError("已保存，但列表刷新失败，请返回列表重试。"); });
    } catch (e) {
      if (!alive()) return;
      if ((e as {status?:number}).status === 409 && selected) {
        try { const rows = await refresh(); const latest = rows.find(row => row.id === selected.id); if (alive() && latest) setSelected(latest); } catch { /* Keep the original revision so another save cannot overwrite newer data. */ }
        if (!alive()) return;
        setError("该反馈已被其他管理员更新。你的输入已保留，请核对最新状态后再保存。");
      } else setError((e as Error).message);
    } finally { busyRef.current = false; if (alive()) setBusy(false); }
  }
  const rows = records.filter(row => (admin || row.owner_id === currentUser.id) && (answerTab || !onlyMine || row.owner_id === currentUser.id) && (filter === "全部" || (answerTab?row.kind:row.status) === filter));
  const tabsVisible=chatEnabled&&admin&&view==="list";
  const categories=["问题与建议","回答反馈"] as const;
  const category=categories[answerTab?1:0];
  const panelId=tabsVisible?"feedback-"+category:undefined;
  return <dialog inert={closing} ref={dialog} className="feedback-dialog" data-closing={closing || undefined} aria-labelledby="feedback-title" onClick={event => { if (view === "list" && event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) leave(close); } }} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); if (!pending) leave(close); }} onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <div className="feedback-window" inert={!!pending || closing}>
      <header className="feedback-header">
        {view !== "list" && <button ref={backButton} className="feedback-icon" aria-label="返回列表" title="返回列表" disabled={busy || imageLoading} onClick={() => leave(list)}><ArrowLeft size={19} /></button>}
        <h2 id="feedback-title">{view === "new" ? "新建反馈" : view === "detail" ? "反馈详情" : admin ? "用户反馈" : "我的反馈"}</h2>
        {view === "list" && !answerTab && <button className="secondary-button" onClick={() => { readSequence.current++; setError(""); setNotice(""); setView("new"); }}>{hasDraft ? "继续填写" : "新建反馈"}</button>}
        <button className="feedback-icon" aria-label="关闭反馈" disabled={busy || imageLoading} onClick={() => leave(close)}><X size={19} /></button>
      </header>
      {tabsVisible&&<div className="feedback-answer-tabs"><SegmentedControl label="反馈分类" options={categories} value={category} idPrefix="feedback-"
        onChange={label=>{setAnswerTab(label==="回答反馈");setFilter("全部");setOffset(0);}}/></div>}
      {tabsVisible&&<div hidden role="tabpanel" id={"feedback-"+categories[answerTab?0:1]}/>}
      <div key={view} role={tabsVisible?"tabpanel":undefined} id={panelId} aria-labelledby={panelId&&panelId+"-tab"} className="feedback-body" data-view={view} ref={bodyRef}>
        {notice && <p className="feedback-notice" role="status">{notice}</p>}
        {view === "list" && <>
          <div className="feedback-toolbar"><span>{loading&&!rows.length ? "反馈" : `${rows.length} 条反馈`}</span><div>{admin && !answerTab && <button type="button" className="feedback-mine" aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}><UserRound size={14} />仅看我提交的{onlyMine && <Check size={14} />}</button>}<WorkbenchOptionMenu className="feedback-filter" label="筛选反馈" value={filter}
            options={["全部", ...(answerTab?["有帮助","需改进"]:statuses)].map(value=>({value,label:value}))} onSelect={value=>{setFilter(value);setOffset(0);}}/></div></div>
          {loading&&<WorkbenchLoading local compact={rows.length>0} title="正在读取反馈…"/>}{!loading && !error && !rows.length && <EmptyState icon={MessageCircle} className="feedback-empty" title={filter !== "全部" || onlyMine ? "没有匹配的反馈" : "暂无反馈"}/>}
          {rows.map(row => <button className="feedback-item" key={row.id} onClick={() => void open(row)}><span className="feedback-item-copy"><small>{row.kind}</small><strong>{row.text.split("\n")[0]}</strong><small>{admin ? `${row.owner_id === currentUser.id ? "我提交的" : row.owner_name} · ` : ""}{date(row.created_at)}</small></span><span className="feedback-item-right">{row.unread && <span className="feedback-dot" aria-label="未读" />}<span className="feedback-status" data-state={row.status}>{row.status}</span></span></button>)}
        </>}
        {view==="list"&&answerTab&&<footer className="feedback-actions"><button className="secondary-button" disabled={loading||!offset} onClick={()=>setOffset(n=>n-50)}>上一页</button><button className="secondary-button" disabled={loading||records.length<50} onClick={()=>setOffset(n=>n+50)}>下一页</button></footer>}
        {view === "new" && <form id="feedback-compose" onSubmit={e => { e.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="feedback-compose-fields">
          <small className="feedback-context">草稿在本次登录期间自动保留，刷新页面或退出登录后清空。</small>
          <fieldset className="feedback-kind-options"><legend>反馈类型</legend><div className="feedback-segments sliding-segments">{["问题反馈", "功能建议"].map(value => <label key={value}><input type="radio" name="feedback-kind" value={value} checked={kind === value} onChange={() => setKind(value)} />{value}</label>)}</div></fieldset>
          <div className="feedback-writing"><div className="feedback-label-row"><label htmlFor="feedback-text">反馈内容</label><small>必填</small></div><div className="feedback-editor"><textarea id="feedback-text" required maxLength={2000} value={text} onChange={e => setText(e.target.value)} placeholder="在哪个页面、进行了什么操作、遇到了什么问题？" /><div className="feedback-count">{text.length} / 2000</div></div></div>
          <div className="feedback-attachment-field"><div className="feedback-label-row"><label htmlFor="feedback-file">附加截图 <span>（选填）</span></label></div><div className="feedback-upload-row"><label className="feedback-upload-target" htmlFor="feedback-file">{image ? <img src={image} alt="待提交截图" /> : <ImagePlus size={24} />}<span><strong>{imageLoading ? "正在读取图片…" : image ? "已选择截图，可点击更换" : "添加一张截图"}</strong><small>PNG、JPG、WebP · 最多 5 MB</small></span><span className="feedback-upload-choice">{image ? "更换图片" : "选择图片"}</span><input id="feedback-file" type="file" accept="image/png,image/jpeg,image/webp" disabled={imageLoading} onChange={e => void chooseImage(e.target.files?.[0])} /></label>{image && <button type="button" className="feedback-icon feedback-remove-image" aria-label="移除截图" title="移除截图" onClick={() => { setImage(""); const input = document.getElementById("feedback-file") as HTMLInputElement; if (input) input.value = ""; }}><X size={16} /></button>}</div></div>
          </fieldset>
        </form>}
        {view === "detail" && selected && <>
          <div className="feedback-detail-heading"><strong>{selected.kind}</strong><span className="feedback-status" data-state={selected.status}>{selected.status}</span></div>
          <p className="feedback-meta">{selected.owner_name} · {date(selected.created_at)}</p><p className="feedback-text">{selected.text}</p>
          {answerTab&&(selected.question==null||selected.answer==null?!error&&<WorkbenchLoading local title="正在读取回答…"/>:<><h3>对应问题</h3><p className="feedback-text">{selected.question}</p><h3>模型回答</h3><Suspense fallback={<p className="feedback-text">{selected.answer}</p>}><MessageBody content={selected.answer}/></Suspense>{selected.evidence&&<AnswerEvidence data={selected.evidence}/>}<form className="answer-evaluation" onSubmit={e=>{e.preventDefault();void saveEvaluation()}}><h3>业务评测</h3><p>{selected.evidence?.state==='complete'?'已有完整业务读取依据':'业务依据不完整，需人工核对'} · 回答正确性待复核</p><label htmlFor="evaluation-expected">期望答案或验收标准</label><textarea id="evaluation-expected" value={expected} disabled={busy} maxLength={2000} placeholder="写明期望结果、单位和口径。" onChange={e=>setExpected(e.target.value)}/><button className="primary-button" disabled={busy||!expected.trim()||expected===selected.evaluation?.expected}>{busy?'正在保存…':selected.evaluation?'更新评测标准':'纳入评测'}</button></form>
          {selected.evaluation&&<section className="answer-evaluation"><h3>复测结果</h3>
            {selected.retest?<><strong>{selected.retest.status_label}</strong><p>复测时间 {date(selected.retest.ended_at)}</p>
              <small>运行编号 {selected.retest.run_id}</small><p className="feedback-text">{selected.retest.answer||'本次运行没有最终回答。'}</p>
              <details><summary>核对规则明细</summary><p className="feedback-text">{selected.retest.rules}</p></details>
              <AnswerEvidence data={selected.retest.evidence}/></>:<p>当前标准尚未关联复测运行。</p>}
            <form onSubmit={e=>{e.preventDefault();const id=String(new FormData(e.currentTarget).get('run')??'').trim();if(id)void saveEvaluation(id)}}>
              <label htmlFor="evaluation-run">授权执行记录中的复测运行编号</label>
              <input id="evaluation-run" name="run" maxLength={100} required disabled={busy} />
              <button className="secondary-button" disabled={busy||dirty}>核对并关联</button>
            </form></section>}{selected.files?.length? <><h3>交付物</h3>{selected.files.map(f=><p key={f.id} className="feedback-context">{f.path}</p>)}</>:null}</>)}
          {selected.has_image && <a className="feedback-attachment" href={`/api/feedback/${encodeURIComponent(selected.id)}/image`} target="_blank" rel="noreferrer"><img src={`/api/feedback/${encodeURIComponent(selected.id)}/image`} alt="反馈截图" /></a>}
          <p className="feedback-context">{selected.context}{!answerTab && <> · 版本 {selected.version}</>}</p>
          {selected.result && <section className="feedback-result"><strong>处理结果</strong><p className="feedback-text">{selected.result}</p>{selected.result_at && <small>{date(selected.result_at)}</small>}</section>}
          {!selected.result && !admin && <p className="feedback-context">{selected.status === "处理中" ? "管理员正在处理，请耐心等待结果。" : "已收到你的反馈，等待管理员处理。"}</p>}
          {admin && !answerTab && <form id="feedback-process" className="feedback-process" onSubmit={e => { e.preventDefault(); void save(); }}><fieldset disabled={busy}><label htmlFor="feedback-status">处理状态</label><select id="feedback-status" value={status} onChange={e => setStatus(e.target.value)}>{statuses.map(value => <option key={value}>{value}</option>)}</select><label htmlFor="feedback-result">处理结果 <span>（完成时必填，对提交人可见）</span></label><textarea id="feedback-result" maxLength={2000} value={result} onChange={e => setResult(e.target.value)} placeholder="说明已做的改进、解决办法或暂不处理的原因。" /></fieldset></form>}
        </>}
      </div>
      {error && <p className="feedback-error" role="alert">{error}{view === "list" && <button onClick={() => { const sequence = readSequence.current; setError(""); setLoading(true); void refresh().catch(e => { if (alive() && sequence === readSequence.current) setError(e.message); }).finally(() => { if (alive()) setLoading(false); }); }}>重试</button>}</p>}
      {view !== "list" && <footer className="feedback-actions">{view === "new" && <small className="feedback-privacy"><LockKeyhole size={14} />仅本人和管理员可查看</small>}{view === "new" && !!(text.trim() || image) && <button className="secondary-button" disabled={busy || imageLoading} onClick={() => setPending(() => () => { onDraftChange(emptyFeedbackDraft); list(); })}>放弃草稿</button>}{view === "detail" && <button className="secondary-button" disabled={busy || imageLoading} onClick={() => leave(list)}>返回列表</button>}{(view === "new" || admin&&!answerTab) && <button className="primary-button" type="submit" form={view === "new" ? "feedback-compose" : "feedback-process"} disabled={busy || imageLoading || (view === "new" ? !text.trim() : !dirty)}>{busy ? "正在保存…" : view === "new" ? "提交反馈" : "保存处理"}</button>}</footer>}
    </div>
    {pending && <DiscardChangesDialog {...(view === "new" ? { title: "放弃这份草稿？", description: "反馈类型、正文和截图将被清空。", confirmLabel: "放弃草稿", cancelLabel: "继续填写" } : {})} onCancel={() => setPending(null)} onDiscard={() => { const action = pending; setPending(null); action(); }} />}
  </dialog>;
}
