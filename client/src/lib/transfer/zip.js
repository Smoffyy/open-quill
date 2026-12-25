const END_SIGNATURE = 0x06054b50;
const ENTRY_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_BYTES = 22;
const ENTRY_BYTES = 46;
const LOCAL_BYTES = 30;
const COMMENT_MAX = 0xffff;
const STORED = 0;
const DEFLATED = 8;

const viewOf = async (blob, start, end) => new DataView(await blob.slice(start, end).arrayBuffer());

export async function isZip(blob) {
  return blob.size >= END_BYTES && (await viewOf(blob, 0, 4)).getUint32(0, true) === LOCAL_SIGNATURE;
}

async function openEntry(blob, { method, packed, offset }) {
  const head = await viewOf(blob, offset, offset + LOCAL_BYTES);
  const start = offset + LOCAL_BYTES + head.getUint16(26, true) + head.getUint16(28, true);
  const data = blob.slice(start, start + packed);
  if (method === STORED) return data;
  if (method !== DEFLATED) throw new Error('unsupported compression');
  return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

export async function readZip(blob) {
  const from = Math.max(0, blob.size - END_BYTES - COMMENT_MAX);
  const tail = await viewOf(blob, from, blob.size);
  let end = tail.byteLength - END_BYTES;
  while (end >= 0 && tail.getUint32(end, true) !== END_SIGNATURE) end--;
  if (end < 0) throw new Error('no directory');
  const start = tail.getUint32(end + 16, true);
  const directory = await viewOf(blob, start, start + tail.getUint32(end + 12, true));
  const entries = [];
  let at = 0;
  while (at + ENTRY_BYTES <= directory.byteLength && directory.getUint32(at, true) === ENTRY_SIGNATURE) {
    const nameLength = directory.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, at + ENTRY_BYTES, nameLength));
    const place = { method: directory.getUint16(at + 10, true), packed: directory.getUint32(at + 20, true), offset: directory.getUint32(at + 42, true) };
    entries.push({ name, open: () => openEntry(blob, place) });
    at += ENTRY_BYTES + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
  }
  if (!entries.length) throw new Error('empty directory');
  return entries;
}