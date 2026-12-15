// Bounds-checked big-endian reads. Every read past the end throws InteropError, so a damaged or truncated file is
// reported in words instead of crashing with a RangeError.

export class InteropError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteropError';
  }
}

export class Bytes {
  private readonly view: DataView;

  constructor(readonly u8: Uint8Array, private readonly what = 'resource file') {
    this.view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  }

  get length(): number {
    return this.u8.length;
  }

  /** Throws unless [off, off + n) lies inside the bytes. */
  need(off: number, n: number): void {
    if (!Number.isSafeInteger(off) || !Number.isSafeInteger(n) || off < 0 || n < 0 || off + n > this.u8.length) {
      throw new InteropError(`The ${this.what} is truncated or damaged: it needs bytes ${off} to ${off + n} but has ${this.u8.length}.`);
    }
  }

  u8At(off: number): number {
    this.need(off, 1);
    return this.u8[off];
  }

  u16(off: number): number {
    this.need(off, 2);
    return this.view.getUint16(off);
  }

  u32(off: number): number {
    this.need(off, 4);
    return this.view.getUint32(off);
  }

  i32(off: number): number {
    this.need(off, 4);
    return this.view.getInt32(off);
  }

  slice(off: number, n: number): Uint8Array {
    this.need(off, n);
    return this.u8.slice(off, off + n);
  }

  /** n bytes at off as a view on the same memory (no copy; final review I6). */
  sub(off: number, n: number): Uint8Array {
    this.need(off, n);
    return this.u8.subarray(off, off + n);
  }

  /** Four bytes as ASCII text (a type or creator code). */
  fourCC(off: number): string {
    this.need(off, 4);
    return String.fromCharCode(...this.u8.subarray(off, off + 4));
  }
}

/** A forward cursor over Bytes, for stream formats. */
export class Cursor {
  pos = 0;
  readonly b: Bytes;

  constructor(u8: Uint8Array, what = 'heap') {
    this.b = new Bytes(u8, what);
  }

  get done(): boolean {
    return this.pos >= this.b.length;
  }

  get remaining(): number {
    return this.b.length - this.pos;
  }

  u8(): number {
    const v = this.b.u8At(this.pos);
    this.pos += 1;
    return v;
  }

  u16(): number {
    const v = this.b.u16(this.pos);
    this.pos += 2;
    return v;
  }

  u32(): number {
    const v = this.b.u32(this.pos);
    this.pos += 4;
    return v;
  }

  i32(): number {
    const v = this.b.i32(this.pos);
    this.pos += 4;
    return v;
  }

  bytes(n: number): Uint8Array {
    const v = this.b.slice(this.pos, n);
    this.pos += n;
    return v;
  }
}

let macRoman: { decode(b: Uint8Array): string } | undefined;

/** Decodes Mac OS Roman text, the encoding of Pascal strings in the container. */
export function decodeMacRoman(bytes: Uint8Array): string {
  macRoman ??= new TextDecoder('macintosh');
  return macRoman.decode(bytes);
}
