/**
 * What an uploaded file really is, from its contents: the name and type a browser sends can be anything.
 * This finds text or junk renamed to a photo; whether the picture shows a real ID, only a person can tell.
 */
export type FileKind = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "application/pdf";

/** Smaller pictures can't show a readable ID or a room. */
const MIN_SIDE = 100;

const text = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

function isJpeg(b: Uint8Array): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let sized = false;
  for (let at = 2; at + 4 <= b.length; ) {
    if (b[at] !== 0xff) return false;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++; // padding
      continue;
    }
    const length = v.getUint16(at + 2);
    if (length < 2) return false;
    // SOF0-15 (not DHT, JPG, DAC) hold the size; SOS starts the picture itself
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (at + 9 > b.length || v.getUint16(at + 5) < MIN_SIDE || v.getUint16(at + 7) < MIN_SIDE) return false;
      sized = true;
    }
    if (marker === 0xda) return sized && at + 2 + length < b.length;
    at += 2 + length;
  }
  return false;
}

function isPng(b: Uint8Array): boolean {
  if (b.length < 45 || text(b, 0, 8) !== "\x89PNG\r\n\x1a\n" || text(b, 12, 16) !== "IHDR") return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(16) < MIN_SIDE || v.getUint32(20) < MIN_SIDE) return false;
  let data = false;
  for (let at = 8; at + 12 <= b.length; at += 12 + v.getUint32(at)) {
    const type = text(b, at + 4, at + 8);
    if (type === "IDAT") data = true;
    if (type === "IEND") return data;
  }
  return false;
}

function isWebp(b: Uint8Array): boolean {
  if (b.length < 30 || text(b, 0, 4) !== "RIFF" || text(b, 8, 12) !== "WEBP") return false;
  const size = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, true);
  return ["VP8 ", "VP8L", "VP8X"].includes(text(b, 12, 16)) && size + 8 <= b.length;
}

function isHeic(b: Uint8Array): boolean {
  if (b.length < 1000 || text(b, 4, 8) !== "ftyp") return false;
  const next = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
  return ["heic", "heix", "heim", "heis", "hevc", "mif1", "msf1"].includes(text(b, 8, 12)) && next + 8 <= b.length && text(b, next + 4, next + 8) === "meta";
}

function isPdf(b: Uint8Array): boolean {
  const all = new TextDecoder("latin1").decode(b);
  return /^%PDF-[12]\.\d/.test(all) && all.slice(-2048).includes("%%EOF") && all.includes("startxref") && / obj\b/.test(all);
}

async function fileKind(file: File): Promise<FileKind | null> {
  const b = new Uint8Array(await file.arrayBuffer());
  if (isJpeg(b)) return "image/jpeg";
  if (isPng(b)) return "image/png";
  if (isWebp(b)) return "image/webp";
  if (isHeic(b)) return "image/heic";
  if (isPdf(b)) return "application/pdf";
  return null;
}

const EXTENSION: Record<FileKind, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" };

/** The file under its true type (a JPEG named .png is common and fine), or null if it is none of the allowed ones. */
export async function genuineFile(file: File, allowed: ReadonlySet<string>): Promise<File | null> {
  const kind = await fileKind(file);
  if (!kind || !allowed.has(kind)) return null;
  return new File([file], `${file.name.replace(/\.[^.]*$/, "") || "file"}.${EXTENSION[kind]}`, { type: kind });
}
