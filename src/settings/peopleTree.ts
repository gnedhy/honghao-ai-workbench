export type Filter='on'|'none'|'off';
export type Line={key:string;name:string;avatar_id?:number|null;job:string;group:string;words:string;tags:string[];kind:Filter};
export type Branch={path:string;name:string;id?:string;below:Branch[];people:Line[];count:number};
export const UNBOUND='未绑定企业微信',NOWHERE='未分配部门',GAP=' / ';

/** 按部门一层层排好；order 是通讯录里部门的先后。 */
export function branchesOf(lines:Line[],order:{path:string;id?:string}[],empty:boolean):Branch[] {
  const roots:Branch[]=[],index=new Map<string,Branch>(),rank=new Map(order.map((item,at)=>[item.path,at])),ids=new Map(order.map(item=>[item.path,item.id]));
  const node=(path:string):Branch=>{
    const found=index.get(path);if(found)return found;
    const cut=path.lastIndexOf(GAP),made:Branch={path,name:cut<0?path:path.slice(cut+GAP.length),id:ids.get(path),below:[],people:[],count:0};
    index.set(path,made);(cut<0?roots:node(path.slice(0,cut)).below).push(made);return made;
  };
  if(empty)order.forEach(item=>{if(item.id)node(item.path);});
  for(const line of lines){node(line.group).people.push(line);for(let path=line.group;;path=path.slice(0,path.lastIndexOf(GAP))){node(path).count++;if(!path.includes(GAP))break;}}
  const sort=(rows:Branch[])=>{rows.sort((a,b)=>(rank.get(a.path)??1e6)-(rank.get(b.path)??1e6));rows.forEach(row=>sort(row.below));};
  sort(roots);return roots;
}
