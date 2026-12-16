import {useLayoutEffect,useRef,type RefObject} from 'react';
import {Eye,LoaderCircle,PenLine,Puzzle,RotateCw,Sparkles,X} from 'lucide-react';
import {libraryGlyph} from './FileIcons';
import './skillTextField.css';

// prompt 有值时是预设提示词胶囊：正文里只占 title，发送和编辑时换成完整 prompt。
// file 为 true 时是附件胶囊：正文里只占文件名，发送时去掉，文件随 file_ids 发送。
export type InlineSkillRef={id:string;title:string;icon_url?:string;slug?:string;start:number;prompt?:string;file?:boolean};
export type InlineFileState={path:string;glyph:string;state:string;meta:string;thumb:string|null;previewable:boolean;removable:boolean;error:string|null};
export type InlineFileAction='preview'|'retry'|'remove';
export type DraftSelection={start:number;end:number};

type Props={
  value:string;refs:InlineSkillRef[];onEdit:(value:string,refs:InlineSkillRef[])=>void;
  selection:RefObject<DraftSelection>;restoreSelection?:number;editorRef:RefObject<HTMLElement|null>;
  label:string;placeholder:string;readOnly?:boolean;locked?:boolean;maxLength:number;
  onSubmit?:()=>void;onRemove:(id:string)=>void;onExpand?:(id:string)=>void;
  fileState?:(id:string)=>InlineFileState|null;onFileAction?:(id:string,action:InlineFileAction)=>void;
};

// Chromium needs an editable caret stop between adjacent non-editable nodes.
const stop='\u200b';
function plainText(root:Node):string {
  if(root.nodeName==='BR')return '\n';
  if(root instanceof Text)return root.data;
  // 文件胶囊只显示主名，但在草稿里仍占完整文件名的长度；量起点时 Range 克隆出的空壳胶囊不算
  if(root instanceof HTMLElement&&root.dataset.skill&&root.dataset.name!==undefined)return root.hasChildNodes()?root.dataset.name:'';
  const text=Array.from(root.childNodes,plainText).join('');
  return root instanceof HTMLElement&&root.hasAttribute('data-caret')&&text.startsWith(stop)?text.slice(1):text;
}

function offsetOf(root:HTMLElement,node:Node,offset:number) {
  const range=document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node,offset);
  return plainText(range.cloneContents()).length;
}

function readCaret(root:HTMLElement) {
  const current=window.getSelection();
  if(!current?.rangeCount)return;
  const range=current.getRangeAt(0);
  if(root.contains(range.commonAncestorContainer))return {
    start:offsetOf(root,range.startContainer,range.startOffset),
    end:offsetOf(root,range.endContainer,range.endOffset)
  };
}

function putCaret(root:HTMLElement,caret:DraftSelection) {
  function point(index:number):[Node,number] {
    for(let i=0;i<root.childNodes.length;i++) {
      const child=root.childNodes[i];
      const size=plainText(child).length;
      if(child instanceof HTMLElement&&child.hasAttribute('data-caret')&&child.firstChild instanceof Text&&index<=size){
        return [child.firstChild,Math.min(child.firstChild.length,index+Number(child.firstChild.data.startsWith(stop)))];
      }
      if(child.nodeType===Node.TEXT_NODE&&index<=size)return [child,index];
      if(index<size)return [root,i];
      index-=size;
    }
    return [root,root.childNodes.length];
  }
  const range=document.createRange();
  range.setStart(...point(caret.start));
  range.setEnd(...point(caret.end));
  const current=window.getSelection();
  current?.removeAllRanges();
  current?.addRange(range);
}

