/**
 * Fills `{placeholder}` slots in a copy template.
 *
 * Deliberately tiny: the copy stays readable as prose while dynamic values
 * (prices, quantities) are injected at the edge. Kept in a plain module so the
 * unit tests can exercise the real formatter without importing React or a
 * component.
 */
export function formatCopy(template, values = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, key) =>
    values[key] === undefined || values[key] === null ? match : String(values[key])
  );
}
