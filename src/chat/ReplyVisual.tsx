import {isValidElement,cloneElement,memo,useContext,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactElement,type ReactNode} from 'react';
import {createLibrary,createParser,defineComponent,Renderer,useIsStreaming,type ActionEvent} from '@openuidev/react-lang';
import {CircleCheck,CircleX,Info,TriangleAlert} from '../icons';
import {z} from 'zod/v4';
import {openuiChatLibrary} from '@openuidev/react-ui/genui-lib';
import {ThemeProvider} from '@openuidev/react-ui/ThemeProvider';
import './openuiStyles.css';
import {actionMessage,cleanProps,placed,safeLink,type Theme} from './visualBlocks';
import {array,BarCell,barMax,Bridge,color as tone,Compare,describe,format,keysOf,Legend,Lines,Metrics,number,Plan,planState,Rank,readBridge,readMetric,readPlan,readRank,records,Status,text,Trend,type Row} from './visualParts';
import {Causes,Control,Funnel,Gantt,Heat,Moments,readCauses,readControl,readDays,readFunnel,readGantt,readHeat,readMoments,readShift,readStep,Shift,Tags} from './visualPlots';
import {boardRead,readPeriod,summaryText} from './boardData';
import {Board,Checklist,Gauges,Hero,Lanes,Panel,readChecks,readGauges,readLanes,readStages,Stages} from './visualBoard';
import {SalesBoard} from './salesBoard';
import {Cards,readItems,readLook} from './visualCards';
import {InPicture,ReplyMessage} from './replyFiles';
import {fieldKinds,Filled,ReplyForm} from './ReplyForm';
import './ReplyVisual.css';
import './ReplyPanels.css';

type Props=Record<string,unknown>;
const peak=(data:Row[],keys:string[])=>Math.max(...data.flatMap(row=>keys.map(key=>number(row[key])??0)))||1;

// 条形图：名称和数值同一行，条在下面，项目再多也不裁切
function Bars({data}:{data:Row[]}) {
  const keys=keysOf(data),max=peak(data,keys);
  return <div className="vz-panel vz-bars" role="img" aria-label={describe(data,keys)}><Legend keys={keys}/>{data.map((row,index)=><div className="vz-bar" key={index}>
    <div className="vz-bar__head"><span>{row.category}</span>{keys.map((key,at)=><b key={key} data-minor={at>0||undefined}>{format(number(row[key]))}</b>)}</div>
    {keys.map((key,at)=><div className="vz-bar__track" key={key} style={tone(at)}><i data-value={number(row[key])??''} style={{width:`${(number(row[key])??0)/max*100}%`}}/></div>)}
  </div>)}</div>;
}
// 柱形图：数值写在柱顶，不用对着刻度读
function Columns({data}:{data:Row[]}) {
  const keys=keysOf(data),max=peak(data,keys);
  return <div className="vz-panel" role="img" aria-label={describe(data,keys)}><Legend keys={keys}/><div className="vz-columns">{data.map((row,index)=><div className="vz-column" key={index}>
    <div className="vz-column__plot">{keys.map((key,at)=><div className="vz-column__bar" key={key} data-value={number(row[key])??''} style={{...tone(at),height:`${(number(row[key])??0)/max*100}%`}}><span data-minor={at>0||undefined}>{format(number(row[key]))}</span><i/></div>)}</div>
    <span>{row.category}</span></div>)}</div></div>;
}
// 手机上也放得下数值标签才把数值写在柱顶，否则用组件库自带的可横向滚动的图
function columnsFit(data:Row[]) {
  const keys=keysOf(data),digits=Math.max(...data.flatMap(row=>keys.map(key=>format(number(row[key])).length)));
  return keys.length<3&&data.length<=8&&data.length*keys.length*(digits*7+6)<=300&&data.every(row=>String(row.category).length<=(data.length>5?3:data.length>4?4:6));
}
const positive=(data:Row[])=>data.every(row=>keysOf(data).every(key=>row[key]===null||row[key]===undefined||(number(row[key])??-1)>=0));

