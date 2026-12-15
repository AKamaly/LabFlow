// Binary data from instruments: bytes to numbers of a given element type and byte order.

export const BINARY_ELEMENT_TYPES = ['u8', 'i8', 'u16', 'i16', 'i32', 'f32', 'f64'] as const;
export type BinaryElementType = (typeof BINARY_ELEMENT_TYPES)[number];
export type ByteOrder = 'big' | 'little';

const SIZE: Record<BinaryElementType, number> = { u8: 1, i8: 1, u16: 2, i16: 2, i32: 4, f32: 4, f64: 8 };

/** The bytes as numbers. The length must be a whole number of elements. */
export function decodeBinary(bytes: Uint8Array, type: BinaryElementType, order: ByteOrder = 'big'): number[] {
  const size = SIZE[type];
  if (size === undefined) throw new Error(`"${String(type)}" is not an element type. Use ${BINARY_ELEMENT_TYPES.join(', ')}.`);
  if (bytes.length % size !== 0) {
    throw new Error(`${bytes.length} bytes is not a whole number of ${type} elements (${size} bytes each).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = order === 'little';
  const out: number[] = new Array(bytes.length / size);
  for (let k = 0, at = 0; at < bytes.length; k++, at += size) {
    switch (type) {
      case 'u8': out[k] = view.getUint8(at); break;
      case 'i8': out[k] = view.getInt8(at); break;
      case 'u16': out[k] = view.getUint16(at, little); break;
      case 'i16': out[k] = view.getInt16(at, little); break;
      case 'i32': out[k] = view.getInt32(at, little); break;
      case 'f32': out[k] = view.getFloat32(at, little); break;
      case 'f64': out[k] = view.getFloat64(at, little); break;
    }
  }
  return out;
}
