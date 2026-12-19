import {isValidElement,cloneElement,memo,useState,useSyncExternalStore,type CSSProperties,type ReactElement,type ReactNode} from 'react';
import {createLibrary,createParser,Renderer,type ActionEvent} from '@openuidev/react-lang';
import {openuiChatLibrary} from '@openuidev/react-ui/genui-lib';
import {ThemeProvider} from '@openuidev/react-ui/ThemeProvider';
import '@openuidev/react-ui/index.css';
import {actionMessage,cleanProps,safeLink,type Theme} from './visualBlocks';
import './ReplyVisual.css';

type Row={category:string}&Record<string,string|number|null>;
type Props=Record<string,unknown>;
const array=(value:unknown)=>Array.isArray(value)?value:[];
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null;
const format=(value:number|null)=>value===null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:2});
const keysOf=(data:Row[])=>[...new Set(data.flatMap(Object.keys))].filter(key=>key!=='category');
const describe=(data:Row[],keys:string[])=>data.map(row=>`${row.category} ${keys.map(key=>(keys.length>1?key+' ':'')+format(number(row[key]))).join('，')}`).join('；');
const tone=(index:number)=>({'--rv-color':`var(--rv-series-${index+1})`} as CSSProperties);
const peak=(data:Row[],keys:string[])=>Math.max(...data.flatMap(row=>keys.map(key=>number(row[key])??0)))||1;

