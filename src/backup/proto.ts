// A tiny protobuf writer: just enough to produce Mihon/Tachiyomi backup files.

const utf8 = new TextEncoder();

export class ProtoWriter {
  private chunks: Uint8Array[] = [];
  private size = 0;

  private push(bytes: Uint8Array) {
    this.chunks.push(bytes);
    this.size += bytes.length;
  }

  private varint(value: bigint) {
    const out: number[] = [];
    let v = BigInt.asUintN(64, value);
    while (v >= 0x80n) {
      out.push(Number(v & 0x7fn) | 0x80);
      v >>= 7n;
    }
    out.push(Number(v));
    this.push(Uint8Array.from(out));
  }

  private tag(field: number, wireType: number) {
    this.varint(BigInt((field << 3) | wireType));
  }

  /** int32/int64/bool fields. Zero and false are skipped, as protobuf does. */
  int(field: number, value: number | bigint | boolean | null | undefined) {
    if (value === null || value === undefined || value === false || value === 0 || value === 0n) return this;
    this.tag(field, 0);
    this.varint(typeof value === "boolean" ? 1n : BigInt(value));
    return this;
  }

  /** Like int, but written even when zero (for fields the reader requires). */
  intAlways(field: number, value: number | bigint) {
    this.tag(field, 0);
    this.varint(BigInt(value));
    return this;
  }

  float(field: number, value: number | null | undefined) {
    if (!value) return this;
    this.tag(field, 5);
    const buf = new DataView(new ArrayBuffer(4));
    buf.setFloat32(0, value, true);
    this.push(new Uint8Array(buf.buffer));
    return this;
  }

  bytes(field: number, value: Uint8Array) {
    this.tag(field, 2);
    this.varint(BigInt(value.length));
    this.push(value);
    return this;
  }

  string(field: number, value: string | null | undefined, always = false) {
    if (value === null || value === undefined || (value === "" && !always)) return this;
    return this.bytes(field, utf8.encode(value));
  }

  message(field: number, build: (w: ProtoWriter) => void) {
    const inner = new ProtoWriter();
    build(inner);
    return this.bytes(field, inner.finish());
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.size);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}
