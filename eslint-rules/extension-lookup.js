/**
 * ESLint rule `local/extension-lookup`: `getExtension` is used directly in an extension's `activate` only.
 *
 * Everything an extension needs of others then stands in one place, and is settled at the start: missing extensions
 * and circles show there, not at a click. Not in a callback, a helper or a class: those get what `activate` looked up.
 * The extension host refuses later lookups too (hosts/extension-host), also of extensions this rule does not see.
 */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Other extensions are looked up directly in activate' },
    schema: [],
    messages: { late: 'Call getExtension directly in `activate` and pass on what it gives.' },
  },
  create(context) {
    return {
      'Identifier[name="getExtension"]'(node) {
        const around = enclosingFunction(node);
        if (!around || !isActivate(around)) context.report({ node, messageId: 'late' });
      },
    };
  },
};

/** The innermost function around `node`, or null. */
function enclosingFunction(node) {
  let current = node.parent;
  while (current && !/Function/.test(current.type)) current = current.parent;
  return current;
}

/** Whether `node` is the function of a method or property `activate`. */
function isActivate(node) {
  const { parent } = node;
  return (parent.type === 'Property' || parent.type === 'MethodDefinition') && parent.value === node && parent.key.name === 'activate';
}
