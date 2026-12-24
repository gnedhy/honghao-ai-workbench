import {useEffect,useState} from 'react';
import {Check,Copy} from 'lucide-react';
import {copyText} from '../copyText';

/** 点一下就复制，图标和提示连成一块小标签展开，过后缩回图标，不挤动其他按钮。side 是展开方向：靠右边缘时往左展开，标签里仍是勾在左、字在右。text 在点击时才取，长回复不用提前整理。 */
export function CopyButton({label,text,side='right'}:{label:string;text:()=>string;side?:'left'|'right'}){
  const [result,setResult]=useState<{ok:boolean;closing?:boolean}|null>(null);
  // 缩回的动画走完再撤掉提示
  useEffect(()=>{if(!result)return;const timer=window.setTimeout(()=>setResult(result.closing?null:{...result,closing:true}),result.closing?180:result.ok?1500:4000);return()=>window.clearTimeout(timer);},[result]);
  const copy=async()=>{try{await copyText(text());setResult({ok:true});}catch{setResult({ok:false});}};
  const icon=result?.ok?<Check size={14}/>:<Copy size={14}/>;
  return <span className="copy-button" data-side={side}>
    <button className="icon-button message-body__copy" type="button" aria-label={label} data-tooltip={result?undefined:label} onClick={()=>void copy()}>{icon}</button>
    <span role="status">{result&&<span className="copy-button__tip" data-failed={result.ok?undefined:true} data-closing={result.closing}>{side==='left'&&<span className="message-body__copy" aria-hidden="true">{icon}</span>}{result.ok?'已复制':'复制失败，请选中文字复制'}</span>}</span>
  </span>;
}
