/**
 * Reads the files inside a ZIP archive (stored or deflated entries), in the browser or Node, with the built-in
 * DecompressionStream. Enough for HistData's downloads; not a general ZIP library (no ZIP64, no encryption).
 */

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

export interface ZipEntry {
  name: string;
  /** The entry's bytes, uncompressed. */
  bytes(): Promise<Uint8Array>;
}

export function zipEntries(buf: ArrayBuffer): ZipEntry[] {
  const v = new DataView(buf);
  // The end-of-central-directory record sits in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--)
    if (u32(v, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("Not a ZIP file");
  const count = u16(v, eocd + 10);
  let p = u32(v, eocd + 16);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(v, p) !== 0x02014b50) throw new Error("Damaged ZIP file");
    const method = u16(v, p + 10);
    const size = u32(v, p + 20);
    const nameLen = u16(v, p + 28);
    const extraLen = u16(v, p + 30);
    const commentLen = u16(v, p + 32);
    const local = u32(v, p + 42);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + u16(v, local + 26) + u16(v, local + 28);
    const data = new Uint8Array(buf, start, size);
    out.push({
      name,
      async bytes() {
        if (method === 0) return data.slice();
        if (method !== 8) throw new Error(`${name}: unsupported compression`);
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
    });
  }
  return out;
}
