import { detect, isAnimated } from "./detect.js";
import { openOffice } from "./office.js";
import { openPdf } from "./pdf.js";
import { LEVELS, STEPS, searchSteps } from "./steps.js";

// options: { level: "light" | "balanced" | "smallest" } or { target: bytes }.
// Never returns a file bigger than the original.
export async function reduceFile(bytes, fileName, options, codec) {
  const { target } = options;
  if (target && bytes.length <= target) return { bytes, changed: false, fits: true };

  const type = detect(bytes, fileName);
  let run;
  if (type === "pdf") run = await openPdf(bytes);
  else if (type === "office") run = await openOffice(bytes);
  else if (type) {
    if (isAnimated(bytes, type)) throw new Error("Animated images are not supported.");
    run = (step) => codec.recode(bytes, type, step, { upright: true });
  } else throw new Error("This type of file is not supported.");

  const result = target
    ? await searchSteps(target, (step) => run(step, codec))
    : await run(STEPS[LEVELS[options.level]], codec);

  const changed = result.length < bytes.length;
  const output = changed ? result : bytes;
  return { bytes: output, changed, fits: !target || output.length <= target };
}
