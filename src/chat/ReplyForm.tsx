import {createContext,useContext,useState,type CSSProperties,type ReactNode,type RefObject} from 'react';
import {useTriggerAction} from '@openuidev/react-lang';
import {Check,ChevronDown} from '../icons';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {QuickDay} from '../workbenches/workManagementDates';
import {dayLabel} from '../workbenches/workManagementShared';
import {ReplyMessage} from './replyFiles';
import {array,number,text} from './visualParts';
import './chatWork.css';

type Props=Record<string,unknown>;
type Item={type:string;typeName:string;props:Props};
type Line={id:string;values:unknown[]};
type Value=string|string[]|number|number[]|{from:string;to:string}|Record<string,boolean>|Line[];
type Values=Record<string,Value>;
/** 提交时填了什么；发送那一步从这里取 */
export const Filled=createContext<RefObject<Record<string,unknown>|undefined>|null>(null);

const items=(value:unknown)=>array(value).flat().filter((item):item is Item=>!!item&&typeof item==='object'&&!!(item as Item).props);
/** 一个值和一组值都当成一组读 */
const each=(value:unknown)=>Array.isArray(value)?value.flat():value===undefined||value===null||value===''?[]:[value];
const YOURS='你来定，按最可能的情况做，做完写明用了什么。';
type Option={value:string;label:string;note?:string;top?:unknown};
type Kind='options'|'tiles'|'menu'|'day'|'days'|'switches'|'slider'|'line'|'area'|'table';
type Field={name:string;label:string;hint:string;kind:Kind;many:boolean;options:Option[];props:Props;start:Value|undefined};
export const fieldKinds:Record<string,Kind>={Chips:'options',RadioGroup:'options',CheckBoxGroup:'options',OptionCards:'tiles',Select:'menu',DatePicker:'day',SwitchGroup:'switches',Slider:'slider',Input:'line',TextArea:'area',EditableTable:'table'};

function readField(control:Item):Field[]{
  const inner=control.typeName==='FormControl'?items([control.props.input])[0]:control,named=inner&&fieldKinds[inner.typeName];if(!named)return [];
  const {props}=inner,name=text(props.name)||text(control.props.label),many=inner.typeName==='CheckBoxGroup'||(named==='options'||named==='tiles')&&inner.typeName!=='RadioGroup'&&props.type==='multiple'||inner.typeName==='Chips'&&props.type!=='single';
  const options=items(props.items).map(({props:item})=>{const label=text(item.label??item.title??item.name??item.value);return {value:inner.typeName==='CheckBoxGroup'||inner.typeName==='SwitchGroup'?text(item.name)||label:text(item.value)||label,label,note:text(item.description??item.subtitle)||undefined,top:item.topContent};});
  const given=props.defaultValue??props.value,on=items(props.items).filter(item=>item.props.defaultChecked===true).map(item=>text(item.props.name));
  const start:Value|undefined=named==='table'?array(props.data).filter(row=>row&&typeof row==='object').map((row,index)=>({id:text((row as Props).id)||String(index),values:array((row as Props).values)}))
    :named==='slider'?(each(given).length>1?each(given).map(value=>number(value)??0):number(each(given)[0])??number(props.min)??0)
    :named==='switches'?Object.fromEntries(options.map(option=>[option.value,on.includes(option.value)]))
    :many?(given!==undefined&&given!==null?each(given).map(text):on.length?on:undefined):typeof given==='string'?given:Array.isArray(given)&&given.length?text(given[0]):undefined;
  return [{name,label:text(control.props.label)||name,hint:text(control.props.hint),kind:named==='day'&&props.mode==='range'?'days':named,many,options,props,start}];
}
const filled=(value:Value|undefined)=>value!==undefined&&value!==''&&(typeof value!=='object'||(Array.isArray(value)?value.length>0:'from' in value?Boolean(value.from||value.to):Object.values(value).some(Boolean)));

