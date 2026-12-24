// 案例介绍的编辑稿：步骤和场景带固定编号，增删、对比、还原都按编号认，不受顺序影响。
// AI 改完后只记「哪几处变了」，还原时从改之前那份取回来。
import type {AirPlaybook} from './airesultsData';

export type Story={main_kind?:string;before_text?:string;after_text?:string;playbook?:AirPlaybook|null};
export type Step={id:number;step:string;title:string;tag:string;value:string;human:boolean;icon:string};
export type Scene={id:number;name:string;cells:Record<number,string>};
export type TextKey='before'|'after'|'fig'|'unit'|'note'|'summary'|'pattern'|'watch'|'pain'|'change'|'icon';
export type Doc=Record<TextKey,string>&{kind:string;steps:Step[];scenes:Scene[]};
/** AI 改完的结果：steps、scenes 写明每一项是原来的第几项，新加的是 null。 */
export type Revision={story:Story;steps:(number|null)[];scenes:(number|null)[];missing:string};

let last=0;
export const newId=()=>++last;
export const blankStep=():Step=>({id:newId(),step:'',title:'',tag:'',value:'',human:false,icon:''});

/** steps、scenes 给出沿用的编号；不给就都编新的。 */
export function docOf(story:Story|null,kind:string,ids?:{steps:(number|undefined)[];scenes:(number|undefined)[]}):Doc{
 const book=story?.playbook??{},cover=book.cover;
 const steps=(book.nodes??[]).map((text,n)=>{const human=text.startsWith('!'),[step='',title='',tag='',value='',icon='']=(human?text.slice(1):text).split('|');return {id:ids?.steps[n]??newId(),step,title,tag,value,human,icon};});
 return {kind:story?.main_kind??kind,before:story?.before_text??'',after:story?.after_text??'',fig:cover?.fig??'',unit:cover?.unit??'',note:cover?.note??'',
  pain:cover?.pain??'',change:cover?.change??'',icon:cover?.icon??'',summary:book.summary??'',pattern:book.pattern??'',watch:book.watch??'',steps,
  scenes:(book.scenes??[]).map(([name='',...cells],n)=>({id:ids?.scenes[n]??newId(),name,cells:Object.fromEntries(steps.map((step,k)=>[step.id,cells[k]??'']))}))};
}
const cell=(text:string)=>text.trim().replace(/\|/g,'／').replace(/^!+/,'');
/** 去掉没写内容的步骤和没起名的场景。 */
export const tidy=(doc:Doc):Doc=>({...doc,steps:doc.steps.filter(x=>x.title.trim()||x.step.trim()),scenes:doc.scenes.filter(x=>x.name.trim())});
/** 变回保存用的写法。 */
export function storyOf(raw:Doc):Story&{playbook:AirPlaybook}{
 const doc=tidy(raw);
 return {main_kind:doc.kind,before_text:doc.before.trim(),after_text:doc.after.trim(),playbook:{summary:doc.summary.trim(),pattern:doc.pattern.trim(),watch:doc.watch.trim(),
  nodes:doc.steps.map(x=>(x.human?'!':'')+[x.step||x.title,x.title||x.step,x.tag,x.value,x.icon].map(cell).join('|')),
  scenes:doc.scenes.map(scene=>[scene.name.trim(),...doc.steps.map(x=>(scene.cells[x.id]??'').trim())]),
  cover:{icon:doc.icon,pain:doc.pain.trim(),change:doc.change.trim(),fig:doc.fig.trim(),unit:doc.unit.trim(),note:doc.note.trim(),flow:doc.steps.map(x=>cell(x.title||x.step))}}};
}
/** 用模型的结果替换编辑稿；base 必须是发给模型的那一份（tidy 过）。 */
export const revised=(base:Doc,result:Revision):Doc=>({...docOf(result.story,base.kind,{steps:result.steps.map(n=>n===null?undefined:base.steps[n]?.id),scenes:result.scenes.map(n=>n===null?undefined:base.scenes[n]?.id)}),
 kind:base.kind,fig:base.fig,unit:base.unit});

