// Classic wire conventions, drawn with our tokens. Numbers are blue-family with a second shade for
// integers, true/false green-family, text pink-family, records brown-family, references purple. Scalars are thin,
// lists thicker by dimension, records thicker, and error records thickest.
import type { WireStyle } from '../diagram/wire-style';

export const classicWireStyle: WireStyle = (d) => {
  const token = d.wireClass === 'number' && d.numeric === 'int' ? '--wire-integer' : `--wire-${d.wireClass}`;
  let width = 1.5;
  if (d.wireClass === 'record') width = 3;
  if (d.wireClass === 'error') width = 4.5;
  if (d.depth > 0) width = Math.max(width, 3 + (d.depth - 1) * 1.5);
  return { stroke: `var(${token})`, width };
};