/** 之后那句话是不是这张表发出去的；是的话把填的内容读回来 */
function readAnswer(answer:string,fields:Field[],label:string):{values:Values;said:string}{
  const [first,...rest]=answer.split('\n');
  if(first.trim()===label&&rest.join('\n').trim()===YOURS)return {values:{},said:'让 AI 定'};
  const rows=new Map<string,string>();let at='';
  if(first.trim()===label)for(const line of rest){const match=line.match(/^- (.+?)：(.*)$/),field=match&&fields.find(one=>one.name===match[1]);if(field){at=field.name;rows.set(at,match[2]);}else if(at)rows.set(at,rows.get(at)+'\n'+line);}
  if(!rows.size)return {values:{},said:''};
  const values:Values={};
  for(const field of fields){const raw=rows.get(field.name);if(raw===undefined)continue;
    values[field.name]=field.kind==='table'?[...raw.matchAll(/^ {2}- (.*?)、?$/gm)].map((match,index)=>({id:String(index),values:match[1].split(' | ').map(value=>value==='空'?'':value)}))
      :field.kind==='switches'?Object.fromEntries(field.options.map(option=>[option.value,raw.split('、').includes(option.value)]))
      :field.kind==='days'?{from:raw.split(' 至 ')[0],to:raw.split(' 至 ')[1]??''}:field.kind==='slider'?raw.includes('、')?raw.split('、').map(Number):Number(raw):field.many?raw.split('、'):raw;}
  const nice=(field:Field)=>{const raw=rows.get(field.name);return raw===undefined?[]:[field.kind==='table'?`${(values[field.name] as Line[]).length} 行${field.label}`:field.kind==='day'?dayLabel(raw):field.kind==='slider'?`${field.label} ${raw}`:raw.replace(/\s*\n\s*/g,' ')];};
  return {values,said:(fields.every(field=>field.kind==='table')?'已核对 ':'已选 ')+fields.flatMap(nice).join('、')};
}

/** 自己写的那一项：不在给的选项里的都算 */
function Options({field,value,disabled,onChange}:{field:Field;value:Value|undefined;disabled:boolean;onChange:(value:Value)=>void}) {
  const chosen=each(value).map(text),known=field.options.map(option=>option.value),own=chosen.find(item=>!known.includes(item))??'',listed=chosen.filter(item=>known.includes(item));
  const pick=(item:string)=>onChange(field.many?chosen.includes(item)?chosen.filter(one=>one!==item):[...listed,item,...(own?[own]:[])]:chosen.includes(item)?'':item);
  return <div className="ask-form__options">{field.options.map(option=><button type="button" key={option.value} aria-pressed={chosen.includes(option.value)} disabled={disabled} onClick={()=>pick(option.value)}>{option.label}{option.note&&option.note!==option.label&&<small>{option.note}</small>}</button>)}
    {!(disabled&&!own)&&<input type="text" placeholder="补充" aria-label={`${field.label}，自己写`} maxLength={200} disabled={disabled} value={own} onChange={event=>{const said=event.target.value;onChange(field.many?[...listed,...(said?[said]:[])]:said);}}/>}</div>;
}
function Tiles({field,value,disabled,onChange,draw}:{field:Field;value:Value|undefined;disabled:boolean;onChange:(value:Value)=>void;draw:(value:unknown)=>ReactNode}) {
  const chosen=each(value).map(text);
  return <div className="ask-form__tiles">{field.options.map(option=>{const on=chosen.includes(option.value);return <button type="button" key={option.value} aria-pressed={on} disabled={disabled} onClick={()=>onChange(field.many?on?chosen.filter(item=>item!==option.value):[...chosen,option.value]:on?'':option.value)}>
    {option.top!==undefined&&option.top!==null&&<i aria-hidden="true">{draw(option.top)}</i>}<span>{option.label}{option.note&&<small>{option.note}</small>}</span></button>;})}</div>;
}
const Down=()=><ChevronDown size={16} aria-hidden="true"/>;
const Day=({label,value,disabled,onChange,empty='选日期'}:{label:string;value:string;disabled:boolean;onChange:(value:string)=>void;empty?:string})=><QuickDay label={label} none="不选" value={value} disabled={disabled} onChange={onChange} display={<><span data-empty={!value||undefined}>{value?dayLabel(value):empty}</span><Down/></>}/>;

