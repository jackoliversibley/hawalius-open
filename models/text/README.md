# Text models

The two models the app's number reader runs in the browser (`src/text.js`, `scripts/text-math.mjs`), from
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4, as ONNX files from the `@gutenye/ocr-models` npm
package (1.4.2), unchanged:

| File | What it does | Licence |
|---|---|---|
| `ch_PP-OCRv4_det_infer.onnx` | finds lines of text in a photo | Apache 2.0 |
| `ch_PP-OCRv4_rec_infer.onnx` | reads one line (Chinese and Latin letters, numbers) | Apache 2.0 |
| `ppocr_keys_v1.txt` | the recogniser's characters, one a line | Apache 2.0 |

`npm run build` copies them to `dist/assets/models/text/`. Only how many numbers a photo has is kept, never the text.
