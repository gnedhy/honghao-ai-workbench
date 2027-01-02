import {useLayoutEffect,useRef,type RefObject} from 'react';
import {lessMotion} from '../motion';
import type {Conversation,Project} from '../types';
import {MOVE,SPRING} from './settle';

type Seen={chats:Map<string,string|null>;projects:Set<string>;tops:Map<string,number>};

/** 侧栏里新来的行：归进项目的聊天落下来，新项目撑开；「最近」里有新回复的挪到最上面，其余跟着让位。 */
export function useSidebarRows(navigation:RefObject<HTMLElement|null>,chats:Conversation[],projects:Project[],ready:boolean){
  const old=useRef<Seen|null>(null);
  useLayoutEffect(()=>{
    const nav=navigation.current;if(!nav||!ready)return;
    const rows=[...nav.querySelectorAll<HTMLElement>('[data-row^="c-"]')],was=old.current;
    // 量位置会让整页重新排版：行和顺序都没变时，上次量的还能用
    const same=was?.tops.size===rows.length&&[...was.tops.keys()].every((key,at)=>key===rows[at].dataset.row),start=same?0:rows[0]?.parentElement?.getBoundingClientRect().top??0;
    const tops=same?was.tops:new Map(rows.map(row=>[row.dataset.row!,row.getBoundingClientRect().top-start]));
    old.current={chats:new Map(chats.map(row=>[row.id,row.project_id??null])),projects:new Set(projects.map(row=>row.id)),tops};
    if(!was||lessMotion())return;
    const at=(key:string)=>nav.querySelector<HTMLElement>(`[data-row="${key}"]`);
    for(const row of projects)if(!was.projects.has(row.id)){const line=at(row.id);line?.animate([{height:0,minHeight:0,opacity:0,overflow:'hidden'},{height:`${line.offsetHeight}px`,opacity:1,overflow:'hidden'}],{duration:260,easing:MOVE.show.easing});}
    for(const row of chats)if(row.project_id&&was.chats.get(row.id)!==row.project_id&&(was.chats.has(row.id)||chats.length-was.chats.size===1))at('p-'+row.id)?.animate([{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'none'}],{duration:240,easing:'ease-out'});
    // 只有顺序真的变了才让位；收起展开、归档各有自己的动法
    const shared=[...tops.keys()].filter(key=>was.tops.has(key)),before=[...was.tops.keys()].filter(key=>tops.has(key)),fresh=[...tops.keys()][0];
    if(shared.join()===before.join()&&(!fresh||was.tops.has(fresh)||!was.tops.size))return;
    for(const row of rows){const from=was.tops.get(row.dataset.row!),to=tops.get(row.dataset.row!)!;if(from!==undefined&&Math.abs(from-to)>1)row.animate([{transform:`translateY(${from-to}px)`},{transform:'none'}],SPRING.move);}
  },[navigation,chats,projects,ready]);
}
