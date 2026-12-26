import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import {ArrowUpRight,Award,Check,Clock3,CornerDownLeft,Image as ImageIcon,MapPin} from 'lucide-react';
import {fetchJson} from '../api';
import {array,Chip,records,text,type Tone} from './visualParts';
import {safeLink} from './visualBlocks';
import ImagePreview,{type PreviewImage} from './ImagePreview';
import {ReplyMessage} from './replyFiles';

// 联网找到的地点、产品、新闻、活动。图片在回答写完后按名称去找，找不到就放图标
type Look='pick'|'detail'|'wall'|'news'|'events'|'kinds'|'trip';
const LOOKS:Look[]=['pick','detail','wall','news','events','kinds','trip'];
export const readLook=(value:unknown):Look=>LOOKS.find(look=>look===value)??'kinds';
export type Item={name:string;image:string;url:string|null;note:string;price:string;label:string;icon:string;date:string;place:string;source:string;time:string;day:string;tags:string[]};
export const readItems=(value:unknown):Item[]=>records(value).map(item=>({...Object.fromEntries(['name','image','note','price','label','icon','date','place','source','time','day'].map(key=>[key,text(item[key])])),url:safeLink(item.url),tags:array(item.tags).map(text).filter(Boolean)} as Item)).filter(item=>item.name);

type Found={title:string;page:string}[];
const searches=new Map<string,Promise<Found>>();
const path=(id:string,index:number|null,query:string,loose:boolean)=>`/api/feedback/answers/${encodeURIComponent(id)}/pictures${index===null?'':'/'+index}?${new URLSearchParams({q:query,...(loose&&{loose:'true'})})}`;
const search=(id:string,query:string,loose:boolean)=>{const key=path(id,null,query,loose);let found=searches.get(key);if(!found){searches.set(key,found=fetchJson<Found>(key));found.catch(()=>searches.delete(key));}return found;};
const host=(value:string|null)=>{try{return new URL(value!).hostname.replace(/^(www|m)\./,'');}catch{return '';}};
/** 新闻配图只用同一个网站上的，其余取第几张；找不到返回 -1 */
export const choose=(found:Found,index:number,page?:string|null)=>page===undefined?(index<found.length?index:-1):(exact=>exact>=0?exact:found.findIndex(row=>!!host(page)&&host(row.page)===host(page)))(found.findIndex(row=>!!page&&row.page===page));

const Zoom=createContext<(image:PreviewImage)=>void>(()=>{});
function Picture({item,index=0,loose=false,page,icon}:{item:Item;index?:number;loose?:boolean;page?:string|null;icon?:ReactNode}) {
  const {id,pending}=useContext(ReplyMessage),zoom=useContext(Zoom),query=item.image,able=!!id&&!pending&&query.length>1&&query.length<=60;
  const [src,setSrc]=useState<string|null>(null),[done,setDone]=useState(false);
  useEffect(()=>{
    if(!able)return;let live=true;setDone(false);
    search(id!,query,loose).then(found=>{if(!live)return;const at=choose(found,index,page);if(at<0)setDone(true);else setSrc(path(id!,at,query,loose));},()=>{if(live)setDone(true);});
    return ()=>{live=false;};
  },[able,id,query,loose,index,page]);
  if(src&&!done)return <button type="button" className="vz-photo" aria-label={`放大看图：${item.name}`} onClick={()=>zoom({src,alt:item.name})}><img src={src} alt={item.name} loading="lazy" onError={()=>setDone(true)}/></button>;
  return <div className="vz-photo" data-wait={(pending||able&&!done)||undefined} data-none aria-hidden="true">{icon??<ImageIcon size={20} strokeWidth={1.75}/>}</div>;
}
const TONES:Tone[]=['warn','good','lead'];
const Go=({item}:{item:Item})=>item.url&&<a className="vz-go" href={item.url} target="_blank" rel="noreferrer noopener" aria-label={`打开来源：${item.name}`}><ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true"/></a>;
const line=(...parts:string[])=>parts.filter(Boolean).join(' · ');
type Draw=(name:string)=>ReactNode;

