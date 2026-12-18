import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import JSZip from "jszip";
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { detect, jpegOrientation } from "../src/core/detect.js";
import { toRgba, undoPngFilter } from "../src/core/pdf.js";
import { reduceFile } from "../src/core/reduce.js";
import { STEPS, fitInside, searchSteps } from "../src/core/steps.js";

const jpeg = (length) => {
  const bytes = new Uint8Array(length);
  bytes.set([0xff, 0xd8, 0xff, 0xda]);
  return bytes;
};
// Stands in for the browser: the stronger the step, the smaller the picture.
const codec = {
  recode: async (bytes, type, step) => jpeg(Math.round(bytes.length * step.quality)),
  recodePdfJpeg: async (bytes, step) => ({ bytes: jpeg(Math.round(bytes.length * step.quality)), width: 100, height: 80 }),
  encodePixels: async (rgba, width, height) => ({ bytes: jpeg(50), width, height }),
};

async function pdfWithImage(extra = {}, contents = jpeg(200_000)) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  page.drawText("Keep this text");
  const dict = doc.context.obj({ Type: "XObject", Subtype: "Image", Width: 1000, Height: 800, BitsPerComponent: 8,
    ColorSpace: "DeviceRGB", Filter: "DCTDecode", Length: contents.length, ...extra });
  const ref = doc.context.register(PDFRawStream.of(dict, contents));
  page.node.newXObject("Pic", ref);
  return doc.save();
}
async function imageIn(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().map(([, o]) => o)
    .find((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
}

test("fitInside keeps the shape and never enlarges", () => {
  assert.deepEqual(fitInside(4000, 2000, 1000), { width: 1000, height: 500 });
  assert.deepEqual(fitInside(300, 200, 1000), { width: 300, height: 200 });
  assert.deepEqual(fitInside(5000, 1, 100), { width: 100, height: 1 });
});

test("searchSteps finds the gentlest step that fits, whatever the target", async () => {
  const sizeOf = (step) => Math.round(step.quality * 1000);
  for (let target = 100; target <= 900; target += 50) {
    const found = await searchSteps(target, async (step) => new Uint8Array(sizeOf(step)));
    const expected = STEPS.map(sizeOf).find((s) => s <= target) ?? sizeOf(STEPS.at(-1));
    assert.equal(found.length, expected, `target ${target}`);
  }
});

test("a file type is read from the content", () => {
  assert.equal(detect(jpeg(20), "photo.png"), "jpeg");
  assert.equal(detect(new TextEncoder().encode("%PDF-1.7"), "x"), "pdf");
  assert.equal(detect(new Uint8Array([0x50, 0x4b, 3, 4]), "a.zip"), null);
  assert.equal(detect(new Uint8Array([0x50, 0x4b, 3, 4]), "a.PPTX"), "office");
  assert.equal(detect(new Uint8Array(0), "empty.pdf"), null);
});

test("jpegOrientation reads EXIF and survives a cut off file", () => {
  const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
    0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0xff, 0xda]);
  assert.equal(jpegOrientation(exif), 6);
  assert.equal(jpegOrientation(exif.slice(0, 25)), 1);
  assert.equal(jpegOrientation(jpeg(10)), 1);
});

