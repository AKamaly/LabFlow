// XDR (RFC 4506) encoding for the subset ONC RPC and VXI-11 use:
// unsigned and signed 32-bit integers, booleans, variable-length opaque data and strings.
// Every item is a multiple of 4 bytes, big endian.

const textEncoder = new TextEncoder();

function word(): Buffer {
  return Buffer.alloc(4);
}

export function encodeU32(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error(`XDR unsigned int out of range: ${n}`);
  const b = word();
  b.writeUInt32BE(n, 0);
  return b;
}

export function encodeI32(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < -0x80000000 || n > 0x7fffffff) throw new Error(`XDR int out of range: ${n}`);
  const b = word();
  b.writeInt32BE(n, 0);
  return b;
}

export function encodeBool(v: boolean): Uint8Array {
  return encodeU32(v ? 1 : 0);
}

function pad(n: number): number {
  return (4 - (n % 4)) % 4;
}

/** Variable-length opaque: u32 length, the bytes, zero padding to a multiple of 4. */
export function encodeOpaque(data: Uint8Array): Uint8Array {
  const out = Buffer.alloc(4 + data.length + pad(data.length));
  out.writeUInt32BE(data.length, 0);
  out.set(data, 4);
  return out;
}

/** XDR string: same layout as opaque, UTF-8 bytes (ASCII in practice). */
export function encodeString(s: string): Uint8Array {
  return encodeOpaque(textEncoder.encode(s));
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  return Buffer.concat(parts);
}

export class Reader {
  private pos = 0;
  private readonly view: Buffer;

  constructor(buf: Uint8Array, offset = 0) {
    this.view = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    this.pos = offset;
  }

  get offset(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.view.length - this.pos;
  }

  private need(n: number): void {
    if (this.pos + n > this.view.length) throw new Error('XDR data ended early');
  }

  u32(): number {
    this.need(4);
    const v = this.view.readUInt32BE(this.pos);
    this.pos += 4;
    return v;
  }

  i32(): number {
    this.need(4);
    const v = this.view.readInt32BE(this.pos);
    this.pos += 4;
    return v;
  }

  bool(): boolean {
    return this.u32() !== 0;
  }

  fixedOpaque(n: number): Uint8Array {
    this.need(n + pad(n));
    const v = Uint8Array.prototype.slice.call(this.view, this.pos, this.pos + n);
    this.pos += n + pad(n);
    return v;
  }

  opaque(): Uint8Array {
    const n = this.u32();
    return this.fixedOpaque(n);
  }

  string(): string {
    return Buffer.from(this.opaque()).toString('utf8');
  }

  /** The unread bytes, without consuming them. */
  rest(): Uint8Array {
    return this.view.subarray(this.pos);
  }
}