const FILE_STEM=14;
export function SkillTextField({value,refs,onEdit,selection,restoreSelection,editorRef,
  label,placeholder,readOnly,locked,maxLength,onSubmit,onRemove,onExpand,fileState,onFileAction}:Props) {
  const template=useRef<HTMLButtonElement>(null);
  const promptTemplate=useRef<HTMLSpanElement>(null);
  const fileTemplate=useRef<HTMLSpanElement>(null);
  const composing=useRef(false);
  const moveCaret=useRef(false);

  function readRefs(root:HTMLElement) {
    return Array.from(root.querySelectorAll<HTMLElement>('[data-skill]')).flatMap(button=>{
      const skill=refs.find(row=>row.id===button.dataset.skill);
      return skill?[{...skill,start:offsetOf(root,button,0)}]:[];
    });
  }

  function paint(root:HTMLElement) {
    const content=document.createDocumentFragment();
    function appendText(text:string) {
      text.split('\n').forEach((line,i)=>{
        if(i)content.append(document.createElement('br'));
        if(line)content.append(line);
        else{
          const span=document.createElement('span');span.dataset.caret='';span.textContent=stop;content.append(span);
        }
      });
    }
    let offset=0;
    const off=Boolean(readOnly||locked);
    for(const skill of refs){
      appendText(value.slice(offset,skill.start));
      if(skill.file){
        const chip=fileTemplate.current!.cloneNode(true) as HTMLSpanElement;
        chip.dataset.skill=skill.id;chip.dataset.locked=String(off);chip.dataset.name=skill.title;
        // 胶囊只显示文件主名（类型看图标），过长时保留开头和末尾四个字：「开头几个字…最终版」；完整名字悬停可见。按字数截，省略号紧贴文字
        const name=document.createElement('span');name.className='inline-file__name';name.dataset.tooltip=skill.title;
        const dot=skill.title.lastIndexOf('.'),cut=dot>0&&skill.title.length-dot<=8?dot:skill.title.length;
        const base=[...skill.title.slice(0,cut)],stem=document.createElement('span');stem.textContent=base.length>FILE_STEM?base.slice(0,FILE_STEM-5).join('')+'…'+base.slice(-4).join(''):base.join('');name.append(stem);
        chip.insertBefore(name,chip.querySelector('.inline-file__meta'));
        content.append(chip);
        offset=skill.start+skill.title.length;
        continue;
      }
      if(skill.prompt!==undefined){
        const chip=promptTemplate.current!.cloneNode(true) as HTMLSpanElement;
        chip.dataset.skill=skill.id;chip.dataset.locked=String(off);chip.title=skill.prompt;
        const name=document.createElement('span');name.className='inline-prompt__name';name.textContent=skill.title;
        chip.insertBefore(name,chip.querySelector('.inline-prompt__actions'));
        chip.querySelectorAll('button').forEach(button=>{button.disabled=off;});
        content.append(chip);
        offset=skill.start+skill.title.length;
        continue;
      }
      const button=template.current!.cloneNode(true) as HTMLButtonElement;
      button.dataset.skill=skill.id;
      if(skill.slug)button.dataset.slug=skill.slug;
      button.disabled=off;button.dataset.locked=String(off);
      button.setAttribute('aria-label','移除技能 '+skill.title);
      const name=document.createElement('span');name.textContent=skill.title;button.append(name);
      if(skill.icon_url){
        const image=document.createElement('img');
        image.alt='';image.draggable=false;image.src=skill.icon_url;
        button.querySelector('.composer__project-icon-default')!.replaceChildren(image);
      }
      content.append(button);
      offset=skill.start+skill.title.length;
    }
    appendText(value.slice(offset));
    root.replaceChildren(content);
  }

  useLayoutEffect(()=>{
    const root=editorRef.current!;
    if(composing.current)return;
    const live=readRefs(root);
    if(plainText(root)!==value||live.length!==refs.length||live.some((row,i)=>row.id!==refs[i].id||row.start!==refs[i].start)
        ||root.querySelectorAll('[data-skill]').length!==refs.length
        ||(refs.length>0&&root.querySelector<HTMLElement>('[data-skill]')?.dataset.locked!==String(Boolean(readOnly||locked)))) {
      const focused=document.activeElement===root;
      paint(root);
      if(focused)putCaret(root,selection.current);
    }
    if(moveCaret.current){putCaret(root,selection.current);moveCaret.current=false;}
  });

  // 附件状态随上传变化，只更新属性，不重绘正文（状态文字走 ::after，不计入正文）
  useLayoutEffect(()=>{
    const off=Boolean(readOnly||locked);
    for(const chip of editorRef.current?.querySelectorAll<HTMLElement>('.inline-file[data-skill]')??[]){
      const info=fileState?.(chip.dataset.skill!);if(!info)continue;
      chip.dataset.state=info.state;chip.title=info.error?`${info.path}：${info.error}`:info.path;
      chip.querySelector<HTMLElement>('.inline-file__meta')!.dataset.meta=info.meta;
      const glyph=chip.querySelector('.inline-file__type use')!;const href=libraryGlyph(info.glyph);if(glyph.getAttribute('href')!==href)glyph.setAttribute('href',href);
      const image=chip.querySelector('img')!;
      if(info.thumb){if(image.getAttribute('src')!==info.thumb)image.src=info.thumb;image.hidden=false;}else image.hidden=true;
      const button=(action:InlineFileAction)=>chip.querySelector<HTMLButtonElement>(`[data-file-action="${action}"]`)!;
      button('preview').hidden=!info.previewable;button('preview').disabled=Boolean(readOnly);button('preview').setAttribute('aria-label','预览 '+info.path);
      button('retry').hidden=info.state!=='failed';button('retry').disabled=off;button('retry').setAttribute('aria-label','重新上传 '+info.path);
      button('remove').disabled=off||!info.removable;button('remove').setAttribute('aria-label','移除 '+info.path);
    }
  });

  useLayoutEffect(()=>{
    if(restoreSelection===undefined)return;
    const root=editorRef.current!;
    const caret={...selection.current};
    function focus(){root.focus({preventScroll:true});putCaret(root,caret);selection.current=caret;}
    focus();
    // The drawer opens its native modal after its children have mounted.
    if(root.closest('dialog')){
      const frame=requestAnimationFrame(focus);
      return ()=>cancelAnimationFrame(frame);
    }
  },[restoreSelection,editorRef,selection]);

  function rememberCaret(){
    const root=editorRef.current!;
    const caret=readCaret(root);
    if(caret&&document.activeElement===root)selection.current=caret;
  }

  // Programmatic edits replace the whole reference when a range meets either edge.
  function replace(text:string,range:DraftSelection) {
    let {start,end}=range;
    for(const ref of refs){
      const beyond=ref.start+ref.title.length;
      if(start<beyond&&end>ref.start){
        if(locked)return;
        start=Math.min(start,ref.start);end=Math.max(end,beyond);
      }
    }
    const insert=text.slice(0,Math.max(0,maxLength-value.length+end-start));
    const rest=refs.filter(ref=>ref.start<start||ref.start>=end).map(ref=>
      ref.start>=end?{...ref,start:ref.start+insert.length-end+start}:ref);
    selection.current={start:start+insert.length,end:start+insert.length};
    moveCaret.current=true;
    onEdit(value.slice(0,start)+insert+value.slice(end),rest);
  }

  function changed(){
    const root=editorRef.current!;
    if(composing.current)return;
    const text=plainText(root);
    const live=readRefs(root);
    if(readOnly||text.length>maxLength||(locked&&live.length!==refs.length)){
      paint(root);putCaret(root,selection.current);return;
    }
    rememberCaret();
    onEdit(text,live);
  }

  function erase(backwards:boolean,caret:DraftSelection) {
    if(caret.start!==caret.end){replace('',caret);return true;}
    const ref=refs.find(row=>(backwards?row.start+row.title.length:row.start)===caret.start);
    if(ref){replace('',{start:ref.start,end:ref.start+ref.title.length});return true;}
    const left=backwards?caret.start-1:caret.start;
    if(value[left]==='\n'){replace('',{start:left,end:left+1});return true;}
    return false;
  }

  useLayoutEffect(()=>{
    const root=editorRef.current!;
    // Soft keyboards may issue editing intents without a keydown.
    function before(event:InputEvent) {
      if(!event.cancelable||event.isComposing||readOnly)return;
      const caret=readCaret(root)??selection.current;
      if(event.inputType==='insertParagraph'||event.inputType==='insertLineBreak'){
        event.preventDefault();
        if(onSubmit&&event.inputType==='insertParagraph')onSubmit();else replace('\n',caret);
      }else if((event.inputType==='deleteContentBackward'||event.inputType==='deleteContentForward')
          &&erase(event.inputType==='deleteContentBackward',caret))event.preventDefault();
    }
    root.addEventListener('beforeinput',before);
    return ()=>root.removeEventListener('beforeinput',before);
  });

  return <><span hidden><button ref={template} type="button" contentEditable={false} className="inline-skill composer__project--selected">
    <span className="composer__project-icon" aria-hidden="true"><span className="composer__project-icon-default"><Puzzle size={14}/></span><span className="composer__project-icon-remove"><X size={14} strokeWidth={1.75}/></span></span>
  </button><span ref={promptTemplate} contentEditable={false} className="inline-prompt">
    <span className="inline-prompt__icon" aria-hidden="true"><Sparkles size={11} strokeWidth={2}/></span>
    <span className="inline-prompt__actions"><button type="button" data-prompt-action="edit" aria-label="展开编辑提示词" title="展开编辑"><PenLine size={14}/></button><button type="button" data-prompt-action="remove" aria-label="删除提示词" title="删除"><X size={14}/></button></span>
  </span><span ref={fileTemplate} contentEditable={false} className="inline-file">
    <span className="inline-file__media" aria-hidden="true"><img alt="" draggable={false} hidden/><svg className="inline-file__type" width={16} height={16}><use/></svg><LoaderCircle size={14} className="composer__busy inline-file__spinner"/></span>
    <small className="inline-file__meta"/>
    <span className="inline-prompt__actions inline-file__actions"><button type="button" data-file-action="preview" data-tooltip="预览"><Eye size={14}/></button><button type="button" data-file-action="retry" data-tooltip="重新上传" hidden><RotateCw size={14}/></button><button type="button" data-file-action="remove" data-tooltip="移除"><X size={14}/></button></span>
  </span></span><div ref={node=>{editorRef.current=node;}} className="skill-text-field" role="textbox"
    aria-label={label} aria-multiline="true" aria-readonly={readOnly} aria-placeholder={placeholder}
    contentEditable={readOnly?false:'plaintext-only'} tabIndex={0} spellCheck
    onSelect={rememberCaret} onInput={changed}
    onCopy={event=>{
      const caret=readCaret(event.currentTarget);
      if(caret){event.preventDefault();event.clipboardData.setData('text/plain',value.slice(caret.start,caret.end));}
    }}
    onCut={event=>{
      const caret=readCaret(event.currentTarget);
      if(caret){
        event.preventDefault();event.clipboardData.setData('text/plain',value.slice(caret.start,caret.end));
        if(!readOnly)replace('',caret);
      }
    }}
    onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;changed();}}
    onClick={event=>{
      const fileAction=(event.target as Element).closest<HTMLButtonElement>('button[data-file-action]');
      if(fileAction){
        const id=fileAction.closest<HTMLElement>('[data-skill]')?.dataset.skill;
        if(id&&!fileAction.disabled){
          const ref=refs.find(row=>row.id===id);
          if(fileAction.dataset.fileAction==='remove'&&ref){event.currentTarget.focus({preventScroll:true});selection.current={start:ref.start,end:ref.start};moveCaret.current=true;}
          onFileAction?.(id,fileAction.dataset.fileAction as InlineFileAction);
        }
        return;
      }
      const action=(event.target as Element).closest<HTMLButtonElement>('button[data-prompt-action]');
      if(action){
        const ref=refs.find(row=>row.id===action.closest<HTMLElement>('[data-skill]')?.dataset.skill);
        if(ref&&!readOnly&&!locked){
          event.currentTarget.focus({preventScroll:true});
          if(action.dataset.promptAction==='edit'&&onExpand){selection.current={start:ref.start+(ref.prompt??'').length,end:ref.start+(ref.prompt??'').length};moveCaret.current=true;onExpand(ref.id);}
          else{selection.current={start:ref.start,end:ref.start};moveCaret.current=true;onRemove(ref.id);}
        }
        return;
      }
      const button=(event.target as Element).closest<HTMLButtonElement>('button[data-skill]');
      if(button&&!readOnly&&!locked){
        const ref=refs.find(row=>row.id===button.dataset.skill);
        if(ref){
          event.currentTarget.focus({preventScroll:true});
          selection.current={start:ref.start,end:ref.start};
          moveCaret.current=true;onRemove(ref.id);
        }
      }
    }}
    onPaste={event=>{
      event.preventDefault();
      if(!readOnly)replace(event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n'),readCaret(event.currentTarget)??selection.current);
    }}
    onKeyDown={event=>{
      if(readOnly||event.nativeEvent.isComposing||event.keyCode===229||event.target!==event.currentTarget)return;
      const caret=readCaret(event.currentTarget)??selection.current;
      if(event.key==='Enter'){
        event.preventDefault();
        if(onSubmit&&!event.shiftKey)onSubmit();else replace('\n',caret);
      }else if(event.key==='Backspace'||event.key==='Delete'){
        if(!event.altKey&&!event.ctrlKey&&!event.metaKey&&erase(event.key==='Backspace',caret))event.preventDefault();
      }
    }}/>
  </>;
}