function Sheet({field,value,disabled,onChange}:{field:Field;value:Line[];disabled:boolean;onChange:(value:Value)=>void}) {
  const columns=array(field.props.columns) as Props[];
  const put=(row:number,at:number,next:unknown)=>onChange(value.map((line,index)=>index===row?{...line,values:columns.map((_,place)=>place===at?next:line.values[place]??'')}:line));
  return <div className="ask-form__sheet"><table><thead><tr>{columns.map((column,index)=><th key={index} data-number={column.type==='number'||undefined}>{text(column.header)||text(column.key)}</th>)}</tr></thead>
    <tbody>{value.map((line,row)=><tr key={line.id}>{columns.map((column,at)=>{const said=text(line.values[at]),label=`第 ${row+1} 行，${text(column.header)||text(column.key)}`,options=items(column.options).length?[]:(array(column.options) as Props[]).map(option=>({value:text(option.value),label:text(option.label)||text(option.value)}));
      return <td key={at} data-number={column.type==='number'||undefined}>{column.type==='date-single'?<Day label={label} value={/^\d{4}-\d\d-\d\d$/.test(said)?said:''} empty={said||'选日期'} disabled={disabled} onChange={next=>put(row,at,next)}/>
        :column.type==='select'&&options.length?<WorkbenchOptionMenu label={label} value={said} options={options} disabled={disabled} onSelect={next=>put(row,at,next)} display={<><span data-empty={!said||undefined}>{options.find(option=>option.value===said)?.label??(said||'选一个')}</span><Down/></>}/>
        :<input type="text" inputMode={column.type==='number'?'decimal':undefined} aria-label={label} placeholder="填" disabled={disabled} data-fill={column.type==='number'||!text((field.start as Line[])[row]?.values[at])||undefined} value={said} size={Math.max(3,Math.min(24,[...said].length+1))}
          onChange={event=>put(row,at,event.target.value)} onBlur={event=>{const typed=event.target.value.trim().replace(/,/g,'');if(column.type==='number'&&typed&&Number.isFinite(Number(typed)))put(row,at,Number(typed));}}/>}</td>;})}</tr>)}</tbody></table></div>;
}

