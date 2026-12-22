import { StringDecoder } from 'string_decoder';

export const OUT_CAP = 20000;
export const CWD_MARK = '__OQ_CWD__';
export const FLOOD_BYTES = 12 * 1024 * 1024;

const ERR_CAP = 4000;
const HEAD_KEEP = OUT_CAP + 2000;
const TAIL_KEEP = 4096;
const MAX_FILE_KB = 8388608;

export function createCapture(onFlood) {
  const decoders = { out: new StringDecoder('utf8'), err: new StringDecoder('utf8') };
  let head = '', tail = '', stderr = '', chars = 0, size = 0, flooded = false;
  return {
    push(which, buf) {
      if (flooded) return;
      size += buf.length;
      const s = decoders[which].write(buf);
      if (s) {
        if (which === 'err' && stderr.length < ERR_CAP) stderr += s.slice(0, ERR_CAP - stderr.length);
        chars += s.length;
        if (head.length < HEAD_KEEP) head += s.slice(0, HEAD_KEEP - head.length);
        tail = tail.length + s.length > TAIL_KEEP ? (tail + s).slice(-TAIL_KEEP) : tail + s;
      }
      if (size > FLOOD_BYTES) { flooded = true; onFlood(); }
    },
    read: () => ({ transcript: chars <= HEAD_KEEP ? head : head + tail, stderr })
  };
}

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function posixScript(base, cmd, { cpuSeconds, maxFileKb = MAX_FILE_KB }) {
  return `ulimit -t ${cpuSeconds} 2>/dev/null || true
ulimit -f ${maxFileKb} 2>/dev/null || true
cd ${shellQuote(base)} || exit 1
${cmd}
__oq_ec=$?
printf '\\n${CWD_MARK}%s\\n' "$PWD"
exit $__oq_ec`;
}