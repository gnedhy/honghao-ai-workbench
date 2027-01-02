import {useLayoutEffect,useRef} from 'react';
import {lessMotion} from '../motion';
import {MOVE,roll} from './settle';
import './rolling.css';

/** 会变的数字：只滚变了的那一位。name 换了就不滚，免得把两个不同的数接在一起。 */
export function Rolling({value,name='',as:Tag='span',className}:{value:number;name?:string;as?:'span'|'b'|'strong';className?:string}) {
  const node=useRef<HTMLElement>(null),old=useRef({value,name});
  useLayoutEffect(()=>{const was=old.current;old.current={value,name};if(was.value!==value&&was.name===name&&node.current)roll(node.current,String(was.value),String(value));},[value,name]);
  return <Tag ref={node as never} className={className}>{String(value)}</Tag>;
}
/** 进度条里做完的那一段，变长变短时滑过去 */
export function RollingBar({width,className}:{width:number;className?:string}) {
  const node=useRef<HTMLElement>(null),old=useRef(width);
  useLayoutEffect(()=>{const was=old.current;old.current=width;if(was!==width&&!lessMotion())node.current?.animate([{width:`${was}%`},{width:`${width}%`}],MOVE.count);},[width]);
  return <i ref={node} className={className} style={{width:`${width}%`}}/>;
}
