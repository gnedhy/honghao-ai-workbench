import {useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {DiscardChangesDialog} from '../components/Interaction';
import {PluginIcon} from '../components/PluginIcon';
import {toast} from '../components/Toaster';
import {Ask,Dot} from './LinkParts';
import {WECOM_ASK} from './linkState';
import {leaveWecom} from './wecomApi';
import {said,useWecomLink,WecomScan} from './wecomScan';

/** 企业微信：每个人连自己的。 */
export function WecomLink({owner,onAsk}:{owner:string;onAsk?:(text:string)=>void}){
  const link=useWecomLink(owner),{state,lost,way}=link,[info,setInfo]=useState(false),[leaving,setLeaving]=useState(false),[busy,setBusy]=useState(false);
  const leave=async()=>{
    setBusy(true);
    try{link.setState(await leaveWecom(owner));setLeaving(false);setInfo(false);toast('已断开企业微信');}
    catch(reason){toast(said(reason),{tone:'error'});}finally{setBusy(false);}
  };
  const on=state?.state==='connected',missing=state?.state==='missing';
  const what=lost?'现在查不了，过一会儿再试':missing?'等管理员在服务器上装好就能连':on?'查日程、找文档、建待办、约会议':way==='none'?'在企业微信里打开这一页，或者用电脑，就能连':'连上后，AI 能帮你查日程、找文档、建待办、约会议';
  return <><article className="link-card is-wide">
    <div className="link-card__head"><PluginIcon name="企业微信" kind="link" size={52}/>{/* ds-allow: 卡片图标照定稿 */}
      <div>{on?<button type="button" className="link-card__open" onClick={()=>setInfo(true)}>企业微信</button>:<b>企业微信</b>}<p>{what}</p></div>
      {on?<Dot state="connected" text="已连接"/>:state&&!missing&&way!=='none'&&<button type="button" className="pane-act is-dark" onClick={()=>void link.connect()}>{way==='tap'?'连接':'扫码连接'}</button>}</div>
    {on&&onAsk&&<><h4>可以这样问</h4><div className="link-card__row">{WECOM_ASK.map(text=><Ask key={text} text={text} onAsk={onAsk} tile/>)}</div></>}
  </article>
  <WecomScan link={link}/>
  {info&&<DialogPane label="企业微信" className="plugin-pane" onClose={()=>setInfo(false)} header={shut=><><PluginIcon name="企业微信" kind="link"/><b>企业微信</b><span className="pane__gap"/><PaneClose onClick={shut}/></>}>
    <div className="pane__body plugin-pane__body" tabIndex={-1}>
      <div className="plugin-sum is-in"><p><Dot state="connected" text="已连接"/>{state?.name&&<span>{state.name}</span>}</p><button type="button" className="pane-act" onClick={()=>setLeaving(true)}>断开</button></div>
      <p className="plugin-about">连的是你自己的企业微信，别人用不到。</p>
      <h4>能做什么</h4><ul className="plugin-tools">{[['直接查','日程、会议、待办、文档、邮件、通讯录'],['先问你再做','建日程、约会议、建待办、写文档、发消息、发邮件'],['还不支持','上传和下载文件']].map(([name,text])=><li key={name}><span><b>{name}</b><small>{text}</small></span></li>)}</ul>
    </div>
    {leaving&&<DiscardChangesDialog title="断开企业微信？" description="AI 就查不到你的日程和文档了，想用时再扫一次码。" confirmLabel="断开" cancelLabel="返回" disabled={busy} onCancel={()=>setLeaving(false)} onDiscard={()=>void leave()}/>}
  </DialogPane>}</>;
}
