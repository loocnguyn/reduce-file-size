import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { includesAscii } from "./detect.js";

const name = (value) => PDFName.of(value);
const MIN_PIXELS = 64 * 64;

export async function openPdf(bytes) {
  if (includesAscii(bytes, "/ByteRange")) {
    throw new Error("This PDF has a digital signature. Making it smaller would break the signature.");
  }
  // Loaded here once so a locked or broken file fails early with a clear message.
  await load(bytes);
  return async (step, codec) => {
    const doc = await load(bytes);
    const streams = doc.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream);
    // Transparency masks must stay gray, so they are never turned into color JPEGs.
    const masks = new Set(streams.flatMap(([, { dict }]) => [dict.get(name("SMask")), dict.get(name("Mask"))]));
    for (const [ref, object] of streams) {
      const image = masks.has(ref) ? null : await shrinkImage(doc.context, object, step, codec).catch(() => null);
      const smaller = image ?? compress(doc.context, object);
      if (smaller) doc.context.assign(ref, smaller);
    }
    return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  };
}

async function load(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    doc.getPageCount(); // Throws when the file has no readable pages.
    return doc;
  } catch (error) {
    if (/encrypted/i.test(error.message)) throw new Error("This PDF is locked with a password. Unlock it first.");
    throw new Error("This PDF could not be read. It may be damaged.");
  }
}

// Some programs store data without any compression.
function compress(context, { dict, contents }) {
  if (dict.has(name("Filter")) || dict.has(name("F"))) return null;
  const packed = context.flateStream(contents);
  if (packed.contents.length >= contents.length) return null;
  const next = dict.clone(context);
  next.delete(name("DecodeParms"));
  next.set(name("Filter"), name("FlateDecode"));
  next.set(name("Length"), PDFNumber.of(packed.contents.length));
  return PDFRawStream.of(next, packed.contents);
}

async function shrinkImage(context, stream, step, codec) {
  const { dict } = stream;
  const get = (key) => dict.lookup(name(key));
  const number = (key) => (get(key) instanceof PDFNumber ? get(key).asNumber() : 0);
  if (get("Subtype") !== name("Image") || String(get("ImageMask")) === "true") return null;
  // A Decode array, a color key mask or a matte refers to the exact old color values.
  if (get("Decode") || get("Mask") instanceof PDFArray || get("SMask")?.dict?.has(name("Matte"))) return null;

  const width = number("Width");
  const height = number("Height");
  const channels = channelCount(context, get("ColorSpace"));
  if (width * height < MIN_PIXELS || !channels || number("BitsPerComponent") !== 8) return null;

  let filter = get("Filter");
  if (filter instanceof PDFArray) {
    if (filter.size() !== 1) return null;
    filter = filter.lookup(0);
  }
  let image;
  if (filter === name("DCTDecode")) {
    image = await codec.recodePdfJpeg(stream.contents, step);
  } else if (!filter || filter === name("FlateDecode")) {
    let parms = get("DecodeParms");
    if (parms instanceof PDFArray) parms = parms.lookup(0);
    const parameter = (key, fallback) => parms?.lookup?.(name(key))?.asNumber?.() ?? fallback;
    const predictor = filter ? parameter("Predictor", 1) : 1;
    let pixels = filter ? decodePDFRawStream(stream).decode() : stream.contents;
    if (predictor >= 10) {
      if (parameter("Columns", 1) !== width || parameter("Colors", 1) !== channels) return null;
      pixels = undoPngFilter(pixels, width * channels, height, channels);
    } else if (predictor !== 1) return null;
    if (!pixels || pixels.length < width * height * channels) return null;
    image = await codec.encodePixels(toRgba(pixels, width * height, channels), width, height, step);
  }
  if (!image || image.bytes.length >= stream.contents.length) return null;

  const next = dict.clone(context);
  next.set(name("Filter"), name("DCTDecode"));
  next.set(name("ColorSpace"), name("DeviceRGB"));
  next.set(name("Width"), PDFNumber.of(image.width));
  next.set(name("Height"), PDFNumber.of(image.height));
  next.set(name("Length"), PDFNumber.of(image.bytes.length));
  next.delete(name("DecodeParms"));
  return PDFRawStream.of(next, image.bytes);
}

// 3 for RGB, 1 for gray, 0 for anything a browser would show in other colors, such as CMYK.
function channelCount(context, space) {
  if (space === name("DeviceRGB")) return 3;
  if (space === name("DeviceGray")) return 1;
  if (space instanceof PDFArray && space.lookup(0) === name("ICCBased")) {
    const count = space.lookup(1)?.dict?.lookup(name("N"))?.asNumber?.();
    return count === 3 || count === 1 ? count : 0;
  }
  return 0;
}

export function toRgba(pixels, count, channels) {
  const rgba = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = pixels[i * channels + (channels === 3 ? c : 0)];
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

// PNG stores each row as the difference from its neighbours, with one byte in front that says which one.
export function undoPngFilter(data, rowBytes, rows, pixelBytes) {
  if (data.length < (rowBytes + 1) * rows) return null;
  const out = new Uint8Array(rowBytes * rows);
  for (let y = 0; y < rows; y++) {
    const from = y * (rowBytes + 1);
    const to = y * rowBytes;
    const filter = data[from];
    if (filter > 4) return null;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= pixelBytes ? out[to + x - pixelBytes] : 0;
      const up = y ? out[to + x - rowBytes] : 0;
      const corner = y && x >= pixelBytes ? out[to + x - rowBytes - pixelBytes] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const a = Math.abs(up - corner);
        const b = Math.abs(left - corner);
        const c = Math.abs(left + up - 2 * corner);
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[to + x] = data[from + 1 + x] + guess;
    }
  }
  return out;
}
