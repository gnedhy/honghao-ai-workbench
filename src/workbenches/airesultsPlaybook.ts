// 成果详情「实现思路／怎么借鉴」：内容随评审结果保存在后端，这里只负责把节点写法变成界面结构。
// 依据：提报原文、使用方法、评审「怎么做／可迁移」意见与核实情况；迁移场景是按评审迁移方向举的例子，正式上线由提报人或评审确认。
// 节点写法 '环节|关键动作|简短描述|本成果在对照表里的值|图标'，开头加 ! 表示人工环节；图标是以前存下的，现在不画；场景写法 [场景名, ...每个环节迁移后的值]，空串表示不变。
import type {AirPlaybook} from './airesultsData';

export type PbNode={step:string;title:string;tag:string;cur:string;human?:boolean};
export type Playbook={summary:string;nodes:PbNode[];pattern:string;scenes:{name:string;cells:string[]}[];watch:string};

const node=(s:string):PbNode=>{const human=s.startsWith('!');const [step,title,tag,cur]=(human?s.slice(1):s).split('|');return {step,title,tag,cur:cur||title,human};};
/** 把随评审结果保存的整理内容变成界面用的结构；没有节点时返回空。 */
export const toPlaybook=(raw:AirPlaybook|null|undefined):Playbook|null=>raw?.nodes?.length?{summary:raw.summary??'',nodes:raw.nodes.map(node),pattern:raw.pattern??'',scenes:(raw.scenes??[]).map(([name,...cells])=>({name,cells})),watch:raw.watch??''}:null;