const Label=({item,tone,icon}:{item:Item;tone:Tone;icon:Draw})=>item.label&&<Chip tone={tone}>{item.icon&&icon(item.icon)}{item.label}</Chip>;
const Tile=({item,at,icon}:{item:Item;at:number;icon:Draw})=><article className="vz-tile"><Picture item={item} icon={item.icon&&icon(item.icon)}/><Label item={item} tone={TONES[at%3]} icon={icon}/><Go item={item}/><div><h4>{item.name}</h4><p>{line(item.note)}{item.note&&item.price&&' · '}{item.price&&<b>{item.price}</b>}</p></div></article>;
function Pick({items,icon}:{items:Item[];icon:Draw}) {
  const [best,...rest]=items,{ask}=useContext(ReplyMessage);
  return <><article className="vz-pick"><Picture item={best} icon={best.icon&&icon(best.icon)}/><div><Chip tone="warn"><Award size={14} strokeWidth={1.75} aria-hidden="true"/>{best.label||'首选'}</Chip><h4>{best.name}</h4>{best.price&&<p><b>{best.price}</b></p>}{best.note&&<p>{best.note}</p>}
    {best.tags.length>0&&<ul>{best.tags.map(tag=><li key={tag}>{tag}</li>)}</ul>}
    <footer>{best.url&&<a className="primary-button" href={best.url} target="_blank" rel="noreferrer noopener">查看详情</a>}{ask&&<button type="button" className="secondary-button" onClick={()=>ask(`详细说说${best.name}`)}><CornerDownLeft size={14} strokeWidth={1.75} aria-hidden="true"/>继续问</button>}</footer>{best.source&&<small>{best.source}</small>}</div></article>
    {rest.length>0&&<div className="vz-tiles" data-count={rest.length}>{rest.map((item,index)=><Tile key={index} item={item} at={index} icon={icon}/>)}</div>}</>;
}
const Detail=({items,icon}:{items:Item[];icon:Draw})=>{const item=items[0];return <><div className="vz-shots">{[0,1,2].map(index=><Picture key={index} item={item} index={index} icon={item.icon&&icon(item.icon)}/>)}</div>
  {item.tags.length>0&&<ul className="vz-points">{item.tags.map((tag,index)=><li key={tag}><Chip tone={TONES[index%3]}>{index%2?<Clock3 size={14} strokeWidth={1.75} aria-hidden="true"/>:<Check size={14} strokeWidth={1.75} aria-hidden="true"/>}</Chip>{tag}</li>)}</ul>}</>;};
// 同一个词找出来的图依次往后取，不重复
const Wall=({items}:{items:Item[]})=><div className="vz-wall" data-count={Math.min(items.length,6)}>{items.map((item,index)=><figure key={index}><Picture loose item={item} index={items.slice(0,index).filter(other=>other.image===item.image).length}/><figcaption>{item.name}</figcaption></figure>)}</div>;
const News=({items}:{items:Item[]})=>{const [lead,...rest]=items;return <div className="vz-news" data-single={!rest.length||undefined}><article className="vz-news__lead"><Picture item={lead} page={lead.url}/><div><span>{line(lead.source,lead.date)}</span><h4>{lead.name}</h4>{lead.note&&<p>{lead.note}</p>}</div><Go item={lead}/></article>
  {rest.length>0&&<ul>{rest.map((item,index)=><li key={index}><Picture item={item} page={item.url}/><div><h4>{item.url?<a href={item.url} target="_blank" rel="noreferrer noopener">{item.name}</a>:item.name}</h4><p>{line(item.source,item.date)}</p></div></li>)}</ul>}</div>;};
/** “3 月 10–13 日”拆成上下两行 */
export const splitDate=(value:string)=>{const found=value.match(/^(?:\d{4}\s*年\s*)?(\d{1,2}\s*月)\s*(\d.*?)\s*日?$/);return found?[found[1].replace(/(\d)月/,'$1 月'),found[2].replace(/\s*日?\s*[-–至~]\s*/,'–')]:['',value];};
const Events=({items,icon}:{items:Item[];icon:Draw})=><ul className="vz-events">{items.map((item,index)=>{const [month,day]=splitDate(item.date);return <li key={index}><time data-tone={TONES[index%3]} data-long={day.length>6||undefined}>{month&&<span>{month}</span>}<b>{day||'待定'}</b></time><div><h4>{item.url?<a href={item.url} target="_blank" rel="noreferrer noopener">{item.name}</a>:item.name}</h4>{(item.place||item.note)&&<p>{item.place&&<MapPin size={14} strokeWidth={1.75} aria-hidden="true"/>}{line(item.place,item.note)}</p>}</div><Label item={item} tone={TONES[index%3]} icon={icon}/></li>;})}</ul>;
const Trip=({items,icon}:{items:Item[];icon:Draw})=>{const days=[...new Set(items.map(item=>item.day))];return <div className="vz-trip" data-count={days.length}>{days.map(day=><section key={day}>{day&&<h4>{day}</h4>}<ol>{items.filter(item=>item.day===day).map((item,index)=><li key={index}><time>{item.time}</time><i aria-hidden="true"/><Picture item={item} icon={item.icon&&icon(item.icon)}/><div><h5>{item.url?<a href={item.url} target="_blank" rel="noreferrer noopener">{item.name}</a>:item.name}</h5><p>{line(item.note,item.price)}</p></div></li>)}</ol></section>)}</div>;};

export function Cards({look,items,icon}:{look:Look;items:unknown;icon:Draw}) {
  const rows=useMemo(()=>readItems(items),[items]),[image,setImage]=useState<PreviewImage|null>(null);
  if(!rows.length)return null;
  return <Zoom value={setImage}><div className="vz-cards">{look==='pick'?<Pick items={rows} icon={icon}/>:look==='detail'?<Detail items={rows} icon={icon}/>:look==='wall'?<Wall items={rows}/>:look==='news'?<News items={rows}/>:look==='events'?<Events items={rows} icon={icon}/>:look==='trip'?<Trip items={rows} icon={icon}/>:<div className="vz-tiles" data-count={rows.length}>{rows.map((item,index)=><Tile key={index} item={item} at={index} icon={icon}/>)}</div>}</div>{image&&<ImagePreview {...image} onClose={()=>setImage(null)}/>}</Zoom>;
}