function Legend({keys}:{keys:string[]}) {
  return keys.length<2?null:<div className="rv-legend">{keys.map((key,index)=><span key={key} style={tone(index)}><i/>{key}</span>)}</div>;
}
// 条形图：名称和数值同一行，条在下面，项目再多也不裁切
function Bars({data}:{data:Row[]}) {
  const keys=keysOf(data),max=peak(data,keys);
  return <div className="rv-panel rv-bars" role="img" aria-label={describe(data,keys)}><Legend keys={keys}/>{data.map((row,index)=><div className="rv-bar" key={index}>
    <div className="rv-bar__head"><span>{row.category}</span>{keys.map((key,at)=><b key={key} data-minor={at>0||undefined}>{format(number(row[key]))}</b>)}</div>
    {keys.map((key,at)=><div className="rv-bar__track" key={key} style={tone(at)}><i data-value={number(row[key])??''} style={{width:`${(number(row[key])??0)/max*100}%`}}/></div>)}
  </div>)}</div>;
}
// 柱形图：数值写在柱顶，不用对着刻度读
function Columns({data}:{data:Row[]}) {
  const keys=keysOf(data),max=peak(data,keys);
  return <div className="rv-panel" role="img" aria-label={describe(data,keys)}><Legend keys={keys}/><div className="rv-columns">{data.map((row,index)=><div className="rv-column" key={index}>
    <div className="rv-column__plot">{keys.map((key,at)=><div className="rv-column__bar" key={key} data-value={number(row[key])??''} style={{...tone(at),height:`${(number(row[key])??0)/max*100}%`}}><span data-minor={at>0||undefined}>{format(number(row[key]))}</span><i/></div>)}</div>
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
  return <div className="rv-panel rv-donut" role="img" aria-label={rows.map(row=>`${row.name} ${format(row.value)}`).join('；')}><svg viewBox="0 0 100 100" aria-hidden="true">
    {rows.map(({value},index)=>{const length=value/sum*LENGTH,start=offset;offset+=length;return value>0&&<circle key={index} cx="50" cy="50" r={RADIUS} data-slice={index} strokeDasharray={`${Math.max(length-(value<sum?2.2:0),.5)} ${LENGTH}`} strokeDashoffset={-start} transform="rotate(-90 50 50)"/>;})}</svg>
    {!percent&&<div className="rv-donut__sum"><b>{format(sum)}</b><span>合计</span></div>}
    <ul>{rows.map(({name,value},index)=><li key={index}><i data-slice={index}/><span>{name}</span>{!percent&&<em>{format(value)}</em>}<b>{(value/sum*100).toLocaleString('zh-CN',{maximumFractionDigits:1})}%</b></li>)}</ul></div>;
}
// 完成率：每项一个圆环，满圈就是 100%
function Rings({data}:{data:Row[]}) {
  return <div className="rv-panel rv-rings" role="img" aria-label={data.map(row=>`${row.category} ${format(number(row.value))}%`).join('；')}>{data.map((row,index)=>{const value=number(row.value)??0;return <div key={index}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r={RADIUS}/>{value>0&&<circle data-value cx="50" cy="50" r={RADIUS} strokeDasharray={`${value/100*LENGTH} ${LENGTH}`} transform="rotate(-90 50 50)"/>}</svg>
    <b>{format(value)}<small>%</small></b><span>{row.category}</span></div>;})}</div>;
}
type Item={props:Props};
// 指标条：数值大、单位小；涨跌只标方向，不判断好坏（费用涨和销量涨含义相反）
function Metrics({items}:{items:Item[]}) {
  return <dl className="rv-metrics" data-count={items.length}>{items.map(({props},index)=>{
    const top=(props.top as Item|undefined)?.props,bottom=(props.bottom as Item|undefined)?.props??{};
    const value=String(bottom.value??''),parts=value.match(/^([+\-−±~约↑↓]*\s*\d[\d.,]*)\s*(.*)$/);
    const trend=bottom.trend as {direction?:string;value?:unknown}|undefined,change=number(trend?.value);
    const note=[change===null?'':`${trend?.direction==='down'?'↓':'↑'}${format(Math.abs(change))}%`,String(bottom.subtext??'')].filter(Boolean).join(' ');
    return <div key={index}><dt>{String(top?.title??top?.value??'')}</dt><dd data-text={!parts||undefined}>{parts?parts[1]:value}{parts?.[2]&&<small>{parts[2]}</small>}</dd>{note&&<dd className="rv-metrics__note">{note}</dd>}</div>;
  })}</dl>;
}

// 组件库原样使用；这几种只换画法：单系列用主题主色，数值直接标出来
const single=(element:ReactElement<Props>)=>keysOf(element.props.data as Row[]).length===1?cloneElement(element,{legend:false}):element;
const redraw:Record<string,(element:ReactElement<Props>,props:Props)=>ReactNode>={
  BarChart:(element,props)=>{const data=element.props.data as Row[];return props.variant!=='stacked'&&positive(data)&&columnsFit(data)?<Columns data={data}/>:cloneElement(single(element),{maxBarWidth:26,barRadius:6,internalLine:false});},
  HorizontalBarChart:(element,props)=>{const data=element.props.data as Row[];return props.variant!=='stacked'&&positive(data)&&keysOf(data).length<4?<Bars data={data}/>:cloneElement(single(element),{internalLine:false});},
  // 默认用直线连接，曲线会在数据点之间画出不存在的起伏
  LineChart:(element,props)=>cloneElement(single(element),{variant:props.variant??'linear'}),AreaChart:(element,props)=>cloneElement(single(element),{variant:props.variant??'linear'}),
  RadialChart:element=>{const data=element.props.data as Row[];return data.length<=4&&data.every(row=>{const value=number(row.value);return value!==null&&value>=0&&value<=100;})?<Rings data={data}/>:cloneElement(element,{format:'number'});},
  PieChart:element=>{const data=element.props.data as Row[];return data.length<=6&&positive(data)&&data.some(row=>(number(row.value)??0)>0)?<Donut data={data}/>:element;},
};
type Draw=(input:{props:Props}&Record<string,unknown>)=>ReactNode;
const base=openuiChatLibrary;
const library=createLibrary({root:base.root,componentGroups:base.componentGroups,components:Object.values(base.components).map(entry=>{
  const draw=entry.component as unknown as Draw,change=redraw[entry.name];
  const component:Draw=input=>{
    // 来源由回复下方的“依据”统一展示；组件库自带的来源条会向外部站点取图标
    const props:Props={...cleanProps(input.props)};if(entry.name==='Card')props.sources=undefined;
    // 生成到一半时列和行还不完整，先只给写完的部分
    if(entry.name==='EditableTable'){
      const columns=array(props.columns),rows=array(props.data),ready=(column:unknown)=>typeof (column as Props|null)?.key==='string';
      const full=(row:unknown)=>array((row as Props|null)?.values).length>=columns.length;
      // 内容完整时保留原数组：换新数组会清掉用户正在改的单元格
      props.columns=columns.every(ready)?props.columns??columns:columns.filter(ready);
      props.data=rows.every(full)?props.data??rows:rows.filter(full);
    }
    const items=entry.name==='OverviewCardBlock'&&!props.action&&Array.isArray(props.items)?(props.items as Item[]).filter(item=>item?.props):[];
    const element=draw({...input,props});
    if(items.length&&items.every(item=>(item.props.bottom as Item|undefined)?.props))return <Metrics items={items}/>;
    return entry.name in redraw&&isValidElement<Props>(element)&&Array.isArray(element.props.data)&&element.props.data.length?change(element,props):element;
  };
  return {...entry,component:component as unknown as typeof entry.component};
})});

const names=new Map(Object.keys(base.components).map(name=>[name.toLowerCase(),name]));
// 模型偶尔写错组件名的大小写；引号里的文字不动
const fixNames=(source:string)=>source.replace(/"(?:\\.|[^"\\])*"|\b[A-Za-z]+(?=\()/g,word=>word[0]==='"'?word:names.get(word.toLowerCase())??word);
const strings=(source:string)=>[...source.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(match=>match[1].replace(/\\(.)/g,'$1')).filter(value=>/[\u4e00-\u9fff]/.test(value));

// 可视化 → Markdown，用于复制
const parser=createParser(base.toJSONSchema());
type Element={type:'element';typeName:string;props:Props};
const isElement=(value:unknown):value is Element=>!!value&&typeof value==='object'&&(value as Element).type==='element';
const cell=(value:unknown)=>String(value??'').replace(/\|/g,'\\|').replace(/\n/g,' ');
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
    case 'Table':{const cols=elements(props.columns);return table(cols.map(col=>String(col.props.label??'')),Array.from({length:Math.max(0,...cols.map(col=>array(col.props.data).length))},(_,row)=>cols.map(col=>array(col.props.data)[row])));}
    case 'BarChart':case 'LineChart':case 'AreaChart':case 'RadarChart':case 'HorizontalBarChart':{const rows=elements(props.series);return table(['项目',...rows.map(row=>String(row.props.category??''))],array(props.labels).map((label,index)=>[label,...rows.map(row=>array(row.props.values)[index])]));}
    case 'EditableTable':{const cols=array(props.columns) as Props[];return table(cols.map(col=>String(col.header??col.key??'')),array(props.data).map(row=>array((row as Props).values)));}
    case 'ScatterChart':return table(['系列','横轴','纵轴'],elements(props.datasets).flatMap(set=>elements(set.props.points).map(point=>[set.props.name,point.props.x,point.props.y])));
    case 'PieChart':case 'RadialChart':case 'SingleStackedBarChart':return table(['项目','数值'],array(props.labels).map((label,index)=>[label,array(props.values)[index]]));
    case 'EntityList':return array(props.rows).map(row=>`- ${(row as Props).left}：${(row as Props).right}`).join('\n');
    case 'TagBlock':return array(props.tags).join('、');
    case 'StepsItem':return `**${say('title')}**${say('details')&&'：'+say('details')}`;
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
export function toMarkdown(source:string):string {
  try{return markdown(parser.parse(fixNames(source)).root)||strings(source).join('\n');}catch{return strings(source).join('\n');}
}

const color=(name:string)=>`rgb(var(--c-${name}))`,series=(...order:number[])=>order.map(index=>`var(--rv-series-${index})`);
// 构建时已改成按顺序取色（vite.config.ts）：对比用主色、灰、辅色，占比用主色由深到浅
const palette=series(1,2,3,4,5,6),depth=[1,2,3,4,5,6].map(index=>`var(--rv-depth-${index})`);
const look={
  background:'transparent',foreground:color('surface-container-lowest'),popoverBackground:color('surface-container-lowest'),
  textNeutralPrimary:color('on-surface'),textNeutralSecondary:color('on-surface-variant'),textNeutralTertiary:color('on-surface-faint'),
  borderDefault:color('outline-variant'),borderInteractive:color('outline-field'),interactiveAccentDefault:color('on-surface'),
  radiusM:'var(--radius-sm)',radiusL:'var(--radius-sm)',radiusXl:'var(--radius-md)',radius2xl:'var(--radius-md)',radius3xl:'var(--radius-md)',
  fontBody:'var(--font-body)',fontHeading:'var(--font-display)',fontLabel:'var(--font-body)',fontNumbers:'var(--font-body)',
  textBodyDefault:'var(--type-body-md)',textBodySm:'var(--type-body-sm)',textLabelDefault:'var(--type-label-lg)',textLabelSm:'var(--type-label-sm)',textHeadingSm:'var(--type-headline-sm)',textHeadingMd:'var(--type-headline-md)',
  defaultChartPalette:palette,barChartPalette:palette,lineChartPalette:palette,pieChartPalette:depth,radialChartPalette:depth,
};
const root=document.documentElement;
const watchDark=(changed:()=>void)=>{const observer=new MutationObserver(changed);observer.observe(root,{attributeFilter:['class']});return ()=>observer.disconnect();};

export default memo(function ReplyVisual({theme,source,live=false,onFollowUp}:{theme:Theme;source:string;live?:boolean;onFollowUp?:(value:string)=>void}) {
  const dark=useSyncExternalStore(watchDark,()=>root.classList.contains('dark'));
  const [broken,setBroken]=useState(false);
  const act=({type,params,humanFriendlyMessage,formName,formState}:ActionEvent)=>{
    if(type==='open_url'){const link=safeLink(params.url);if(link)window.open(link,'_blank','noopener,noreferrer');return;}
    const message=actionMessage(humanFriendlyMessage,formName,formState);
    if(message)onFollowUp?.(message);
  };
  return <ThemeProvider mode={dark?'dark':'light'} lightTheme={look} cssSelector=".reply-visual"><div className="reply-visual" data-theme={theme} data-live={live||undefined} data-locked={!onFollowUp||undefined}>
    <Renderer library={library} response={fixNames(source)} isStreaming={live} onAction={act} onParseResult={result=>setBroken(!result?.root)}/>
    {broken&&!live&&strings(source).map((line,index)=><p key={index}>{line}</p>)}
  </div></ThemeProvider>;
});
