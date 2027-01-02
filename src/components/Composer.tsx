import './composer.css';
import {ArrowUp,LoaderCircle,Quote,Square,X} from '../icons';
import {useComposerShape} from '../chat/cardMotion';
import {useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {LibraryIcon} from './FileIcons';
import {useSheetMode} from './sheet';
import {useMeasuredContent} from './Interaction';

function GrowingDraft({value,onChange,onSubmit,label,readOnly,maxLength,oneRow,wide,onWide,onSize}: {
  value:string;onChange:(value:string)=>void;onSubmit:()=>void;label:string;readOnly?:boolean;maxLength:number;/** 现在排成一行 */oneRow:boolean;/** 点了展开：框变高，回车只换行 */wide:boolean;onWide:(wide:boolean)=>void;/** 内容多高、一行放不放得下 */onSize:(height:number,wraps:boolean)=>void;
}) {
  const {contentRef,height}=useMeasuredContent(),probe=useMeasuredContent();
  const report=useRef(onSize);report.current=onSize;
  useLayoutEffect(()=>report.current(height,probe.height>1),[height,probe.height]);
  return <><div ref={probe.contentRef} className="draft-probe" aria-hidden="true">{value}</div>
  <div className="draft-field">
    <div ref={contentRef} className="draft-measure" aria-hidden="true">{value}</div>
    <textarea rows={1} aria-label={label} readOnly={readOnly} maxLength={maxLength} value={value} onChange={event=>onChange(event.currentTarget.value)}
      style={oneRow?{overflowY:'hidden'}:undefined}
      onKeyDown={event=>{if(!wide&&event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();onSubmit();}}}/>
  </div>
  {(wide||height>120)&&<button type="button" className="icon-button draft-expand" aria-label={wide?'收起':'展开'} data-tooltip={wide?'收起':'展开'} aria-expanded={wide} onClick={()=>onWide(!wide)}><LibraryIcon name={wide?'shrink':'expand'} size={18}/></button>}
  {value.length>=maxLength*.9&&<small className="draft-count">{value.length.toLocaleString()} / {maxLength.toLocaleString()}</small>}</>;
}

/** 输入框里「+」右边的小牌：选好的技能，开着的计划、目标模式，点叉去掉。 */
export function RemovableTag({label,action,icon,disabled,onRemove,busy,description}: {
  label:string;action:string;icon:ReactNode;disabled:boolean;onRemove:()=>void;busy?:boolean;description?:string;
}) {
  return <span className="composer__tag" title={description}>{icon}<span>{label}</span>
    <button type="button" aria-label={action} aria-busy={busy} disabled={disabled} onClick={onRemove}><X size={14}/></button></span>;
}

/**
 * 全站只有这一个输入框。主页两行、聊天一行起、页面底部收成一行；手机上没点进去时都是一行。
 * 点进去或有内容才展开，模型和发送这时出现。
 */
export function Composer({place,placeholder,value,onChange,onSubmit,onStop,steering,stopDisabled,busy,disabled,readOnly,saving=false,tags,quote,onUnquote,files,maxLength=10000,modelControl,fileControl}: {
  place:'home'|'chat'|'page';placeholder:string;value:string;onChange:(value:string)=>void;onSubmit:()=>void;
  steering?:boolean;onStop?:()=>void;stopDisabled?:boolean;busy?:boolean;disabled?:boolean;readOnly?:boolean;saving?:boolean;
  /** 选好的技能和模式，在「+」右边 */
  tags?:ReactNode;
  /** 引用的一段话，在文字上面；下面再是选好的文件 */
  quote?:string;onUnquote?:()=>void;files?:ReactNode;
  maxLength?:number;
  modelControl?:ReactNode;fileControl?:ReactNode;
}) {
  const phone=useSheetMode();
  const [live,setLive]=useState(false),[wide,setWide]=useState(false),[size,setSize]=useState({height:0,wraps:false});
  const text=value.trim(),filled=value.length>0,extra=Boolean(quote||files||tags);
  const canSubmit=text.length>0&&text.length<=maxLength&&!busy&&(steering||(!onStop&&!disabled&&!saving));
  const sendLabel=steering?'补充一句':'发送';
  // 电脑上页面底部的框，点进去还是一行；写满一行才变高
  const single=place==='page'&&!phone&&!size.wraps&&!extra;
  const tall=!single&&(live||filled||extra||!phone&&place!=='page');
  const shape=tall?'tall':single&&(live||filled)?'one':'rest';
  const sendIcon=<ArrowUp size={20}/>;
  // 发出去或清空后回到原来的大小
  if(wide&&!filled)setWide(false);
  const height=Math.max(place==='home'&&!phone?48:26,Math.min(size.height,208));
  const shell=useRef<HTMLDivElement>(null);useComposerShape(shell);
  return <div className="conversation-composer">
    <div ref={shell} className="composer" data-place={place} data-shape={shape} data-live={live||undefined} data-filled={filled||undefined} data-wide={wide||undefined} data-running={onStop?'':undefined}
      style={{'--draft':wide?'min(520px, 100dvh - 260px - var(--keyboard-inset, 0px))':`${height}px`,'--above':`${(quote?44:0)+(files?44:0)}px`} as CSSProperties}
      onFocus={event=>{if((event.target as Element).matches('textarea'))setLive(true);}}
      onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setLive(false);}}
      onMouseDown={event=>{
        // 点「+」、模型、发送时光标留在字里，框和键盘不会忽上忽下
        if(document.activeElement?.matches('.composer textarea')&&!(event.target as Element).closest('textarea,input,dialog'))event.preventDefault();
      }}
      onClick={event=>{if(event.target===event.currentTarget)event.currentTarget.querySelector<HTMLElement>('.draft-field textarea')?.focus();}}>
      {quote&&<div className="composer-quote"><Quote size={16} aria-hidden="true"/><p title={quote}>{quote}</p><button type="button" className="icon-button" aria-label="取消引用" data-tooltip="取消引用" onClick={onUnquote}><X size={14}/></button></div>}
      {files}
      <GrowingDraft label="输入消息" oneRow={!tall} wide={wide} onWide={setWide} onSize={(next,wraps)=>setSize(old=>old.height===next&&old.wraps===wraps?old:{height:next,wraps})}
        value={value} readOnly={readOnly} maxLength={maxLength} onChange={onChange} onSubmit={()=>{if(canSubmit)onSubmit();}}/>
      <span key={placeholder} className="composer__hint" aria-hidden="true">{placeholder}</span>
      {place==='page'&&shape==='rest'&&<kbd aria-hidden="true">Tab</kbd>}
      <div className="composer__left">{fileControl}{tags}</div>
      <div className="composer__right">{modelControl}
        {steering&&text&&<button className="composer__send" type="button" disabled={!canSubmit} aria-label={sendLabel} data-tooltip={sendLabel} onClick={onSubmit}>{sendIcon}</button>}
        <button className="composer__send composer__submit" type="button" aria-busy={busy} aria-label={onStop?'停止执行':sendLabel} title={onStop?'停止回复':undefined}
          disabled={onStop?readOnly||stopDisabled:!canSubmit} onClick={onStop??onSubmit}>
          {busy&&(!onStop||stopDisabled)?<LoaderCircle size={18} className="composer__busy"/>:onStop?<Square size={14} fill="currentColor"/>:sendIcon}</button>
      </div>
    </div>
  </div>;
}
