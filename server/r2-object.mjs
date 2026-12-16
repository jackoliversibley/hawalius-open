// The parts of an R2 object the app uses: key, size, etag, httpEtag, uploaded, httpMetadata, writeHttpMetadata(),
// and with a body, body / arrayBuffer() / text() / json().
export class R2Object {
  constructor(key, { size = 0, etag = "", uploaded = new Date(), httpMetadata = {} } = {}) {
    Object.assign(this, { key, size, etag, uploaded, httpMetadata });
    this.httpEtag = `"${etag}"`;
  }
  writeHttpMetadata(headers) {
    const m = this.httpMetadata || {};
    if (m.contentType) headers.set("content-type", m.contentType);
    if (m.cacheControl) headers.set("cache-control", m.cacheControl);
    if (m.contentDisposition) headers.set("content-disposition", m.contentDisposition);
  }
  withBody(bytes) {
    const o = Object.create(R2Object.prototype);
    Object.assign(o, this);
    const u8 = new Uint8Array(bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes);
    o.size = u8.byteLength;
    Object.defineProperty(o, "body", { enumerable: true, get: () => new Response(u8).body });
    o.arrayBuffer = async () => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    o.text = async () => new TextDecoder().decode(u8);
    o.json = async () => JSON.parse(new TextDecoder().decode(u8));
    o.bytes = async () => u8;
    return o;
  }
}

export async function bytesOf(value) {
  if (value == null) return new Uint8Array();
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (typeof value.getReader === "function") return new Uint8Array(await new Response(value).arrayBuffer());
  throw new Error("Can't store that kind of value");
}
