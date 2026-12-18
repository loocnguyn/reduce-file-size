import { codec } from "./codec.js";
import { reduceFile } from "./core/reduce.js";

self.onmessage = async ({ data: { id, file, options } }) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await reduceFile(bytes, file.name, options, codec);
    self.postMessage({ id, ...result }, [result.bytes.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error.message || "This file could not be made smaller." });
  }
};