test("PDF: pictures shrink, size fields match, pages stay", async () => {
  const input = await pdfWithImage();
  const { bytes, changed } = await reduceFile(input, "a.pdf", { level: "balanced" }, codec);
  assert.ok(changed && bytes.length < input.length * 0.75);
  const image = await imageIn(bytes);
  assert.equal(image.dict.get(PDFName.of("Width")).asNumber(), 100);
  assert.equal(image.dict.get(PDFName.of("Height")).asNumber(), 80);
  assert.equal(image.dict.get(PDFName.of("Length")).asNumber(), image.contents.length);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test("PDF: raw pixels become a JPEG", async () => {
  const input = await pdfWithImage({ Width: 100, Height: 100, Filter: "FlateDecode" },
    deflateSync(Uint8Array.from({ length: 30_000 }, (_, i) => (i * 7919) % 251)));
  const image = await imageIn((await reduceFile(input, "a.pdf", { level: "light" }, codec)).bytes);
  assert.equal(String(image.dict.get(PDFName.of("Filter"))), "/DCTDecode");
});

test("PDF: CMYK, masks and color keys are left alone", async () => {
  for (const extra of [{ ColorSpace: "DeviceCMYK" }, { ImageMask: true }, { Mask: [0, 10, 0, 10, 0, 10] }, { Decode: [1, 0, 1, 0, 1, 0] }]) {
    const image = await imageIn((await reduceFile(await pdfWithImage(extra), "a.pdf", { level: "smallest" }, codec)).bytes);
    assert.equal(image.contents.length, 200_000, JSON.stringify(extra));
  }
});

test("PDF: signed, broken and locked files give a clear error", async () => {
  const text = (value) => new TextEncoder().encode(value);
  await assert.rejects(reduceFile(text("%PDF-1.7 /ByteRange [0 1 2 3]"), "a.pdf", { level: "light" }, codec), /signature/);
  await assert.rejects(reduceFile(text("%PDF-1.7 nothing here"), "a.pdf", { level: "light" }, codec), /could not be read/);
  const locked = await PDFDocument.create();
  locked.addPage();
  locked.context.trailerInfo.Encrypt = locked.context.register(locked.context.obj({ V: PDFNumber.of(1) }));
  await assert.rejects(reduceFile(await locked.save({ useObjectStreams: false }), "a.pdf", { level: "light" }, codec), /password/);
});

test("Office: only pictures change", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("ppt/slides/slide1.xml", "<p:sld>Hello</p:sld>");
  zip.file("ppt/media/image1.jpeg", jpeg(100_000), { compression: "STORE" });
  zip.file("ppt/media/movie.mp4", new Uint8Array(500).fill(7));
  const input = await zip.generateAsync({ type: "uint8array" });
  const out = await JSZip.loadAsync((await reduceFile(input, "deck.pptx", { level: "balanced" }, codec)).bytes);
  assert.deepEqual(Object.keys(out.files).filter((n) => !n.endsWith("/")).sort(),
    ["[Content_Types].xml", "ppt/media/image1.jpeg", "ppt/media/movie.mp4", "ppt/slides/slide1.xml"]);
  assert.equal(await out.file("ppt/slides/slide1.xml").async("string"), "<p:sld>Hello</p:sld>");
  assert.equal((await out.file("ppt/media/movie.mp4").async("uint8array")).length, 500);
  assert.equal((await out.file("ppt/media/image1.jpeg").async("uint8array")).length, 66_000);
});

test("target: untouched when it already fits, honest when it cannot", async () => {
  const photo = jpeg(1000);
  assert.deepEqual(await reduceFile(photo, "a.jpg", { target: 1000 }, codec), { bytes: photo, changed: false, fits: true });
  const result = await reduceFile(photo, "a.jpg", { target: 10 }, codec);
  assert.equal(result.fits, false);
  assert.equal(result.bytes.length, 200);
});

test("never returns a bigger file, and refuses unknown types", async () => {
  const bigger = { recode: async (bytes) => jpeg(bytes.length * 2) };
  const photo = jpeg(1000);
  const result = await reduceFile(photo, "a.jpg", { level: "light" }, bigger);
  assert.equal(result.bytes, photo);
  assert.equal(result.changed, false);
  await assert.rejects(reduceFile(new Uint8Array(50), "a.txt", { level: "light" }, codec), /not supported/);
});

test("gray pixels fill all three colors", () => {
  assert.deepEqual([...toRgba([9, 200], 2, 1)], [9, 9, 9, 255, 200, 200, 200, 255]);
});

test("undoPngFilter reverses all five PNG filters", () => {
  const rowBytes = 12;
  const pixels = Uint8Array.from({ length: rowBytes * 5 }, (_, i) => (i * 73 + i * i) % 256);
  const at = (x, y) => (x < 0 || y < 0 ? 0 : pixels[y * rowBytes + x]);
  const paeth = (a, b, c) => [a, b, c].reduce((best, v) => (Math.abs(a + b - c - v) < Math.abs(a + b - c - best) ? v : best));
  const guesses = [() => 0, (a) => a, (a, b) => b, (a, b) => (a + b) >> 1, paeth];
  const filtered = [];
  for (let y = 0; y < 5; y++) {
    filtered.push(y);
    for (let x = 0; x < rowBytes; x++) filtered.push((at(x, y) - guesses[y](at(x - 3, y), at(x, y - 1), at(x - 3, y - 1)) + 256) % 256);
  }
  assert.deepEqual(undoPngFilter(Uint8Array.from(filtered), rowBytes, 5, 3), pixels);
  assert.equal(undoPngFilter(new Uint8Array(5), rowBytes, 5, 3), null);
});

test("PDF: a transparency mask stays gray", async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const image = (space, extra) => doc.context.register(PDFRawStream.of(doc.context.obj({ Subtype: "Image", Width: 100, Height: 100,
    BitsPerComponent: 8, ColorSpace: space, Filter: "DCTDecode", ...extra }), jpeg(50_000)));
  const mask = image("DeviceGray", {});
  const picture = image("DeviceRGB", { SMask: mask });
  const out = await PDFDocument.load((await reduceFile(await doc.save(), "a.pdf", { level: "smallest" }, codec)).bytes);
  assert.equal(String(out.context.lookup(mask).dict.get(PDFName.of("ColorSpace"))), "/DeviceGray");
  assert.ok(out.context.lookup(picture).contents.length < 50_000);
});