const RADIUS=42,LENGTH=2*Math.PI*RADIUS;
function Donut({data}:{data:Row[]}) {
  const rows=data.map(row=>({name:row.category,value:number(row.value)??0})),sum=rows.reduce((total,row)=>total+row.value,0);
  const percent=Math.abs(sum-100)<=.5;// 给的本来就是百分比，不再重复写合计和数值
  let offset=0;
  return <div className="vz-panel vz-donut" role="img" aria-label={rows.map(row=>`${row.name} ${format(row.value)}`).join('；')}><svg viewBox="0 0 100 100" aria-hidden="true">
    {rows.map(({value},index)=>{const length=value/sum*LENGTH,start=offset;offset+=length;return value>0&&<circle key={index} cx="50" cy="50" r={RADIUS} data-slice={index} strokeDasharray={`${Math.max(length-(value<sum?2.2:0),.5)} ${LENGTH}`} strokeDashoffset={-start} transform="rotate(-90 50 50)"/>;})}</svg>
    {!percent&&<div className="vz-donut__sum"><b>{format(sum)}</b><span>合计</span></div>}
    <ul>{rows.map(({name,value},index)=><li key={index}><i data-slice={index}/><span>{name}</span>{!percent&&<em>{format(value)}</em>}<b>{(value/sum*100).toLocaleString('zh-CN',{maximumFractionDigits:1})}%</b></li>)}</ul></div>;
}
// 完成率：每项一个圆环，满圈就是 100%
function Rings({data}:{data:Row[]}) {
  return <div className="vz-panel vz-rings" role="img" aria-label={data.map(row=>`${row.category} ${format(number(row.value))}%`).join('；')}>{data.map((row,index)=>{const value=number(row.value)??0;return <div key={index}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r={RADIUS}/>{value>0&&<circle data-value cx="50" cy="50" r={RADIUS} strokeDasharray={`${value/100*LENGTH} ${LENGTH}`} transform="rotate(-90 50 50)"/>}</svg>
    <b>{format(value)}<small>%</small></b><span>{row.category}</span></div>;})}</div>;
}
type Item={props:Props};
// 旧的指标写法（OverviewCardBlock）也用同一种指标条
const overview=({props}:Item)=>{
  const top=(props.top as Item|undefined)?.props,bottom=(props.bottom as Item|undefined)?.props??{};
  const trend=bottom.trend as {direction?:string;value?:unknown}|undefined,change=number(trend?.value);
  return {label:text(top?.title??top?.value),value:text(bottom.value),note:text(bottom.subtext),change:change===null?null:trend?.direction==='down'?-Math.abs(change):change};
};

