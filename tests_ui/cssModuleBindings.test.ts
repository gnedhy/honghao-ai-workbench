import assert from 'node:assert/strict';
import test from 'node:test';
import {staticCssImports} from '../scripts/css-module-bindings.mjs';

test('static module styles preserve runtime maps and lexical bindings',()=>{
  const imported="import styles from './view.module.css'; ";
  const source=imported+'export const body=styles.body; export const row=items.map(styles=>styles.title);';
  assert.equal(staticCssImports(source),source.replace('import styles','import * as styles'));
  for(const use of ['styles[key]','styles.default','Object.keys(styles)','use(styles)','({...styles})']) {
    assert.equal(staticCssImports(imported+'export const value='+use),undefined);
  }
});
