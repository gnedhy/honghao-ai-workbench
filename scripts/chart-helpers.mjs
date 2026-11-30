import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const source=readFileSync(require.resolve('recharts').replace(/[\\/]lib[\\/]index\.js$/, '/es6/cartesian/CartesianAxis.js'),'utf8');
// Keep complete, byte-identical Babel helper families from the installed Recharts ESM.
// A changed helper leaves that family local, including its original dependencies.
const groups=[
  ['_extends'],
  ['ownKeys','_objectSpread','_defineProperty','_toPropertyKey','_toPrimitive'],
  ['_objectWithoutProperties','_objectWithoutPropertiesLoose'],
  ['_slicedToArray','_nonIterableRest','_unsupportedIterableToArray','_arrayLikeToArray','_iterableToArrayLimit','_arrayWithHoles'],
];
const declarations=new Map(source.split(/\r?\n/).flatMap(line=>{
  const name=line.match(/^function (\w+)\(/)?.[1];
  return name?[[name,line]]:[];
}));
const moduleId='virtual:recharts-babel-helpers';
export const chartHelpers={
  name:'share-identical-chart-helpers',apply:'build',enforce:'pre',
  resolveId(id){if(id===moduleId)return '\0'+id;},
  load(id){if(id==='\0'+moduleId)return groups.flat().filter(name=>declarations.has(name)).map(name=>'export '+declarations.get(name)).join('\n');},
  transform(code,id){
    if(!id.replaceAll('\\','/').includes('/node_modules/recharts/es6/'))return;
    const lines=new Set(code.split(/\r?\n/));
    const matched=groups.filter(group=>group.every(name=>lines.has(declarations.get(name)))).flat();
    if(!matched.length)return;
    const shared=new Set(matched.map(name=>declarations.get(name)));
    return 'import { '+matched.join(', ')+' } from '+JSON.stringify(moduleId)+';\n'+code.split(/\r?\n/).filter(line=>!shared.has(line)).join('\n');
  }
};
