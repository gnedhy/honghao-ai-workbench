import type {} from 'remark-parse';
import type {Options} from 'react-markdown';
import {gfmFromMarkdown} from 'mdast-util-gfm';
import {gfm} from 'micromark-extension-gfm';

// Reading only: reuse remark-gfm's parsers without loading its Markdown serializer.
export const markdownPlugins:NonNullable<Options['remarkPlugins']>=[function(){
  const data=this.data();
  (data.micromarkExtensions??=[]).push(gfm());
  (data.fromMarkdownExtensions??=[]).push(gfmFromMarkdown());
},
// 几张图各写一段时并到一起，好排成一格一格
()=>(tree:unknown)=>{
  type Node={type:string;value?:string;children?:Node[]};
  const root=tree as Node,only=(node?:Node)=>node?.type==='paragraph'&&node.children!.some(child=>child.type==='image')&&node.children!.every(child=>child.type==='image'||child.type==='break'||child.type==='text'&&!child.value!.trim());
  root.children=root.children!.reduce<Node[]>((rows,node)=>{const last=rows.at(-1);if(only(node)&&only(last))last!.children!.push(...node.children!);else rows.push(node);return rows;},[]);
}];
