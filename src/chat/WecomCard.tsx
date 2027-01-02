import {useState} from 'react';
import {PluginIcon} from '../components/PluginIcon';
import {toast} from '../components/Toaster';
import {Fold} from './SkillPane';
import {decideWecom,type WecomAction} from './wecomApi';
import './wecomCard.css';

const SAID:Record<WecomAction['state'],string>={pending:'等你确认',running:'正在办',done:'办好了',failed:'没办成',cancelled:'没有做',unknown:'不确定'};
const DOT:Partial<Record<WecomAction['state'],string>>={done:'connected',failed:'unavailable',unknown:'degraded'};

/** AI 要在企业微信里改的事：本人点了才会真的去做。 */
export function WecomCard({item,owner,readonly,onChange}:{item:WecomAction;owner:string;readonly:boolean;onChange:(next:WecomAction)=>void}){
  const [busy,setBusy]=useState(false),state=busy?'running':item.state;
  const decide=async(confirm:boolean)=>{
    if(confirm)setBusy(true);
    try{onChange(await decideWecom(item.id,confirm,owner));}
    catch(error){toast(error instanceof Error?error.message:'没有提交上去，再试一次',{tone:'error'});}
    finally{setBusy(false);}
  };
  return <section className="wecom-card" aria-label={item.title} aria-live="polite">
    <header><PluginIcon name="企业微信" kind="link" size={32}/><b>{item.title}</b><span className="plugin-dot" data-state={DOT[state]}>{state==='running'?<i className="pane-spin"/>:<i/>}{SAID[state]}</span></header>{/* ds-allow: 卡片图标 32 */}
    <p>{item.summary}</p>
    {item.message&&<p className="wecom-card__why">{item.message}</p>}
    {item.fields.length>0&&<Fold text="看提交的内容"><dl>{item.fields.map(field=><div key={field.name}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}</dl></Fold>}
    {state==='pending'&&!readonly&&<footer><button type="button" className="pane-act" onClick={()=>void decide(false)}>不做了</button><button type="button" className="pane-act is-main" onClick={()=>void decide(true)}>确认</button></footer>}
  </section>;
}
