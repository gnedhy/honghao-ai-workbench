import {useReducer,useState,type SetStateAction} from 'react';

/** 还没确认的卡片：离开这一页先收着，回来接着看；只在这次打开期间记着。place 是哪个聊天、哪一页。 */
const cards=new Map<string,unknown>();
export function useHeldCard<T extends object>(place:string):[T|null,(next:SetStateAction<T|null>)=>void]{
  const [,draw]=useReducer((count:number)=>count+1,0),now=(cards.get(place) as T|undefined)??null;
  return [now,next=>{
    const old=(cards.get(place) as T|undefined)??null,value=typeof next==='function'?next(old):next;
    if(value===old)return;
    if(value)cards.set(place,value);else cards.delete(place);
    draw();
  }];
}

/** 卡片上改过的内容跟着卡片走：card 是同一张卡，重新画出来时还是改过的样子。 */
const edits=new WeakMap<object,Map<string,unknown>>();
export function useCardState<T>(card:object,name:string,first:()=>T):[T,(next:SetStateAction<T>)=>void]{
  const [value,setValue]=useState<T>(()=>{const kept=edits.get(card);return kept?.has(name)?kept.get(name) as T:first();});
  return [value,next=>setValue(old=>{
    const now=typeof next==='function'?(next as (old:T)=>T)(old):next;
    if(!edits.has(card))edits.set(card,new Map());
    edits.get(card)!.set(name,now);return now;
  })];
}
