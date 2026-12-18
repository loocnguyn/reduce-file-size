import pako from "pako";

// In a production build UPNG.js reads pako from window, which a worker does not have. Import this before it.
globalThis.window ??= { pako };
