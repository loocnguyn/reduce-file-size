const starts = (bytes, ...signature) => signature.every((value, i) => value === null || bytes[i] === value);

// Looks at the content, because a file extension can be wrong.
export function imageType(bytes) {
  if (starts(bytes, 0xff, 0xd8, 0xff)) return "jpeg";
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(bytes, 0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

export function detect(bytes, name = "") {
  const image = imageType(bytes);
  if (image) return image;
  if (includesAscii(bytes.subarray(0, 1024), "%PDF-")) return "pdf";
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04) && /\.(docx|pptx|xlsx)$/i.test(name)) return "office";
  return null;
}

export function includesAscii(bytes, text) {
  const codes = [...text].map((c) => c.charCodeAt(0));
  let at = bytes.indexOf(codes[0]);
  while (at !== -1) {
    if (codes.every((code, i) => bytes[at + i] === code)) return true;
    at = bytes.indexOf(codes[0], at + 1);
  }
  return false;
}

// Animated PNG and WebP would lose every frame but the first.
export function isAnimated(bytes, type) {
  const head = bytes.subarray(0, 4096);
  return (type === "png" && includesAscii(head, "acTL")) || (type === "webp" && includesAscii(head, "ANIM"));
}

// EXIF orientation of a JPEG: 1 means the pixels are already upright.
export function jpegOrientation(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda) break;
    const length = view.getUint16(at + 2);
    if (marker === 0xe1 && includesAscii(bytes.subarray(at + 4, at + 8), "Exif")) {
      const tiff = at + 10;
      const end = Math.min(bytes.length, at + 2 + length);
      if (tiff + 8 > end) return 1;
      const little = view.getUint16(tiff) === 0x4949;
      const directory = tiff + view.getUint32(tiff + 4, little);
      if (directory + 2 > end) return 1;
      const count = view.getUint16(directory, little);
      for (let i = 0; i < count; i++) {
        const entry = directory + 2 + i * 12;
        if (entry + 12 > end) return 1;
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
      }
      return 1;
    }
    at += 2 + length;
  }
  return 1;
}
