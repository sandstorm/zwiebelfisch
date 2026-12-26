// Typst's reference syntax (`@key`, `@key[supplement]`) and label names: reading, printing, cleaning up a typed
// name. See ../labels.ts.

/** `@target` and the supplement as written (`[..]`), if any. */
export function referenceSyntax(target: string, supplement: string | null): string {
  return `@${target}${supplement ?? ''}`;
}

/** The characters of a label's name (a regular expression character class). */
export const LABEL_CHAR = '[\\p{L}\\p{N}_\\-:.]';

/**
 * `input` as a label name Typst accepts and a reference can point to: spaces
 * become `-`, other characters a label cannot hold are dropped, and so are a
 * trailing `.` / `:` (which `@name.` would leave out). Null if nothing is left.
 */
export function labelName(input: string): string | null {
  const name = input.trim().replace(/\s+/g, '-').replace(new RegExp(`(?!${LABEL_CHAR}).`, 'gu'), '').replace(/[.:]+$/, '');
  return name || null;
}