/** AI 在聊天里请人补信息的表：和「AI 问你」同一张卡。填好发出去就是下一句话，之后收成一行 */
export function ReplyForm({props,draw,live}:{props:Props;draw:(value:unknown)=>ReactNode;live:boolean}) {
  const {ask,answer}=useContext(ReplyMessage),slot=useContext(Filled),fire=useTriggerAction();
  const [touched,setTouched]=useState<Values>({}),[open,setOpen]=useState(false);
  const fields=items(props.fields).flatMap(readField),given=props.buttons as Item|undefined,buttons=items(given?.typeName==='Buttons'?given.props.buttons:given);
  const main=buttons.find(button=>!button.props.variant||button.props.variant==='primary')??buttons[0],label=text(main?.props.label)||'就按这个',others=buttons.filter(button=>button!==main);
  const past=answer===undefined?null:readAnswer(answer,fields,label),locked=live||!ask;
  const values:Values=past?.values??Object.fromEntries(fields.flatMap(({name,start})=>{const value=name in touched?touched[name]:start;return value===undefined?[]:[[name,value]];}));
  const send=(button?:Item)=>{if(slot)slot.current={[text(props.name)||'form']:Object.fromEntries(fields.flatMap(({name})=>filled(values[name])?[[name,values[name]]]:[]))};fire(text(button?.props.label)||label,text(props.name)||'form',button?.props.action as never);};
  const short=(field?:Field)=>!!field&&(['menu','day','line'] as Kind[]).includes(field.kind);
  const groups:Field[][]=[];for(const field of fields){const last=groups.at(-1);if(last?.length===1&&short(last[0])&&short(field))last.push(field);else groups.push([field]);}
  const one=(field:Field)=>{
    const value=values[field.name],set=(next:Value)=>setTouched(current=>({...current,[field.name]:next})),said=typeof value==='string'?value:'',{props:own}=field;
    const more=field.many&&field.options.length>1?'可多选':'',alone=field.kind==='switches'&&field.options.length===1;
    const hint=field.kind==='line'?text(own.placeholder).length:0;
    // 提示较长时要够宽才并排，不够就各占一行
    return <div key={field.name} style={hint>7?{flexBasis:hint*16+32}:undefined} role="group" aria-label={field.label} data-kind={field.kind}>{!alone&&<p>{field.label}{(more||field.hint)&&<small>{[more,field.hint].filter(Boolean).join('，')}</small>}{field.kind==='slider'&&<output>{each(value).join(' 到 ')}</output>}</p>}
      {field.kind==='options'?<Options field={field} value={value} disabled={locked} onChange={set}/>:field.kind==='tiles'?<Tiles field={field} value={value} disabled={locked} onChange={set} draw={draw}/>
      :field.kind==='menu'?<div className="ask-form__pick"><WorkbenchOptionMenu label={field.label} value={said} options={field.options.map(({value:item,label:name})=>({value:item,label:name}))} disabled={locked} matchAnchorWidth onSelect={set} display={<><span data-empty={!said||undefined}>{field.options.find(option=>option.value===said)?.label??(said||text(own.placeholder)||'选一个')}</span><Down/></>}/></div>
      :field.kind==='day'?<div className="ask-form__pick"><Day label={field.label} value={said} disabled={locked} onChange={set}/></div>
      :field.kind==='days'?(()=>{const span=value&&typeof value==='object'&&'from' in value?value as {from:string;to:string}:{from:'',to:''},order=(from:string,to:string)=>set(from&&to&&from>to?{from:to,to:from}:{from,to});return <div className="ask-form__pick"><Day label={`${field.label}，从哪天`} value={span.from} empty="从哪天" disabled={locked} onChange={next=>order(next,span.to)}/><Day label={`${field.label}，到哪天`} value={span.to} empty="到哪天" disabled={locked} onChange={next=>order(span.from,next)}/></div>;})()
      :field.kind==='switches'?field.options.map(option=>{const on=value as Record<string,boolean>|undefined;return <button type="button" key={option.value} className="ask-form__switch" role="switch" aria-checked={Boolean(on?.[option.value])} disabled={locked} onClick={()=>set({...on,[option.value]:!on?.[option.value]})}><span>{option.label}{option.note&&<small>{option.note}</small>}</span><i aria-hidden="true"/></button>;})
      :field.kind==='slider'?(()=>{const low=number(own.min)??0,high=number(own.max)??100,all=each(value).map(item=>number(item)??low);return all.map((item,index)=><input key={index} type="range" className="ask-form__range" min={low} max={high} step={number(own.step)??1} value={item} disabled={locked} aria-label={all.length>1?`${field.label}，${index?'最大':'最小'}`:field.label} style={{'--at':`${(item-low)/((high-low)||1)*100}%`} as CSSProperties} onChange={event=>{const next=Number(event.target.value);set(all.length>1?all.map((old,place)=>place===index?next:old).sort((a,b)=>a-b):next);}}/>);})()
      :field.kind==='area'?<textarea aria-label={field.label} placeholder={text(own.placeholder)} maxLength={4000} disabled={locked} value={said} onChange={event=>set(event.target.value)}/>
      :field.kind==='table'?<Sheet field={field} value={(value as Line[]|undefined)??[]} disabled={locked} onChange={set}/>
      :<input className="ask-form__line" type="text" inputMode={own.type==='number'?'decimal':undefined} aria-label={field.label} placeholder={text(own.placeholder)} maxLength={400} disabled={locked} value={said} onChange={event=>set(event.target.value)}/>}</div>;
  };
  if(!fields.length)return null;
  const form=<form className="ask-form" aria-label={text(props.name)||label} onSubmit={event=>{event.preventDefault();if(!locked)send(main);}}>
    {groups.map((group,index)=>group.length>1?<div className="ask-form__pair" key={index}>{group.map(one)}</div>:one(group[0]))}
    {!past&&(live||ask)&&<footer>{others.length?others.map((button,index)=><button type="button" key={index} disabled={locked} onClick={()=>send(button)}>{text(button.props.label)}</button>):<button type="button" disabled={locked} onClick={()=>ask?.(`${label}\n${YOURS}`)}>你来定</button>}
      <button type="submit" data-main disabled={locked||!fields.some(field=>filled(values[field.name]))}>{label}</button></footer>}</form>;
  const wide=fields.some(field=>field.kind==='table'&&array(field.props.columns).length>4)||undefined;
  if(past)return <section className="chat-work ask-past" data-state={open?undefined:'line'} data-wide={open&&wide}><button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{past.said?<Check size={18} aria-hidden="true"/>:null}<span>{past.said||`问过 ${fields.map(field=>field.label).join('、')}`}</span><ChevronDown size={16} aria-hidden="true"/></button>{open&&form}</section>;
  return <section className="chat-work" data-wide={wide}>{form}</section>;
}