// 组件库原样使用；这几种只换画法：单系列用主题主色，数值直接标出来
const single=(element:ReactElement<Props>)=>keysOf(element.props.data as Row[]).length===1?cloneElement(element,{legend:false}):element;
const drawLine=(element:ReactElement<Props>,props:Props)=>{const data=element.props.data as Row[];return !props.variant&&data.length>1&&keysOf(data).length<4&&data.some(row=>keysOf(data).some(key=>number(row[key])!==null))?<Lines data={data}/>:cloneElement(single(element),{variant:props.variant??'linear'});};
const redraw:Record<string,(element:ReactElement<Props>,props:Props)=>ReactNode>={
  BarChart:(element,props)=>{const data=element.props.data as Row[];return props.variant!=='stacked'&&positive(data)&&columnsFit(data)?<Columns data={data}/>:cloneElement(single(element),{maxBarWidth:26,barRadius:6,internalLine:false});},
  HorizontalBarChart:(element,props)=>{const data=element.props.data as Row[];return props.variant!=='stacked'&&positive(data)&&keysOf(data).length<4?<Bars data={data}/>:cloneElement(single(element),{internalLine:false});},
  // 默认用直线连接，曲线会在数据点之间画出不存在的起伏；系列多时用组件库自带的图
  LineChart:drawLine,AreaChart:drawLine,
  RadialChart:element=>{const data=element.props.data as Row[];return data.length<=4&&data.every(row=>{const value=number(row.value);return value!==null&&value>=0&&value<=100;})?<Rings data={data}/>:cloneElement(element,{format:'number'});},
  PieChart:element=>{const data=element.props.data as Row[];return data.length<=6&&positive(data)&&data.some(row=>(number(row.value)??0)>0)?<Donut data={data}/>:element;},
};
type Draw=(input:{props:Props}&Record<string,unknown>)=>ReactNode;
type Node=(value:unknown)=>ReactNode;
const iconOf=(renderNode:unknown)=>(name:string)=>(renderNode as Node)({type:'element',typeName:'Icon',props:{name},partial:false});
const base=openuiChatLibrary;
const any=z.any(),list=z.array(any),said=z.string();
const part=(name:string,props:z.ZodObject,component:Draw)=>defineComponent({name,props,description:'',component:component as never});
// 自己加的组件。参数从宽：写错一项只少显示那一项
const extra=[
  part('Row',z.object({columns:list}),({props,renderNode})=>{const columns=array(props.columns).map(column=>Array.isArray(column)?column:[column]);return <div className="vz-row" style={{'--vz-count':columns.length} as CSSProperties}>{columns.map((column,index)=><div key={index}>{(renderNode as (value:unknown)=>ReactNode)(column)}</div>)}</div>;}),
  part('Kpi',z.object({label:said,value:any,more:any.optional()}),()=>null),
  part('Kpis',z.object({items:list}),({props})=>{const items=(array(props.items) as Item[]).filter(item=>item?.props).map(item=>readMetric(item.props));return items.length?<Metrics items={items}/>:null;}),
  part('Rank',z.object({items:list,unit:said.optional()}),({props})=><Rank items={props.items} unit={text(props.unit)}/>),
  part('PlanProgress',z.object({items:list,unit:said.optional(),due:any.optional()}),({props})=><Plan items={props.items} unit={text(props.unit)} due={props.due}/>),
  part('CompareItem',z.object({name:said,value:any,rows:list.optional(),more:any.optional()}),()=>null),
  part('Compare',z.object({items:list}),({props})=><Compare items={(array(props.items) as Item[]).filter(item=>item?.props).map(item=>item.props)}/>),
  part('Waterfall',z.object({from:any,steps:list,to:any.optional(),rise:any.optional()}),({props})=><Bridge data={readBridge(props)} rise={props.rise}/>),
  part('Heatmap',z.object({columns:list,rows:list,unit:said.optional()}),({props})=><Heat data={readHeat(props)} unit={text(props.unit)}/>),
  part('DailyHeatmap',z.object({days:list,unit:said.optional()}),({props})=><Heat data={readDays(props.days)} unit={text(props.unit)}/>),
  part('ControlChart',z.object({labels:list,values:list,limits:any.optional()}),({props})=><Control data={readControl(props)}/>),
  part('Funnel',z.object({items:list,unit:said.optional()}),({props})=><Funnel items={props.items} unit={text(props.unit)}/>),
  part('Causes',z.object({items:list,unit:said.optional()}),({props})=><Causes items={props.items} unit={text(props.unit)}/>),
  part('Schedule',z.object({items:list,today:any.optional()}),({props})=><Gantt items={props.items} today={props.today}/>),
  part('Timeline',z.object({items:list}),({props,renderNode})=><Moments items={props.items} icon={iconOf(renderNode)}/>),
  part('BeforeAfter',z.object({items:list,before:any.optional(),after:any.optional(),unit:said.optional(),rise:any.optional()}),({props})=><Shift items={props.items} names={[text(props.before)||'之前',text(props.after)||'之后']} unit={text(props.unit)} rise={props.rise}/>),
  part('StepBody',z.object({text:any,tags:list}),({props,renderNode})=><div className="vz-step">{(renderNode as (value:unknown)=>ReactNode)({type:'element',typeName:'TextContent',props:{text:props.text},partial:false})}<Tags items={array(props.tags).map(text)}/></div>),
  part('Status',z.object({label:any,tone:any.optional()}),({props})=><Status label={props.label} tone={props.tone}/>),
  part('Trend',z.object({values:list}),({props})=><Trend values={props.values}/>),
  part('SalesBoard',z.object({period:any.optional(),more:any.optional()}),({props})=><SalesBoard period={readPeriod(props.period)} department={text(records([props.more])[0]?.department).trim()}/>),
  part('Board',z.object({title:said,look:any.optional(),blocks:list,more:any.optional()}),({props,renderNode})=><Board title={text(props.title)} look={text(props.look)} blocks={props.blocks} more={props.more} render={renderNode as Node}/>),
  part('Panel',z.object({title:said,content:any,more:any.optional()}),({props,renderNode})=><Panel title={text(props.title)} note={text(records([props.more])[0]?.note)}>{(renderNode as Node)(props.content)}</Panel>),
  part('Hero',z.object({label:said,value:any,more:any.optional()}),({props})=><Hero label={text(props.label)} value={text(props.value)} more={props.more}/>),
  part('Stages',z.object({items:list,unit:said.optional(),note:any.optional()}),({props})=><Stages items={props.items} unit={text(props.unit)} note={text(props.note)}/>),
  part('Lanes',z.object({items:list,now:any.optional()}),({props})=><Lanes items={props.items} now={props.now}/>),
  part('Checklist',z.object({items:list}),({props})=><Checklist items={props.items}/>),
  part('Gauges',z.object({items:list}),({props})=><Gauges items={props.items}/>),
  part('Cards',z.object({look:any,items:list}),({props,renderNode})=><Cards look={readLook(props.look)} items={props.items} icon={iconOf(renderNode)}/>),
  part('ShortCell',z.object({value:any}),({props})=><span style={{whiteSpace:'nowrap'}}>{text(props.value)}</span>),
  part('BarCell',z.object({value:any,max:any}),({props})=><BarCell value={props.value} max={number(props.max)??1}/>),
];
const AskedForm=({props,draw}:{props:Props;draw:Node})=><ReplyForm props={props} draw={draw} live={useIsStreaming()}/>;
// 组件库只允许容器里放它认识的组件，这里放开，新组件才能放进卡片、标签页和分节
/** 模型有时把列的类型写在内容的位置，内容按行写在后面，也照样画出来 */
const tableColumns=(props:Props):Item[]=>(array(props.columns) as Item[]).map((column,index)=>{
  const own=column?.props;if(!own||Array.isArray(own.data)||!/^(string|number|bar)$/.test(String(own.data)))return column;
  return {...column,props:{...own,type:own.data,data:Array.isArray(own.type)?own.type:array(props.rows).map(row=>array(row)[index]??'')}};
});
const short=(value:unknown):value is string=>typeof value==='string'&&/^(?:(?:\d{4}-)?\d{1,2}-\d{1,2}|.{2,4})$/.test(value);
const widened:Record<string,z.ZodRawShape>={Card:{children:list},Carousel:{children:z.array(list)},TabItem:{content:list},AccordionItem:{content:list},SectionItem:{content:list},Col:{type:any.optional()},Table:{columns:list,rows:any.optional()},Tabs:{items:list},Accordion:{items:list},SectionBlock:{sections:list},Steps:{items:list},StepsItem:{more:any.optional()}};
const marks={info:Info,neutral:Info,success:CircleCheck,warning:TriangleAlert,danger:CircleX};
const library=createLibrary({root:base.root,componentGroups:base.componentGroups,components:[...extra,...Object.values(base.components).map(entry=>{
  // 表单整张自己画；收进来的内容在 ReplyForm 里读，写错一项只少那一项
  if(entry.name==='Form')return defineComponent({name:'Form',description:'',props:z.object({name:any,buttons:any,fields:any.optional()}),component:(({props,renderNode}:{props:Props;renderNode:Node})=><AskedForm props={props} draw={renderNode}/>) as never}) as unknown as typeof entry;
  // 没放进表单、单独写的输入项也按一张小表单画
  if(entry.name==='FormControl'||entry.name in fieldKinds)return {...entry,component:(({props,renderNode}:{props:Props;renderNode:Node})=><AskedForm props={{name:props.name??props.label,fields:[{type:'element',typeName:entry.name,props}]}} draw={renderNode}/>) as unknown as typeof entry.component} as typeof entry;
  const draw=entry.component as unknown as Draw,change=redraw[entry.name];
  const component:Draw=input=>{
    // 来源由回复下方的“依据”统一展示；组件库自带的来源条会向外部站点取图标
    const props:Props={...cleanProps(input.props)};if(entry.name==='Card')props.sources=undefined;
    // 表格里的条形列和走势列：条形按本列最大值算长短，走势列在手机上收起
    if(entry.name==='Table')props.columns=tableColumns(props).map(column=>{
      const cells=array(column?.props?.data),label=column?.props?.label;
      if(column?.props?.type==='bar'){const max=barMax(cells);return {...column,props:{...column.props,data:cells.map(value=>({type:'element',typeName:'BarCell',props:{value,max}}))}};}
      if(cells.some(value=>isElement(value)&&value.typeName==='Trend'))return {...column,props:{...column.props,label:<span className="vz-trend-head">{text(label)}</span>}};
      // 日期和两三个字的状态不从中间断开
      return column?.props?.type!=='number'&&cells.some(short)?{...column,props:{...column.props,data:cells.map(value=>short(value)?{type:'element',typeName:'ShortCell',props:{value}}:value)}}:column;
    });
    // 步骤可以带时长和标签：时长写在步骤名后面，标签写在说明下面
    if(entry.name==='Steps')props.items=(array(props.items) as Item[]).filter(item=>item?.props).map(item=>{
      const {time,tags}=readStep(item.props.more);
      return {...item,props:{...item.props,...(time&&{title:<>{text(item.props.title)}<small>{time}</small></>}),...(tags.length&&{details:{type:'element',typeName:'StepBody',props:{text:text(item.props.details),tags},partial:false}})}};
    });
    const items=entry.name==='OverviewCardBlock'&&!props.action&&Array.isArray(props.items)?(props.items as Item[]).filter(item=>item?.props):[];
    const element=draw({...input,props});
    if(items.length&&items.every(item=>(item.props.bottom as Item|undefined)?.props))return <Metrics items={items.map(overview)}/>;
    if(entry.name==='TextCallout'&&(props.title||props.description)){const kind=text(props.variant) as keyof typeof marks,Mark=marks[kind]??Info;return <div className="vz-note" data-kind={kind}><Mark size={18} aria-hidden="true"/>{element}</div>;}
    return entry.name in redraw&&isValidElement<Props>(element)&&Array.isArray(element.props.data)&&element.props.data.length?change(element,props):element;
  };
  return {...entry,...(widened[entry.name]&&{props:(entry.props as z.ZodObject).extend(widened[entry.name])}),component:component as unknown as typeof entry.component} as typeof entry;
})]});

