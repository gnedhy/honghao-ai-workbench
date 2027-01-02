import assert from 'node:assert/strict';
import test from 'node:test';
import {branchesOf,NOWHERE,type Line} from '../src/settings/peopleTree.ts';

const line=(key:string,group:string):Line=>({key,name:key,job:'',group,words:key,tags:[],kind:'on'});

test('每个人只在自己的主部门出现一次，上级部门的人数含下级',()=>{
  const lines=[line('a','主部门'),line('b','主部门 / 子部门'),line('c',NOWHERE)];
  const order=[{path:'主部门',id:'parent'},{path:'主部门 / 子部门',id:'child'},{path:'空部门',id:'other'},{path:NOWHERE}];
  const roots=branchesOf(lines,order,true);
  assert.deepEqual(roots.map(item=>[item.name,item.count,item.people.map(one=>one.key)]),[['主部门',2,['a']],['空部门',0,[]],[NOWHERE,1,['c']]]);
  assert.deepEqual(roots[0].below.map(item=>[item.name,item.id,item.count,item.people.map(one=>one.key)]),[['子部门','child',1,['b']]]);
});

test('接了企业微信通讯录时不列没有人的部门',()=>{
  assert.deepEqual(branchesOf([line('a','乙部门')],[{path:'甲部门',id:'x'},{path:'乙部门',id:'y'}],false).map(item=>item.name),['乙部门']);
});
