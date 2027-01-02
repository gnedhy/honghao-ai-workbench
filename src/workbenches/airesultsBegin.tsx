// 提报管理里的两个小窗口：提报二维码，开始评审前选谁来评。
import {useEffect,useMemo,useRef,useState} from 'react';
import {copyText} from '../copyText';
import {Panel,PanelButtons} from '../components/Pop';
import {toast} from '../components/Toaster';
import {airSend,airWrite,startReview,useAir,type AirPeriod} from './airesultsData';
import {cnTime,fail,Picks,useAct} from './airesultsKit';
import {useLoad} from './airesultsPeople';
import {qrCanvas,qrMatrix,saveCanvas} from './airesultsQr';

export function QrPanel({onClose}:{onClose:()=>void}){
 const air=useAir(),period=air.state.period,link=air.state.submit_link||location.origin+'/?go=ai-results-submit',made=useMemo(()=>{try{return qrMatrix(link);}catch{return null;}},[link]),size=made?.length??0;
 const [stuck,setStuck]=useState(false),shown=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(stuck&&shown.current)getSelection()?.selectAllChildren(shown.current);},[stuck]);
 const copy=async()=>{try{await copyText(link);setStuck(false);toast('链接复制好了');}catch{setStuck(true);toast('没复制上，选中链接再复制',{tone:'error'});}};
 const save=(poster:boolean)=>{if(!made)return;const lines=['用企业微信扫码提报',...(period?[`${period.year} 年 ${period.label}${period.stage==='collecting'||period.stage==='upcoming'?` · ${cnTime(period.closes_at)} 截止`:''}`]:[])];
  try{saveCanvas(qrCanvas(made,poster?16:12,poster?{title:'AI 成果提报',lines}:undefined),poster?`AI成果提报海报${period?'-'+period.id:''}.png`:'AI成果提报二维码.png');toast('已下载');}catch(error){fail('没有下载成',error);}};
 return <Panel title="提报二维码" width={300} className="aw-qr" onClose={onClose}>
  {made?<svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="提报二维码" shapeRendering="crispEdges"><path d={made.flatMap((row,y)=>row.flatMap((on,x)=>on?[`M${x} ${y}h1v1h-1z`]:[])).join('')}/></svg>:<p className="aw-note">链接太长，生成不了二维码。</p>}
  <p className="aw-note">用企业微信扫，长期有效，每期都是同一个。截止后看到设置里的话。</p>
  {stuck&&<p ref={shown} className="aw-note aw-link">{link}</p>}
  <div className="aw-picks"><button type="button" title={link} onClick={()=>void copy()}>复制链接</button><button type="button" disabled={!made} onClick={()=>save(false)}>下载二维码</button><button type="button" disabled={!made} onClick={()=>save(true)}>下载海报</button></div></Panel>;
}

/** 提前结束征集并开始评审，先选谁来评。 */
export function BeginPanel({period,onClose,onDone}:{period:AirPeriod;onClose:()=>void;onDone:()=>void}){
 const desk=useLoad<{me:string;reviewers:{id:string}[];candidates:{id:string;name:string;level:number}[];ready?:boolean}>(`/periods/${period.id}/reviews`),[on,setOn]=useState<string[]|null>(null),{busy,act}=useAct();
 const people=desk.data?.candidates??[],usual=people.filter(p=>p.level===3).map(p=>p.id),chosen=on??(desk.data?.reviewers.length?desk.data.reviewers.map(r=>r.id):usual.length?usual:desk.data?[desk.data.me]:[]);
 const begin=()=>void act('begin','没有开始',async()=>{
  // 截止时间要晚于现在：先定成两秒后，到点再开始
  if(period.stage==='collecting'){await airSend('PATCH',`/periods/${period.id}`,{closes_at:new Date(Date.now()+2000).toISOString()});await new Promise(done=>setTimeout(done,2600));}
  await startReview(period.id);
  try{await airWrite('POST',`/periods/${period.id}/reviews`,{submission_id:null,reviewers:chosen});}catch(error){fail('开始评审了，但 AI 初审没有开始',error);}
  onDone();});
 return <Panel title={period.stage==='collecting'?'结束征集，开始评审':'开始评审'} width={360} className="aw-pop" busy={!!busy} onClose={onClose}>
  <p className="aw-note">{period.stage==='collecting'?'结束后员工不能再改。':'开始后员工不能再改、不能撤回。'}AI 先把每项看一遍，大约 10 分钟。</p>
  {desk.data&&desk.data.ready===false&&<p className="aw-note" role="alert">还没有放评分规则，AI 初审开始不了。</p>}
  {desk.error&&<p className="aw-note" role="alert">{desk.error}</p>}
  <b className="aw-sl">这一期由谁评审</b><Picks label="这一期由谁评审" on={chosen} options={people.map(p=>({id:p.id,label:p.name}))} onPick={id=>{const next=chosen.includes(id)?chosen.filter(x=>x!==id):[...chosen,id];if(next.length)setOn(next);}}/>
  <PanelButtons><button type="button" disabled={!!busy} onClick={onClose}>返回</button><button type="button" className="is-main" disabled={!!busy||!chosen.length} onClick={begin}>{busy?'正在开始':`开始，${chosen.length} 个人评审`}</button></PanelButtons></Panel>;
}