const names=new Map(Object.keys(library.components).map(name=>[name.toLowerCase(),name]));
// 模型偶尔写错组件名的大小写；引号里的文字不动
const fixNames=(source:string)=>source.replace(/"(?:\\.|[^"\\])*"|\b[A-Za-z]+(?=\()/g,word=>word[0]==='"'?word:names.get(word.toLowerCase())??word);
const strings=(source:string)=>[...source.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(match=>match[1].replace(/\\(.)/g,'$1')).filter(value=>/[\u4e00-\u9fff]/.test(value));

// 可视化 → Markdown，用于复制
const parser=createParser(library.toJSONSchema());
type Element={type:'element';typeName:string;props:Props};
const isElement=(value:unknown):value is Element=>!!value&&typeof value==='object'&&(value as Element).type==='element';
const plain=(value:unknown)=>!isElement(value)?String(value??''):value.typeName==='Status'?text(value.props.label):value.typeName==='Trend'?array(value.props.values).join('、'):markdown(value);
const cell=(value:unknown)=>plain(value).replace(/\|/g,'\\|').replace(/\n/g,' ');
const table=(heads:string[],rows:unknown[][])=>[heads,heads.map(()=>'---'),...rows].map(row=>`| ${row.map(cell).join(' | ')} |`).join('\n');
const elements=(value:unknown)=>array(value).filter(isElement);
function markdown(value:unknown):string {
  if(Array.isArray(value))return value.map(markdown).filter(Boolean).join('\n\n');
  if(typeof value==='string')return value;
  if(!isElement(value))return '';
  const {typeName,props}=value,say=(name:string)=>typeof props[name]==='string'?props[name] as string:'';
  switch(typeName){
    case 'FollowUpBlock':case 'Buttons':case 'Button':case 'Form':case 'Icon':case 'IconButton':case 'Separator':return '';
    case 'CardHeader':return [say('title')&&`### ${say('title')}`,say('subtitle')].filter(Boolean).join('\n\n');
    case 'InlineHeader':return `**${say('heading')}**${say('description')&&`（${say('description')}）`}`;
    case 'CodeBlock':return '```'+say('language')+'\n'+say('codeString')+'\n```';
    case 'Table':{const cols=tableColumns(props).filter(isElement);return table(cols.map(col=>String(col.props.label??'')),Array.from({length:Math.max(0,...cols.map(col=>array(col.props.data).length))},(_,row)=>cols.map(col=>array(col.props.data)[row])));}
    case 'BarChart':case 'LineChart':case 'AreaChart':case 'RadarChart':case 'HorizontalBarChart':{const rows=elements(props.series);return table(['项目',...rows.map(row=>String(row.props.category??''))],array(props.labels).map((label,index)=>[label,...rows.map(row=>array(row.props.values)[index])]));}
    case 'EditableTable':{const cols=array(props.columns) as Props[];return table(cols.map(col=>String(col.header??col.key??'')),array(props.data).map(row=>array((row as Props).values)));}
    case 'ScatterChart':return table(['系列','横轴','纵轴'],elements(props.datasets).flatMap(set=>elements(set.props.points).map(point=>[set.props.name,point.props.x,point.props.y])));
    case 'PieChart':case 'RadialChart':case 'SingleStackedBarChart':return table(['项目','数值'],array(props.labels).map((label,index)=>[label,array(props.values)[index]]));
    case 'EntityList':return array(props.rows).map(row=>`- ${(row as Props).left}：${(row as Props).right}`).join('\n');
    case 'Kpis':return elements(props.items).map(item=>{const {label,value,change,note}=readMetric(item.props),more=[change===null||change===undefined?'':change===0?'持平':`${change<0?'↓':'↑'}${format(Math.abs(change),1)}%`,note].filter(Boolean).join('，');return `- ${label}：${value}${more&&`（${more}）`}`;}).join('\n');
    case 'Rank':{const rows=readRank(props.items),changed=rows.some(row=>row.change!==null);return table(['项目',say('unit')||'数值',...(changed?['涨跌']:[])],rows.map(row=>[row.name,format(row.value),...(changed?[row.change===null?'':`${row.change>0?'+':''}${format(row.change,1)}%`]:[])]));}
    case 'PlanProgress':{const due=typeof props.due==='number'?props.due:null;return table(['项目','完成','计划','进度'],readPlan(props.items).map(row=>{const rate=row.value!/row.target!*100;return [row.name,format(row.value)+say('unit'),format(row.target)+say('unit'),`${format(rate,1)}%${due===null?'':`（${planState(rate,due).label}）`}`];}));}
    case 'Compare':{const items=elements(props.items),heads=[...new Set(items.flatMap(item=>records(item.props.rows).map(row=>text(row.left))))];return table(['方案','主要数值',...heads],items.map(item=>[text(item.props.name)+(text(records([item.props.more])[0]?.tag)&&`（${text(records([item.props.more])[0]?.tag)}）`),text(item.props.value),...heads.map(head=>text(records(item.props.rows).find(row=>text(row.left)===head)?.right))]));}
    case 'Waterfall':{const {from,steps,to}=readBridge(props);return table(['项目','数值'],[...(from?[[from.name,format(from.value)]]:[]),...steps.map(step=>[step.name,`${step.value>0?'+':''}${format(step.value)}`]),...(to?[[to.name,format(to.value)]]:[])]);}
    case 'Heatmap':case 'DailyHeatmap':{const {columns,rows}=typeName==='Heatmap'?readHeat(props):readDays(props.days);return table([say('unit')||'项目',...columns],rows.map(row=>[row.name,...columns.map((_,index)=>format(row.values[index]??null))]));}
    case 'ControlChart':{const {labels,values,out,...rest}=readControl(props),limits=([['上限',rest.upper],[rest.name,rest.target],['中心',rest.center],['下限',rest.lower]] as [string,number|null][]).filter(([,limit])=>limit!==null).map(([name,limit])=>`${name} ${format(limit)}`).join('，');return [limits,table(['项目','数值'],values.map((item,index)=>[labels[index]??index+1,format(item)+(out.includes(index)?'（超限）':'')]))].filter(Boolean).join('\n\n');}
    case 'Funnel':return table(['阶段',say('unit')||'数量','上一步转化'],readFunnel(props.items).map(row=>[row.name,format(row.value),row.rate===null?'':`${format(row.rate,1)}%`]));
    case 'Causes':return table(['项目',say('unit')||'数量','累计占比'],readCauses(props.items).map(row=>[row.name,format(row.value),`${format(row.total,1)}%`]));
    case 'Schedule':return table(['事项','时间','时长','状态'],readGantt(props.items).map(row=>[row.name,row.period,row.span,row.status||(row.progress===null?'':`${format(row.progress,0)}%`)]));
    case 'Timeline':return readMoments(props.items).map(row=>`- ${[row.time,`**${row.title}**`].filter(Boolean).join(' ')}${row.detail&&`：${row.detail}`}${row.tags.length?`（${row.tags.join('、')}）`:''}`).join('\n');
    case 'BeforeAfter':return table(['项目',(say('before')||'之前')+(say('unit')&&`（${say('unit')}）`),(say('after')||'之后')+(say('unit')&&`（${say('unit')}）`)],readShift(props.items).map(row=>[row.name,format(row.before),format(row.after)]));
    case 'SalesBoard':{const slot=copied&&boardRead(copied,text(records([props.more])[0]?.department).trim())[readPeriod(props.period)];return slot&&slot.summary?summaryText(slot.summary):'';}
    case 'Board':{const more=records([props.more])[0]??{};return [`### ${say('title')}${text(more.scope)&&`（${text(more.scope)}）`}`,...array(props.blocks).map(markdown),[text(more.note),text(more.asOf)&&`数据截至 ${text(more.asOf)}`].filter(Boolean).join('，')].filter(Boolean).join('\n\n');}
    case 'Panel':return `**${say('title')}**${text(records([props.more])[0]?.note)&&`（${text(records([props.more])[0]?.note)}）`}\n\n${markdown(props.content)}`;
    case 'Hero':{const more=records([props.more])[0]??{};return [`- ${text(props.label)}：${text(props.value)}${text(more.note)&&`（${text(more.note)}）`}`,...records(more.facts).map(row=>`- ${text(row.left)}：${text(row.right)}`)].join('\n');}
    case 'Stages':return readStages(props.items).map(row=>`- ${row.name}：${format(row.value)}${say('unit')&&' '+say('unit')}`).join('\n');
    case 'Lanes':return (readLanes(props.items)?.lanes??[]).map(lane=>`- ${lane.name}：${lane.bars.map(bar=>`${Math.floor(bar.start/60)}:${String(bar.start%60).padStart(2,'0')}–${Math.floor(bar.end/60)}:${String(bar.end%60).padStart(2,'0')}${bar.label&&' '+bar.label}`).join('、')}`).join('\n');
    case 'Checklist':return readChecks(props.items).map(row=>`- [${row.done?'x':' '}] ${row.name}${row.date&&`（${row.date}）`}`).join('\n');
    case 'Gauges':return readGauges(props.items).map(row=>`- ${row.name}：${format(row.value)}${row.target===null?'':` / ${format(row.target)}`} ${row.unit}${[row.tag,...row.facts.map(fact=>`${fact.left} ${fact.right}`)].filter(Boolean).map(value=>'，'+value).join('')}`).join('\n');
    case 'Cards':return readItems(props.items).map(row=>`- ${row.url?`[${row.name}](${row.url})`:`**${row.name}**`}${[row.day,row.time,row.date,row.place,row.price,row.note,...row.tags,row.source].filter(Boolean).map((value,index)=>(index?'，':'：')+value).join('')}`).join('\n');
    case 'TagBlock':return array(props.tags).join('、');
    case 'StepsItem':{const {time,tags}=readStep(props.more);return `**${say('title')}**${time&&`（${time}）`}${say('details')&&'：'+say('details')}${tags.length?`（${tags.join('、')}）`:''}`;}
    case 'ListItem':return `**${say('title')}**${say('subtitle')&&'：'+say('subtitle')}`;
    case 'Steps':case 'ListBlock':return elements(props.items).map((item,index)=>`${index+1}. ${markdown(item)}`).join('\n');
    case 'Callout':case 'TextCallout':return `> **${say('title')}**${say('description')&&'：'+say('description')}`;
    case 'OverviewCardBlock':case 'SnippetCardBlock':return elements(props.items).map(markdown).join('\n');
    case 'OverviewCardItem':case 'SnippetCardItem':{const values=Object.values(props).filter(isElement).map(markdown);return `- ${values.filter(Boolean).join('：')}`;}
    case 'MetricIndicatorInline':case 'MetricIndicatorWithStrikethrough':case 'Text':case 'BoldText':return say('value')+(say('subtext')&&`（${say('subtext')}）`);
  }
  // 其余容器：按顺序取标题和内容
  return Object.entries(props).filter(([name])=>!['id','value','variant','layout','size','src','alt','action','bgColor','bgImageSrc','bgImageAlt','language'].includes(name))
    .map(([,item])=>markdown(item)).filter(Boolean).join('\n\n');
}
// 销售看板的数字不在正文里，复制时按回复编号取页面上那份
let copied:string|undefined;
export function toMarkdown(source:string,message?:string):string {
  copied=message;
  try{return markdown(parser.parse(fixNames(placed(source))).root)||strings(source).join('\n');}catch{return strings(source).join('\n');}
}

const color=(name:string)=>`rgb(var(--c-${name}))`,series=(...order:number[])=>order.map(index=>`var(--vz-series-${index})`);
// 构建时已改成按顺序取色（vite.config.ts）：对比用主色、灰、辅色，占比用主色由深到浅
const palette=series(1,2,3,4,5,6),depth=[1,2,3,4,5,6].map(index=>`var(--vz-depth-${index})`);
const look={
  background:'transparent',foreground:color('surface-container-lowest'),popoverBackground:color('surface-container-lowest'),
  textNeutralPrimary:color('on-surface'),textNeutralSecondary:color('on-surface-variant'),textNeutralTertiary:color('on-surface-faint'),
  borderDefault:color('outline-variant'),borderInteractive:color('outline-field'),interactiveAccentDefault:color('on-surface'),
  radiusM:'var(--ds-radius-tag)',radiusL:'var(--ds-radius-tag)',radiusXl:'var(--ds-radius-field)',radius2xl:'var(--ds-radius-field)',radius3xl:'var(--ds-radius-field)',
  fontBody:'var(--ds-font)',fontHeading:'var(--ds-font)',fontLabel:'var(--ds-font)',fontNumbers:'var(--ds-font)',
  textBodyDefault:'var(--ds-text-15)',textBodySm:'var(--ds-text-14)',textLabelDefault:'500 calc(14px + var(--type-delta))/calc(20px + var(--type-delta)) var(--ds-font)',textLabelSm:'var(--ds-text-13)',textHeadingSm:'500 calc(20px + var(--type-delta))/calc(28px + var(--type-delta)) var(--ds-font)',textHeadingMd:'500 calc(17px + var(--type-delta))/calc(26px + var(--type-delta)) var(--ds-font)',
  defaultChartPalette:palette,barChartPalette:palette,lineChartPalette:palette,pieChartPalette:depth,radialChartPalette:depth,
};
const root=document.documentElement;
const watchDark=(changed:()=>void)=>{const observer=new MutationObserver(changed);observer.observe(root,{attributeFilter:['class']});return ()=>observer.disconnect();};

export default memo(function ReplyVisual({theme,source,live=false,onFollowUp}:{theme:Theme;source:string;live?:boolean;onFollowUp?:(value:string)=>void}) {
  const {id,pending,answer}=useContext(ReplyMessage),message=useMemo(()=>({id,pending,answer,ask:onFollowUp}),[id,pending,answer,onFollowUp]);
  const filled=useRef<Props|undefined>(undefined);
  const picture=useContext(InPicture),dark=useSyncExternalStore(watchDark,()=>root.classList.contains('dark'))&&!picture;
  const [broken,setBroken]=useState(false);
  const act=({type,params,humanFriendlyMessage,formName,formState}:ActionEvent)=>{
    if(type==='open_url'){const link=safeLink(params.url);if(link)window.open(link,'_blank','noopener,noreferrer');return;}
    const message=actionMessage(humanFriendlyMessage,formName,formName?filled.current:formState);
    if(message)onFollowUp?.(message);
  };
  return <ThemeProvider mode={dark?'dark':'light'} lightTheme={look} cssSelector={picture?'.reply-image-card .reply-visual':'.reply-visual'}><div className="reply-visual" data-theme={/\b(?:Sales)?Board\(/i.test(source)?'ocean':theme} data-dark={dark||undefined} data-live={live||undefined} data-locked={!onFollowUp||undefined}>
    <ReplyMessage value={message}><Filled value={filled}><Renderer library={library} response={fixNames(live?source:placed(source))} isStreaming={live} onAction={act} onParseResult={result=>setBroken(!result?.root)}/></Filled></ReplyMessage>
    {broken&&!live&&strings(source).map((line,index)=><p key={index}>{line}</p>)}
  </div></ThemeProvider>;
});
