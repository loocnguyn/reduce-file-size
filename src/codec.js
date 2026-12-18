import "./upng-setup.js";
import UPNG from "upng-js";
import { fitInside } from "./core/steps.js";

// Draws with the browser's own image code. Runs inside the worker.
async function draw(source, width, height, maxSide, background) {
  const size = fitInside(width, height, maxSide);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, size.width, size.height);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, size.width, size.height);
  return { canvas, context, ...size };
}

async function encode(canvas, type, quality) {
  const blob = await canvas.convertToBlob({ type, quality });
  // Browsers without a WebP encoder quietly return PNG.
  if (blob.type !== type) throw new Error("This browser cannot write this image type.");
  return new Uint8Array(await blob.arrayBuffer());
}

async function open(bytes, type, upright) {
  return createImageBitmap(new Blob([bytes], { type: `image/${type}` }), {
    imageOrientation: upright ? "from-image" : "none",
  });
}

export const codec = {
  async recode(bytes, type, step, { upright = false } = {}) {
    const bitmap = await open(bytes, type, upright);
    try {
      const { canvas, context, width, height } = await draw(bitmap, bitmap.width, bitmap.height, step.maxSide);
      if (type !== "png") return await encode(canvas, `image/${type}`, step.quality);
      const pixels = context.getImageData(0, 0, width, height).data;
      return new Uint8Array(UPNG.encode([pixels.buffer], width, height, step.colors));
    } finally {
      bitmap.close();
    }
  },

  async recodePdfJpeg(bytes, step) {
    const bitmap = await open(bytes, "jpeg", false);
    try {
      const { canvas, width, height } = await draw(bitmap, bitmap.width, bitmap.height, step.maxSide, "#fff");
      return { bytes: await encode(canvas, "image/jpeg", step.quality), width, height };
    } finally {
      bitmap.close();
    }
  },

  async encodePixels(rgba, width, height, step) {
    const bitmap = await createImageBitmap(new ImageData(rgba, width, height));
    try {
      const drawn = await draw(bitmap, width, height, step.maxSide, "#fff");
      return { bytes: await encode(drawn.canvas, "image/jpeg", step.quality), width: drawn.width, height: drawn.height };
    } finally {
      bitmap.close();
    }
  },
};
