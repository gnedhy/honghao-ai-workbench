import {useCallback,useEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {inWecom} from './fileFacts';
import {connectWecom,leaveWecom,readWecom,type Wecom} from './wecomApi';
import './wecomLink.css';

export const said=(reason:unknown)=>reason instanceof Error?reason.message:'网络可能断了，再试一次';

/** 连自己的企业微信，插件页和主页卡片共用。way：电脑扫码；手机在企业微信里打开的直接授权；手机浏览器里连不了，只能提示换个地方。 */
export function useWecomLink(owner:string){
  const [state,setState]=useState<Wecom|null>(null),[scan,setScan]=useState(false),[lost,setLost]=useState(false),[turn,setTurn]=useState(0),phone=useSheetMode();
  const shown=useRef(scan);shown.current=scan;
  useEffect(()=>{const stop=new AbortController();setLost(false);void readWecom(owner,stop.signal).then(setState,()=>{if(!stop.signal.aborted)setLost(true);});return()=>stop.abort();},[owner,turn]);
  const waiting=state?.state==='waiting',way:'scan'|'tap'|'none'=!phone?'scan':inWecom()?'tap':'none';
  // 等授权的时候隔两秒看一次，连上了自己收起来
  useEffect(()=>{
    if(!waiting)return;
    const stop=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const look=async()=>{
      try{
        const next=await readWecom(owner,stop.signal);if(stop.signal.aborted)return;
        setState(next);if(next.state==='connected'){if(shown.current)setScan(false);toast('企业微信连上了');return;}
      }catch{if(stop.signal.aborted)return;}
      timer=setTimeout(()=>void look(),2000);
    };
    timer=setTimeout(()=>void look(),2000);
    const back=()=>{if(!document.hidden){clearTimeout(timer);void look();}};
    document.addEventListener('visibilitychange',back);
    return()=>{stop.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',back);};
  },[waiting,owner]);
  const connect=async()=>{
    setScan(true);setState({state:'off'});
    try{
      const next=await connectWecom(owner);setState(next);
      if(next.state==='connected')setScan(false);
      // 手机上直接去授权；没跳过去的，弹窗里还有按钮
      else if(way==='tap'&&next.link&&shown.current)window.open(next.link,'_blank','noreferrer');
    }catch(reason){setState({state:'failed',message:said(reason)});}
  };
  const close=useCallback(()=>{setScan(false);setState(now=>{if(now?.state!=='waiting'&&now?.state!=='failed')return now;void leaveWecom(owner,true).catch(()=>{});return {state:'off'};});},[owner]);
  return {state,setState,lost,way,scan,connect,close,retry:()=>setTurn(count=>count+1)};
}

export function WecomScan({link}:{link:ReturnType<typeof useWecomLink>}){
  const {state,way}=link,waiting=state?.state==='waiting';
  return link.scan?<DialogPane label="连接企业微信" className="wecom-scan" onClose={link.close} header={shut=><><b>连接企业微信</b><span className="pane__gap"/><PaneClose onClick={shut}/></>}>
    <div className="pane__body" tabIndex={-1} aria-live="polite">
      {state?.state==='failed'?<><p>{state.message}</p><button type="button" className="pane-act is-main" onClick={()=>void link.connect()}>再试一次</button></>
        :way==='tap'?<><p>在打开的页面里点同意就好</p>{waiting?<a className="pane-act is-main" href={state.link} target="_blank" rel="noreferrer">去同意</a>:<button type="button" className="pane-act is-main" disabled>正在准备</button>}</>
        :<><div className="wecom-scan__code">{waiting?<img src={state.qr} alt="连接企业微信的二维码"/>:<i className="pane-spin" role="status" aria-label="正在准备二维码"/>}</div><p>用企业微信扫一扫</p></>}
      <small>连的是你自己的企业微信，别人用不到。<br/>要发、要改、要删的，AI 先问你。</small>
    </div>
  </DialogPane>:null;
}
