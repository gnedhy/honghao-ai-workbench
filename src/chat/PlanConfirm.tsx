/** 确认计划：直接执行，或写下调整意见再出一版。会话底部和计划预览窗口共用，调整意见由调用方保存，两处一致。 */
export function PlanConfirm({hidden,covered,busy,text,onText,onExecute,onRevise,onClose}:{hidden?:boolean;covered?:boolean;busy:boolean;text:string;onText:(text:string)=>void;onExecute:()=>void;onRevise:(text:string)=>void;onClose?:()=>void}) {
  const change=text.trim();
  return <form hidden={hidden} className="execution-questions" data-several data-covered={covered||undefined} aria-label="确认计划" onSubmit={event=>{event.preventDefault();if(change)onRevise(change);}}>
    <header><h3>按这个计划执行吗？</h3></header>
    <div className="execution-questions__body"><div className="execution-questions__item">
      <input type="text" aria-label="调整意见" placeholder="想调整，直接写在这里…" maxLength={4000} disabled={busy} value={text} onChange={event=>onText(event.target.value)}/>
    </div></div>
    <footer>{onClose&&<button type="button" className="secondary-button" disabled={busy} onClick={onClose}>继续完善计划</button>}
      {change?<button key="revise" type="submit" className="primary-button" disabled={busy}>按意见调整计划</button>
        :<button key="execute" type="button" className="primary-button" disabled={busy} onClick={onExecute}>确认并执行</button>}</footer>
  </form>;
}
