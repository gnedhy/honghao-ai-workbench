// 选负责人：新建时选、已有任务里指派，项目也用它。能选谁由后台给。
import {useState,type ReactNode} from 'react';
import {Check,SearchX} from 'lucide-react';
import type {WorkPerson} from '../api';
import {SearchField} from '../components/SearchField';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState} from '../components/WorkbenchLayout';

export function PersonMenu({people,value,name,disabled=false,label='负责人',display=name,onSelect}:{people:WorkPerson[];value?:string;name:string;disabled?:boolean;label?:string;display?:ReactNode;onSelect:(person:WorkPerson)=>void}) {
 const [query,setQuery]=useState(''),word=query.trim().toLowerCase();
 const shown=people.filter(person=>(person.name+' '+person.department).toLowerCase().includes(word));
 return <WorkbenchOptionMenu label={label} value="" options={[]} onSelect={()=>{}} onOpen={()=>setQuery('')} side="right" keepOpenOnContentChange className="wm-people" disabled={disabled} display={display}>
  {people.length>8&&<SearchField label="搜索姓名、部门" placeholder="搜索姓名、部门" value={query} onValue={setQuery} className="search-field--compact wm-filter-search"/>}
  {shown.map(person=><button type="button" key={person.id} data-option={person.id} aria-pressed={person.id===value} onClick={event=>{onSelect(person);const menu=event.currentTarget.closest('details');if(menu){menu.open=false;menu.querySelector('summary')?.focus({preventScroll:true});}}}>
   <span className="workbench-option-label"><span>{person.name}{person.department&&<small className="workbench-option-description">{person.department}</small>}</span></span>{person.id===value&&<Check size={14}/>}</button>)}
  {!shown.length&&<EmptyState inline icon={SearchX} title="没有找到"/>}
 </WorkbenchOptionMenu>;
}
