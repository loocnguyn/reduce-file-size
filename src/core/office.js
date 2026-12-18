import JSZip from "jszip";
import { imageType, isAnimated, jpegOrientation } from "./detect.js";

// Word, PowerPoint and Excel files are zips. Only the pictures inside change; names and types stay the same,
// so the links between the parts of the document still work.
export async function openOffice(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const media = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/\/media\//i.test(entry.name)) continue;
    const data = await entry.async("uint8array");
    const type = imageType(data);
    if (!type || type === "webp" || isAnimated(data, type)) continue;
    if (type === "jpeg" && jpegOrientation(data) !== 1) continue;
    media.push({ name: entry.name, data, type, date: entry.date });
  }

  return async (step, codec) => {
    for (const { name, data, type, date } of media) {
      const smaller = await codec.recode(data, type, step).catch(() => null);
      zip.file(name, smaller && smaller.length < data.length ? smaller : data, { date, createFolders: false });
    }
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
  };
}
