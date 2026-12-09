import {useLayoutEffect,useRef,type RefObject} from 'react';
import {Puzzle,X} from 'lucide-react';
import './skillTextField.css';

export type InlineSkillRef={id:string;title:string;icon_url?:string;slug?:string;start:number};
export type DraftSelection={start:number;end:number};

type Props={
  value:string;refs:InlineSkillRef[];onEdit:(value:string,refs:InlineSkillRef[])=>void;
  selection:RefObject<DraftSelection>;restoreSelection?:number;editorRef:RefObject<HTMLElement|null>;
  label:string;placeholder:string;readOnly?:boolean;locked?:boolean;maxLength:number;
  onSubmit?:()=>void;onRemove:(id:string)=>void;
};

// Chromium needs an editable caret stop between adjacent non-editable nodes.
const stop='\u200b';
function plainText(root:Node):string {
  if(root.nodeName==='BR')return '\n';
  if(root instanceof Text)return root.data;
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

export function SkillTextField({value,refs,onEdit,selection,restoreSelection,editorRef,
  label,placeholder,readOnly,locked,maxLength,onSubmit,onRemove}:Props) {
  const template=useRef<HTMLButtonElement>(null);
  const composing=useRef(false);
  const moveCaret=useRef(false);

  function readRefs(root:HTMLElement) {
    return Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-skill]')).flatMap(button=>{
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
    for(const skill of refs){
      appendText(value.slice(offset,skill.start));
      const button=template.current!.cloneNode(true) as HTMLButtonElement;
      button.dataset.skill=skill.id;
      if(skill.slug)button.dataset.slug=skill.slug;
      button.disabled=Boolean(readOnly||locked);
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
        ||root.querySelectorAll('button').length!==refs.length
        ||(refs.length>0&&root.querySelector('button')?.disabled!==Boolean(readOnly||locked))) {
      const focused=document.activeElement===root;
      paint(root);
      if(focused)putCaret(root,selection.current);
    }
    if(moveCaret.current){putCaret(root,selection.current);moveCaret.current=false;}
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
  </button></span><div ref={node=>{editorRef.current=node;}} className="skill-text-field" role="textbox"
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
