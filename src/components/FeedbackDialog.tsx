import AnswerEvidence,{type Evidence,type Evaluation} from '../chat/AnswerEvidence';
import {lazy,Suspense} from 'react';
import {retry} from '../chat/retry';
import MessageBody from '../chat/LazyMessageBody';
import {EmptyState,WorkbenchLoading} from "./WorkbenchLayout";
import { useCallback, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {MessageSquareMore, ArrowLeft, X, ImagePlus, LockKeyhole, UserRound, Check, ChevronRight, CircleAlert, Lightbulb, ThumbsUp, ThumbsDown, Wrench, type LucideIcon } from "lucide-react";
import { toast } from "./Toaster";
import type { CurrentUser } from "../types";
import { DiscardChangesDialog, useExitTransition, useUnloadGuard } from "./Interaction";
import {WorkbenchOptionMenu} from "./WorkbenchMenus";
import {SegmentedControl} from "./SegmentedControl";
import {NewsHead,NewsLine} from "./NewsGroup";

import {fetchJson,workspaceJson} from "../api";
// 用到才下载；下载不到时收起，按钮可以再点
const AnswerCheck=lazy(()=>retry(()=>import('../chat/AnswerCheck')).catch(()=>({default:CheckFailed as unknown as typeof import('../chat/AnswerCheck')['default']})));
function CheckFailed({onClose}:{onClose:()=>void}){useEffect(()=>{toast('处理反馈没有加载成功，请刷新页面后重试。',{tone:'error'});onClose();},[onClose]);return null;}
type Retest = {run_id:string;ended_at:string;answer:string;status_label:string;rules:string;evidence:Evidence};
type Feedback = {
  id: string; owner_id: string; owner_name: string; kind: string; text: string;
  context: string; version: string; created_at: string; status: string; result: string;
  evidence?:Evidence;evaluation?:Evaluation|null;retest?:Retest|null;
  message_id?:string;answer?:string;question?:string;run_id?:string;files?:{id:string;path:string}[];
  result_at: string | null; revision: number; unread: boolean; has_image: boolean;
};

const statuses = ["待处理", "处理中", "已处理"] as const;
const KIND_ICONS: Record<string, LucideIcon> = { 问题反馈: CircleAlert, 功能建议: Lightbulb, 有帮助: ThumbsUp, 需改进: ThumbsDown };
// 状态胶囊：待处理中性、处理中/需改进/待复核提醒、已处理/有帮助/通过成功、未通过/失败出错
function badgeTone(value: string) {
  if (/未通过|失败|不一致/.test(value)) return " ui-badge-error";
  if (/处理中|需改进|复核/.test(value)) return " ui-badge-warning";
  if (/已处理|有帮助|通过|一致/.test(value)) return " ui-badge-success";
  return "";
}
function Badge({ children }: { children: string }) { return <span className={"ui-status-badge" + badgeTone(children)}>{children}</span>; }
function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="feedback-facts">{items.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
const firstLine = (text: string) => text.split("\n")[0];
import {emptyFeedbackDraft,type FeedbackDraft} from "../appFeedback";
import { openModal, useBackStep } from "./backStep";
const date = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });
/** 列表里的时间写短：12-25，结果那行 12-25 13:49；不是今年的带上年份。 */
const two = (value: number) => String(value).padStart(2, "0");
const shortDate = (value: string, clock = false) => {
  const at = new Date(value);
  return `${at.getFullYear() === new Date().getFullYear() ? "" : at.getFullYear() + "-"}${two(at.getMonth() + 1)}-${two(at.getDate())}${clock ? ` ${two(at.getHours())}:${two(at.getMinutes())}` : ""}`;
};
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
  const [checking,setChecking]=useState(false);
  const closeCheck=useCallback(()=>setChecking(false),[]);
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
    if (element) openModal(element);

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
  useBackStep(view !== "list", () => leave(list));
  async function open(row: Feedback) {
    if (busyRef.current) return;
    const sequence = ++readSequence.current;
    setExpected('');setSelected(row); setStatus(row.status); setResult(row.result || ""); setError(""); setView("detail");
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
        if(alive()){setSelected({...selected,retest});toast('已关联复测运行。',{tone:'success'});}
      }else{
        const value=await request<Evaluation>(path,'PUT',{expected},lifetime.current?.signal);
        if(alive()){setSelected({...selected,evaluation:value,retest:null});toast('评测标准已保存。',{tone:'success'});}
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
        onDraftChange(emptyFeedbackDraft); setFilter("全部"); setView("list");
        toast("反馈已提交，处理结果会在「意见反馈」里通知你。", { tone: "success" });
        onUnreadChanged(); close(); return;
      } else if (selected) {
        const updated = await request<Feedback>(`/${encodeURIComponent(selected.id)}`, "PATCH", { status, result: result.trim(), revision: selected.revision }, lifetime.current?.signal);
        if (!alive()) return;
        setSelected(updated); setStatus(updated.status); setResult(updated.result || "");
        toast(status === "已处理" ? "处理结果已保存。" : "处理状态已保存。", { tone: "success" });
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
  // 没看过的放前面：自己提的有了处理结果；管理员还有别人新提的
  const unseen=answerTab?[]:rows.filter(row=>row.unread),results=unseen.filter(row=>row.owner_id===currentUser.id),incoming=unseen.filter(row=>row.owner_id!==currentUser.id),rest=rows.filter(row=>!unseen.includes(row));
  const item=(row:Feedback)=><button className="feedback-item" data-unread={row.unread || undefined} key={row.id} onClick={() => void open(row)}>
    {kindIcon(row.kind)}
    <span className="feedback-item-copy"><strong>{firstLine(row.text) || row.kind}</strong><small>{answerTab ? "" : row.kind + " · "}{admin ? `${row.owner_id === currentUser.id ? "我提交的" : row.owner_name} · ` : ""}{shortDate(row.created_at)}</small>
      {results.includes(row)&&row.result&&<NewsLine text={firstLine(row.result)} time={shortDate(row.result_at??row.created_at,true)}/>}</span>
    <span className="feedback-item-right"><Badge>{answerTab ? row.kind : row.status}</Badge>{results.includes(row)&&row.result&&<time aria-hidden="true">{shortDate(row.result_at??row.created_at,true)}</time>}<ChevronRight className="feedback-item-chevron" size={16} strokeWidth={1.75} aria-hidden="true"/></span>
  </button>;
  const tabsVisible=chatEnabled&&admin&&view==="list";
  const categories=["问题与建议","回答反馈"] as const;
  const category=categories[answerTab?1:0];
  const panelId=tabsVisible?"feedback-"+category:undefined;
  const paged=answerTab&&(offset>0||records.length>=50);
  const processing=view==="detail"&&admin&&!answerTab&&!!selected;
  const retryList=()=>{ const sequence = readSequence.current; setError(""); setLoading(true); void refresh().catch(e => { if (alive() && sequence === readSequence.current) setError(e.message); }).finally(() => { if (alive()) setLoading(false); }); };
  const removeImage=()=>{ setImage(""); const input = document.getElementById("feedback-file") as HTMLInputElement; if (input) input.value = ""; };
  const kindIcon=(kind:string)=>{const Icon=KIND_ICONS[kind]??MessageSquareMore;return <span className="feedback-item-icon" data-kind={kind} aria-hidden="true"><Icon size={16} strokeWidth={1.75}/></span>;};
  // 详情标题取第一行，正文只放其余各行，不重复
  const detailText=selected?selected.text.split("\n").slice(1).join("\n").trim():"";
  return <dialog inert={closing} ref={dialog} className="feedback-dialog" data-roomy={view==="detail"&&answerTab||undefined} data-closing={closing || undefined} aria-labelledby="feedback-title" onClick={event => { if (view === "list" && event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) leave(close); } }} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); if (!pending) leave(close); }} onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <div className="feedback-window" inert={!!pending || closing}>
      <header className="feedback-header">
        {view !== "list" && <button ref={backButton} className="feedback-icon" aria-label="返回列表" data-tooltip="返回列表" disabled={busy || imageLoading} onClick={() => leave(list)}><ArrowLeft size={20} /></button>}
        <h2 id="feedback-title">{view === "new" ? "新建反馈" : view === "detail" ? (answerTab ? "回答反馈详情" : "反馈详情") : admin ? "用户反馈" : "我的反馈"}</h2>
        {view === "list" && <button className="secondary-button" disabled={answerTab} data-tooltip={answerTab ? "回答反馈在对话里的回复下面提交" : undefined} onClick={() => { readSequence.current++; setError(""); setView("new"); }}>{hasDraft ? "继续填写" : "新建反馈"}</button>}
        <button className="feedback-icon" aria-label="关闭反馈" disabled={busy || imageLoading} onClick={() => leave(close)}><X size={20} /></button>
      </header>
      {tabsVisible&&<div hidden role="tabpanel" id={"feedback-"+categories[answerTab?0:1]}/>}
      <div key={view+String(answerTab)} role={tabsVisible?"tabpanel":undefined} id={panelId} aria-labelledby={panelId&&panelId+"-tab"} className="feedback-body" data-view={view} ref={bodyRef}>
        {error && <p className="feedback-error" role="alert"><CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/><span>{error}</span>{view === "list" && <button type="button" onClick={retryList}>重试</button>}</p>}
        {view === "list" && <>
          <div className="feedback-toolbar">{tabsVisible ? <SegmentedControl label="反馈分类" options={categories} value={category} idPrefix="feedback-"
            onChange={label=>{setAnswerTab(label==="回答反馈");setFilter("全部");setOffset(0);}}/> : <span>{loading&&!rows.length ? "反馈" : <><span className="num">{rows.length}</span> 条反馈</>}</span>}<div className="feedback-toolbar-actions">{admin && !answerTab && <button type="button" className="feedback-mine" aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}><UserRound size={14} />仅看我提交的{onlyMine && <Check size={14} />}</button>}<WorkbenchOptionMenu className="feedback-filter" label="筛选反馈" value={filter}
            options={["全部", ...(answerTab?["有帮助","需改进"]:statuses)].map(value=>({value,label:value}))} onSelect={value=>{setFilter(value);setOffset(0);}}/></div></div>
          {loading&&<WorkbenchLoading local compact={rows.length>0} skeleton={rows.length?undefined:"list"} title="正在读取反馈…"/>}
          {!loading && !error && !rows.length && <EmptyState icon={MessageSquareMore} className="feedback-empty" title={filter !== "全部" || onlyMine ? "没有匹配的反馈" : answerTab ? "还没有回答反馈" : "暂无反馈"}>{(filter !== "全部" || onlyMine) ? <button type="button" className="secondary-button" onClick={() => { setFilter("全部"); setOnlyMine(false); setOffset(0); }}>清除筛选</button> : answerTab ? "用户评价对话里的回复后会出现在这里。" : undefined}</EmptyState>}
          {tabsVisible&&rows.length>0&&<p className="feedback-count-line">共 <span className="num">{rows.length}</span> 条</p>}
          {rows.length>0&&<div className="feedback-list" data-grouped={unseen.length>0||undefined}>
            {results.length>0&&<><NewsHead title="有新结果" count={results.length} label={`${results.length} 条新结果`}/>{results.map(item)}</>}
            {incoming.length>0&&<><NewsHead title="新反馈" count={incoming.length} label={`${incoming.length} 条新反馈`}/>{incoming.map(item)}</>}
            {unseen.length>0&&rest.length>0&&<NewsHead title={<>其余 <span className="num">{rest.length}</span> 条</>}/>}{rest.map(item)}</div>}
          {paged&&<nav className="feedback-pager" aria-label="翻页"><button className="secondary-button" disabled={loading||!offset} onClick={()=>setOffset(n=>n-50)}>上一页</button><button className="secondary-button" disabled={loading||records.length<50} onClick={()=>setOffset(n=>n+50)}>下一页</button></nav>}
        </>}
        {view === "new" && <form id="feedback-compose" onSubmit={e => { e.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="feedback-compose-fields">
          <div className="feedback-field feedback-field--row"><span className="feedback-field-label" id="feedback-kind-label">反馈类型</span><SegmentedControl label="反馈类型" options={["问题反馈", "功能建议"] as const} value={kind as "问题反馈" | "功能建议"} onChange={setKind} disabled={busy}/></div>
          <div className="feedback-field feedback-writing"><label className="feedback-field-label" htmlFor="feedback-text">反馈内容<small aria-hidden="true">必填</small></label><div className="feedback-editor"><textarea id="feedback-text" required maxLength={2000} value={text} onChange={e => setText(e.target.value)} placeholder={kind === "功能建议" ? "希望在哪个页面增加或改进什么？能解决什么问题？" : "在哪个页面、进行了什么操作、遇到了什么问题？"} /><div className="feedback-count"><span className="num">{text.length}</span> / 2000</div></div></div>
          <div className="feedback-field"><label className="feedback-field-label" htmlFor="feedback-file">附加截图<small aria-hidden="true">选填</small></label>
            <div className="feedback-upload" data-filled={!!image || undefined}>
              <label className="feedback-upload-target" htmlFor="feedback-file">{image ? <img src={image} alt="待提交截图" /> : <span className="feedback-upload-icon"><ImagePlus size={18} strokeWidth={1.75} /></span>}<span className="feedback-upload-copy"><strong>{imageLoading ? "正在读取图片…" : image ? "已添加截图" : "添加一张截图"}</strong><small>PNG、JPG、WebP · 最多 5 MB</small></span><input id="feedback-file" type="file" accept="image/png,image/jpeg,image/webp" disabled={imageLoading} onChange={e => void chooseImage(e.target.files?.[0])} /></label>
              <span className="feedback-upload-actions"><label className="secondary-button" htmlFor="feedback-file">{image ? "更换" : "选择图片"}</label>{image && <button type="button" className="secondary-button" aria-label="移除截图" onClick={removeImage}>移除</button>}</span>
            </div></div>
          </fieldset>
        </form>}
        {view === "detail" && selected && <>
          <section className="feedback-card">
            <header className="feedback-card-head"><h3 className="feedback-detail-title">{firstLine(selected.text) || selected.kind}</h3><Badge>{answerTab ? selected.kind : selected.status}</Badge></header>
            <Facts items={[...(answerTab ? [] : [["类型", selected.kind] as [string, ReactNode]]), ["提交人", selected.owner_name], [answerTab ? "更新时间" : "提交时间", date(selected.created_at)], [answerTab ? "来源" : "所在页面", selected.context], ...(answerTab ? [] : [["版本", selected.version] as [string, ReactNode]])]}/>
            {detailText && <p className="feedback-text">{detailText}</p>}
            {selected.has_image && <a className="feedback-attachment" href={`/api/feedback/${encodeURIComponent(selected.id)}/image`} target="_blank" rel="noreferrer"><img src={`/api/feedback/${encodeURIComponent(selected.id)}/image`} alt="反馈截图" /></a>}
          </section>
          {!answerTab && (selected.result ? <section className="feedback-card feedback-result"><header className="feedback-card-head"><h3>处理结果</h3>{selected.result_at && <small>{date(selected.result_at)}</small>}</header><p className="feedback-text">{selected.result}</p></section>
            : !admin && <p className="feedback-hint">{selected.status === "处理中" ? "管理员正在处理，有结果后会通知你。" : "已收到你的反馈，等待管理员处理。"}</p>)}
          {answerTab&&(selected.question==null||selected.answer==null?!error&&<WorkbenchLoading local skeleton="text" title="正在读取回答…"/>:<>
            <section className="feedback-card"><header className="feedback-card-head"><h3>问题与回答</h3>{selected.kind==='需改进'&&<button type="button" className="secondary-button" onClick={()=>setChecking(true)}><Wrench size={16} aria-hidden="true"/>处理反馈</button>}</header>
              <p className="feedback-label">用户问题</p><p className="feedback-text">{selected.question}</p>
              <p className="feedback-label">模型回答</p><div className="feedback-answer"><Suspense fallback={<p className="feedback-text">{selected.answer}</p>}><MessageBody content={selected.answer}/></Suspense></div>
              {selected.evidence&&<AnswerEvidence data={selected.evidence}/>}
              {selected.files?.length ? <><p className="feedback-label">交付物</p><ul className="feedback-files">{selected.files.map(f=><li key={f.id}>{f.path}</li>)}</ul></> : null}
            </section>
            {checking&&<Suspense fallback={null}><AnswerCheck id={selected.id} question={selected.question} answer={selected.answer} feedback={selected.text===selected.context?'':selected.text} date={selected.created_at} runId={selected.run_id} onClose={closeCheck}/></Suspense>}
            <details className="ui-fold feedback-fold" open={selected.evaluation?true:undefined}><summary><span>业务评测</span><ChevronRight size={14} strokeWidth={1.75} aria-hidden="true"/></summary>
            <section className="feedback-card"><header className="feedback-card-head"><h3>评测标准</h3><span className="feedback-badges"><Badge>{selected.evidence?.state==='complete'?'业务依据完整':'业务依据不完整'}</Badge><Badge>正确性待复核</Badge></span></header>
              <form className="feedback-form" onSubmit={e=>{e.preventDefault();void saveEvaluation()}}><label className="feedback-field-label" htmlFor="evaluation-expected">期望答案或验收标准</label><textarea id="evaluation-expected" value={expected} disabled={busy} maxLength={2000} placeholder="写明期望结果、单位和口径。" onChange={e=>setExpected(e.target.value)}/><div className="feedback-form-actions"><button className="primary-button" disabled={busy||!expected.trim()||expected===selected.evaluation?.expected}>{busy?'正在保存…':selected.evaluation?'更新评测标准':'纳入评测'}</button></div></form>
            </section>
            {selected.evaluation&&<section className="feedback-card"><header className="feedback-card-head"><h3>复测结果</h3>{selected.retest?<Badge>{selected.retest.status_label}</Badge>:<Badge>未关联复测</Badge>}</header>
              {selected.retest?<>
                <Facts items={[["复测时间", date(selected.retest.ended_at)], ["运行编号", <code key="run">{selected.retest.run_id}</code>]]}/>
                <div className="feedback-answer">{selected.retest.answer?<Suspense fallback={<p className="feedback-text">{selected.retest.answer}</p>}><MessageBody content={selected.retest.answer}/></Suspense>:<p className="feedback-hint">本次运行没有最终回答。</p>}</div>
                <details className="ui-fold feedback-fold"><summary><span>核对规则明细</span><ChevronRight size={14} strokeWidth={1.75} aria-hidden="true"/></summary><p className="feedback-text">{selected.retest.rules}</p></details>
                <AnswerEvidence data={selected.retest.evidence}/></>:<p className="feedback-hint">当前标准还没有关联复测运行。</p>}
              <form className="feedback-form" onSubmit={e=>{e.preventDefault();const id=String(new FormData(e.currentTarget).get('run')??'').trim();if(id)void saveEvaluation(id)}}>
                <label className="feedback-field-label" htmlFor="evaluation-run">复测运行编号<small id="evaluation-run-hint" aria-hidden="true">授权执行记录里的编号</small></label>
                <div className="feedback-inline"><input id="evaluation-run" aria-describedby="evaluation-run-hint" name="run" maxLength={100} required disabled={busy} /><button className="secondary-button" disabled={busy||dirty}>核对并关联</button></div>
              </form></section>}
            </details>
          </>)}
        </>}
      </div>
      {processing && <form id="feedback-process" className="feedback-process" onSubmit={e => { e.preventDefault(); void save(); }}><fieldset disabled={busy}>
        <div className="feedback-field feedback-field--row"><span className="feedback-field-label">处理状态</span><SegmentedControl label="处理状态" options={statuses} value={status as typeof statuses[number]} onChange={setStatus} disabled={busy}/></div>
        <label className="feedback-field-label" htmlFor="feedback-result">处理结果<small id="feedback-result-hint" aria-hidden="true">完成时必填，对提交人可见</small></label>
        <textarea id="feedback-result" aria-describedby="feedback-result-hint" maxLength={2000} value={result} onChange={e => setResult(e.target.value)} placeholder="说明已做的改进、解决办法或暂不处理的原因。" />
      </fieldset></form>}
      {(view === "new" || processing) && <footer className="feedback-actions">
        {view === "new" && <small className="feedback-privacy"><LockKeyhole size={14} />仅本人和管理员可查看 · 草稿在本次登录期间保留</small>}
        {view === "new" && !!(text.trim() || image) && <button className="secondary-button" disabled={busy || imageLoading} onClick={() => setPending(() => () => { onDraftChange(emptyFeedbackDraft); list(); })}>放弃草稿</button>}
        <button className="primary-button" type="submit" form={view === "new" ? "feedback-compose" : "feedback-process"} disabled={busy || imageLoading || (view === "new" ? !text.trim() : !dirty)}>{busy ? "正在保存…" : view === "new" ? "提交反馈" : "保存处理"}</button>
      </footer>}
    </div>
    {pending && <DiscardChangesDialog {...(view === "new" ? { title: "放弃这份草稿？", description: "反馈类型、正文和截图将被清空。", confirmLabel: "放弃草稿", cancelLabel: "继续填写" } : {})} onCancel={() => setPending(null)} onDiscard={() => { const action = pending; setPending(null); action(); }} />}
  </dialog>;
}
