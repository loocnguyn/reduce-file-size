import JSZip from "jszip";
import "./style.css";

const $ = (id) => document.getElementById(id);
const list = $("list");
let items = [];
let nextId = 1;
let worker = null;
let current = null;

const size = (bytes) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 ** 2).toFixed(2)} MB`;

function options() {
  const mode = document.querySelector('input[name="mode"]:checked').value;
  if (mode !== "target") return { level: mode };
  const megabytes = Number($("target").value);
  return megabytes > 0 ? { target: Math.floor(megabytes * 1024 ** 2) } : null;
}

function startWorker() {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => finish(data);
  worker.onerror = () => {
    // The worker is gone, for example out of memory. Report this file and go on with the next one.
    worker.terminate();
    worker = null;
    if (current) finish({ id: current.id, error: "The browser could not handle this file. It may be too big. Reload the page and try again." });
  };
}

function next() {
  if (current) return;
  const item = items.find((entry) => entry.state === "waiting");
  const chosen = options();
  if (!item || !chosen) return;
  if (!worker) startWorker();
  current = item;
  item.state = "working";
  draw(item);
  worker.postMessage({ id: item.id, file: item.file, options: chosen });
}

function finish({ id, bytes, changed, fits, error }) {
  const item = items.find((entry) => entry.id === id);
  current = null;
  if (item) {
    item.state = error ? "error" : "done";
    Object.assign(item, { changed, fits, error, blob: bytes ? new Blob([bytes], { type: item.file.type }) : null });
    draw(item);
  }
  summary();
  next();
}

function add(files) {
  for (const file of files) {
    const row = list.insertRow();
    for (let i = 0; i < 4; i++) row.insertCell();
    const item = { id: nextId++, file, row, state: "waiting" };
    items.push(item);
    draw(item);
  }
  const hasFiles = items.length > 0;
  $("results").hidden = !hasFiles;
  document.body.classList.toggle("has-files", hasFiles);
  summary();
  next();
}

function draw({ file, row, state, changed, fits, error, blob, id }) {
  const [name, before, after, action] = row.cells;
  name.textContent = file.name;
  name.className = "file-name";
  before.textContent = size(file.size);
  after.className = "";
  action.replaceChildren();
  action.className = "col-actions";
  if (state === "waiting") after.textContent = "Waiting";
  if (state === "working") {
    const bar = document.createElement("span");
    bar.className = "working-bar";
    bar.setAttribute("aria-hidden", "true");
    after.replaceChildren("Working...", bar);
  }
  if (state === "error") {
    after.textContent = error;
    after.className = "err";
  }
  if (state !== "done") return;

  if (changed) {
    const saved = document.createElement("strong");
    saved.className = "saved";
    saved.textContent = `${Math.round((1 - blob.size / file.size) * 100)}% smaller`;
    after.replaceChildren(`${size(blob.size)} `, saved);
  } else {
    after.textContent = fits && options()?.target ? "Already fits" : "Already small, nothing changed";
  }
  const bar = document.createElement("span");
  bar.className = "size-bar";
  bar.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  fill.className = "size-bar-fill";
  const ratio = file.size > 0 ? Math.min(100, Math.max(0, (blob.size / file.size) * 100)) : 100;
  fill.style.width = `${ratio.toFixed(2)}%`;
  bar.append(fill);
  after.append(bar);
  if (!fits) {
    const note = document.createElement("div");
    note.className = "warn";
    note.textContent = "This is the smallest it can go. It does not fit the size you asked for.";
    after.append(note);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn small";
  button.textContent = "Download";
  button.setAttribute("aria-label", `Download ${file.name}`);
  button.onclick = () => save(blob, outputName(items.find((entry) => entry.id === id)));
  action.append(button);
}

function outputName({ file, changed }) {
  return changed ? file.name.replace(/(\.[^.]+)?$/, "-small$1") : file.name;
}

function save(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function summary() {
  const done = items.filter((item) => item.state === "done");
  const before = done.reduce((sum, item) => sum + item.file.size, 0);
  const after = done.reduce((sum, item) => sum + item.blob.size, 0);
  const busy = items.some((item) => item.state === "waiting" || item.state === "working");
  $("download-all").disabled = busy || !done.length;
  $("total").textContent = done.length && !busy ? `${size(before)} down to ${size(after)} in total` : "";
}

function redo() {
  const valid = options() !== null;
  $("target").setAttribute("aria-invalid", String(!valid));
  if (!valid) return;
  if (current) {
    // The running result would use the old setting, so drop it.
    worker.terminate();
    worker = null;
    current = null;
  }
  for (const item of items) {
    item.state = "waiting";
    item.blob = null;
    draw(item);
  }
  summary();
  next();
}

$("file-input").onchange = (event) => {
  add(event.target.files);
  event.target.value = "";
};
const drop = $("drop");
for (const type of ["dragover", "dragleave", "drop"]) {
  window.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.toggle("over", type === "dragover");
    if (type === "drop") add(event.dataTransfer.files);
  });
}

let timer;
for (const input of document.querySelectorAll('input[name="mode"]')) input.onchange = redo;
$("target").oninput = () => {
  $("mode-target").checked = true;
  clearTimeout(timer);
  timer = setTimeout(redo, 500);
};

$("download-all").onclick = async () => {
  const done = items.filter((item) => item.state === "done");
  if (done.length === 1) return save(done[0].blob, outputName(done[0]));
  const zip = new JSZip();
  const used = new Set();
  for (const item of done) {
    const base = outputName(item);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base.replace(/(\.[^.]+)?$/, ` (${n})$1`);
    used.add(name.toLowerCase());
    zip.file(name, item.blob);
  }
  save(await zip.generateAsync({ type: "blob" }), "smaller-files.zip");
};
$("clear").onclick = () => {
  if (current) {
    worker.terminate();
    worker = null;
    current = null;
  }
  items = [];
  list.replaceChildren();
  $("results").hidden = true;
  document.body.classList.remove("has-files");
};
