import {parseAst} from 'rolldown/parseAst';

// Namespace imports let Rolldown inline individual class names. Keep the original
// object wherever the consumer passes it around or selects a class dynamically.
export function staticCssImports(code) {
  if (!code.includes('.module.css')) return;
  const tree = parseAst(code, {lang:'tsx'});
  let result = code;
  for (const declaration of tree.body.toReversed()) {
    if (declaration.type !== 'ImportDeclaration' || !declaration.source.value.endsWith('.module.css')) continue;
    const [binding] = declaration.specifiers;
    if (declaration.specifiers.length !== 1 || binding.type !== 'ImportDefaultSpecifier') continue;
    function staticReads(node, parent) {
      if (!node || typeof node !== 'object' || node === declaration) return true;
      if (node.type === 'Identifier' && node.name === binding.local.name) {
        if (parent.params?.includes(node)) return true;
        return parent.type === 'MemberExpression' && !parent.computed &&
          (parent.property === node || parent.object === node && parent.property.name !== 'default');
      }
      return Object.values(node).every(value => Array.isArray(value)
        ? value.every(child => staticReads(child,node)) : staticReads(value,node));
    }
    if (staticReads(tree)) result = result.slice(0,binding.start) + '* as ' + result.slice(binding.start);
  }
  return result === code ? undefined : result;
}
