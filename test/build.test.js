import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { build } from "vite";

// The dev server hides problems that only the built worker has, such as a library that needs window.
test("the built worker starts without a window", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "reduce-build-"));
  try {
    await build({ root: join(import.meta.dirname, ".."), logLevel: "error", build: { outDir, emptyOutDir: true } });
    const file = (await readdir(join(outDir, "assets"))).find((name) => name.startsWith("worker-"));
    const scope = { setTimeout, clearTimeout, TextEncoder, TextDecoder, Blob, URL };
    scope.self = scope;
    vm.runInNewContext(await readFile(join(outDir, "assets", file), "utf8"), scope);
    assert.equal(typeof scope.onmessage, "function");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
