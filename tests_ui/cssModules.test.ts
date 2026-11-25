import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import config from '../vite.config.ts';

test('CSS module namespaces stay stable and separate across component files', () => {
  const scope = config.css.modules.generateScopedName;
  const modules = readdirSync('src', {recursive: true}).filter(file => file.endsWith('.module.css'));
  const names = modules.map(file => scope('root', path.resolve('src', file), '.root {}'));
  assert.equal(new Set(names).size, modules.length);
  assert.ok(names.every(name => /^_(?:[a-zA-Z]|\d+_)[a-zA-Z]\d*$/.test(name)));
  assert.equal(scope('root', path.resolve('src', modules[0]), '.root {}'), scope('root', path.resolve('src', modules[0]), '\n\n.root { color: red; }'));
});

test('all emitted module selectors are unique and browser hooks remain available',()=>{
  const scope=config.css.modules.generateScopedName;
  const ids=new Set<string>();
  for(const file of readdirSync('src',{recursive:true}).filter(file=>file.endsWith('.module.css'))){
    const filename=path.resolve('src',file),css=readFileSync(filename,'utf8');
    for(const name of new Set([...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(match=>match[1]))){
      const id=scope(name,filename,css);
      assert.ok(!ids.has(id),`${file}: duplicate ${id}`);ids.add(id);
      assert.equal(scope(name,filename,'\n'+css),id);
      if(name==='drawerBody'||name==='expandedRecord')assert.ok(id.startsWith(name+'_'));
    }
  }
});
