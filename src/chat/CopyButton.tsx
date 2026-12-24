import {useEffect,useState} from 'react';
import {Check,Copy} from 'lucide-react';
import {copyText} from '../copyText';

/** 点一下就复制，并在图标旁提示结果；提示浮在旁边，不挤动其他按钮。text 在点击时才取，长回复不用提前整理。 */
export function CopyButton({label,text,side='right'}:{label:string;text:()=>string;side?:'left'|'right'}){
  const [result,setResult]=useState<{ok:boolean}|null>(null);
  useEffect(()=>{if(!result)return;const timer=window.setTimeout(()=>setResult(null),result.ok?1500:4000);return()=>window.clearTimeout(timer);},[result]);
  const copy=async()=>{try{await copyText(text());setResult({ok:true});}catch{setResult({ok:false});}};
  return <span className="copy-button" data-side={side}>
    <button className="icon-button message-body__copy" type="button" aria-label={label} data-tooltip={result?undefined:label} onClick={()=>void copy()}>{result?.ok?<Check size={14}/>:<Copy size={14}/>}</button>
    <span className="copy-button__status" role="status">{result&&<span className="copy-button__tip" data-failed={result.ok?undefined:true}>{result.ok?'复制成功':'复制失败，请选中文字复制'}</span>}</span>
  </span>;
}
