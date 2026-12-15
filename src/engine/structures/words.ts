// Message wording shared by the compiler, the structure kinds and the nodes: the one withArticle (Minor 10).
// It lives here, not in compile.ts, so structure modules do not import the compiler, which imports them.

/** "a number", "an integer", "text", "a true/false value", "a list of number". */
export function withArticle(label: string): string {
  if (label === 'text' || label === 'nothing') return label;
  if (label === 'true/false') return 'a true/false value';
  return /^[aeiou]/.test(label) ? `an ${label}` : `a ${label}`;
}