const TEXTS:TextKey[]=['before','after','note','summary','pattern','watch','pain','change','icon'];
const FIELDS=['step','title','tag','value','human','icon'] as const;
/** 变了的地方：文字用字段名；step／scene 是新加或改过的，gone／lost 是去掉的；cell 是对照表的一格；order 是只调了顺序。 */
export function changes(base:Doc,next:Doc):string[]{
 const found:string[]=TEXTS.filter(key=>base[key]!==next[key]);
 const old=new Map(base.steps.map(x=>[x.id,x])),scenes=new Map(base.scenes.map(x=>[x.id,x]));
 for(const x of next.steps){const was=old.get(x.id);if(!was||FIELDS.some(key=>was[key]!==x[key]))found.push(`step:${x.id}`);}
 for(const x of base.steps)if(!next.steps.some(y=>y.id===x.id))found.push(`gone:${x.id}`);
 const kept=(doc:Doc,other:Doc)=>doc.steps.filter(x=>other.steps.some(y=>y.id===x.id)).map(x=>x.id).join();
 if(kept(base,next)!==kept(next,base))found.push('order');
 for(const x of next.scenes){const was=scenes.get(x.id);
  if(!was||was.name!==x.name)found.push(`scene:${x.id}`);
  if(was)for(const step of next.steps)if(old.has(step.id)&&(was.cells[step.id]??'')!==(x.cells[step.id]??''))found.push(`cell:${x.id}:${step.id}`);}
 for(const x of base.scenes)if(!next.scenes.some(y=>y.id===x.id))found.push(`lost:${x.id}`);
 return found;
}
/** 放回原来的位置：跟在原来排在它前面、现在还在的那一项后面。 */
function putBack<T extends {id:number}>(list:T[],base:T[],item:T):T[]{
 const before=base.slice(0,base.findIndex(x=>x.id===item.id)).reverse().find(x=>list.some(y=>y.id===x.id));
 const at=before?list.findIndex(x=>x.id===before.id)+1:0;
 return [...list.slice(0,at),item,...list.slice(at)];
}
/** 把一处改动还原成 base 里的样子。 */
export function revert(doc:Doc,base:Doc,key:string):Doc{
 const [kind,a,b]=key.split(':'),id=Number(a);
 const step=base.steps.find(x=>x.id===id),scene=base.scenes.find(x=>x.id===id);
 if(kind==='step')return {...doc,steps:step?doc.steps.map(x=>x.id===id?step:x):doc.steps.filter(x=>x.id!==id)};
 if(kind==='gone'&&step)return {...doc,steps:putBack(doc.steps,base.steps,step),scenes:doc.scenes.map(x=>({...x,cells:{...x.cells,[id]:base.scenes.find(y=>y.id===x.id)?.cells[id]??''}}))};
 if(kind==='order'){const at=(x:Step)=>base.steps.findIndex(y=>y.id===x.id);return {...doc,steps:[...doc.steps].sort((x,y)=>at(x)<0||at(y)<0?0:at(x)-at(y))};}
 if(kind==='scene')return {...doc,scenes:scene?doc.scenes.map(x=>x.id===id?{...x,name:scene.name}:x):doc.scenes.filter(x=>x.id!==id)};
 if(kind==='lost'&&scene)return {...doc,scenes:putBack(doc.scenes,base.scenes,scene)};
 if(kind==='cell')return {...doc,scenes:doc.scenes.map(x=>x.id===id?{...x,cells:{...x.cells,[Number(b)]:scene?.cells[Number(b)]??''}}:x)};
 return {...doc,[key]:base[key as TextKey]};
}
/** 选中的部分换成接口认的写法：编号变成第几项。 */
export const targetOf=(doc:Doc,key:string)=>{const [kind,a,b]=key.split(':');const step=(id:string)=>doc.steps.findIndex(x=>x.id===Number(id)),scene=(id:string)=>doc.scenes.findIndex(x=>x.id===Number(id));
 return kind==='step'?`step:${step(a)}`:kind==='scene'?`scene:${scene(a)}`:kind==='cell'?`cell:${scene(a)}:${step(b)}`:key;};
/** 一处所在的卡片。 */
export const cardOf=(key:string)=>{const kind=key.split(':')[0];return ['before','after','note'].includes(kind)?'overview':['summary','step'].includes(kind)?'idea':['pattern','watch','scene','cell'].includes(kind)?'reuse':'';};
