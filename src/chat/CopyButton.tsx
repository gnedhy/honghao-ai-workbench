import {useEffect,useState} from 'react';
import {Check,Copy} from '../icons';
import {copyText} from '../copyText';
import {toast} from '../components/Toaster';

/** 点一下就复制，图标变成勾，过一会儿变回来。text 在点击时才取，长回复不用提前整理。 */
export function CopyButton({label,text}:{label:string;text:()=>string}){
  const [done,setDone]=useState(false);
  useEffect(()=>{if(!done)return;const timer=window.setTimeout(()=>setDone(false),1500);return()=>window.clearTimeout(timer);},[done]);
  const copy=async()=>{try{await copyText(text());setDone(true);toast('已复制',{tone:'success'});}catch{toast('没复制上，选中文字再复制',{tone:'error'});}};
  return <button className="message-body__copy" type="button" aria-label={label} data-tooltip="复制" data-done={done||undefined} onClick={()=>void copy()}>{done?<Check size={18}/>:<Copy size={18}/>}</button>;
}
