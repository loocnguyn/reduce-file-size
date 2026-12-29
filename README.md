# Reduce File Size

Make PDF, Word, PowerPoint, Excel and image files smaller, right in your browser. Nothing is uploaded.

## What it does

- **Four settings.** Light, Balanced, Smallest, or "Fit under N MB" for upload limits.
- **PDF.** Pictures are made smaller. Text stays selectable, and transparency is kept.
- **DOCX, PPTX, XLSX.** Pictures are made smaller. Text, slides and formulas are not touched.
- **JPG, PNG, WebP.** Same file type out, photos stay upright, hidden data such as the GPS location is removed.
- **Many files at once**, downloaded one by one or as a zip.
- **Never bigger.** If a file cannot shrink, you get the original back.

## How it works

"Fit under" tries settings from gentle to strong with a binary search and keeps the gentlest one that fits.
The work runs in a Web Worker, so the page does not freeze.

| File | Job |
| --- | --- |
| `src/core/` | Plain logic with no browser code, covered by the tests |
| `src/codec.js` | Encodes pictures with the browser's own image code |
| `src/worker.js` | Runs a job away from the page |
| `src/main.js` | The page |

## Limits

- Signed or password protected PDFs are refused.
- CMYK, 1-bit and palette pictures inside a PDF stay as they are.
- Videos inside Office files stay as they are.

## Run it

```
npm install
npm run dev
npm test
npm run build
```

Built with [pdf-lib](https://github.com/Hopding/pdf-lib), [JSZip](https://github.com/Stuk/jszip) and [UPNG.js](https://github.com/photopea/UPNG.js).

## License

[MIT](LICENSE). The Geist fonts keep [their own license](public/fonts/LICENSE.txt).
