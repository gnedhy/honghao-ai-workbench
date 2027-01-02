import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import Markdown from 'react-markdown';
import {markdownPlugins} from './markdownPlugins';

/** Markdown 文件排好版再显示，不把 #、| 这些符号露出来；不载入文件里写的外部图片。 */
export function markdownPart(text:string){
  const box=document.createElement('div'),root=createRoot(box);
  flushSync(()=>root.render(<Markdown remarkPlugins={markdownPlugins} disallowedElements={['img']} components={{
    a:({href,children})=><a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
    table:({children})=><div className="scroll"><table>{children}</table></div>,
  }}>{text}</Markdown>));
  const part=document.createDocumentFragment();part.append(...[...box.childNodes].map(node=>node.cloneNode(true)));
  root.unmount();return part;
}
