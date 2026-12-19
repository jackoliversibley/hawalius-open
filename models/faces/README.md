# Face models

The two models the app's face finder runs in the browser (`src/faces.js`, `scripts/face-math.mjs`), from
[OpenCV Zoo](https://github.com/opencv/opencv_zoo), unchanged:

| File | What it does | Licence |
|---|---|---|
| `face_detection_yunet_2023mar.onnx` | YuNet: finds faces and five landmarks on each | MIT |
| `face_recognition_sface_2021dec_int8.onnx` | SFace, 8-bit: 128 numbers per face, close together for the same person | Apache 2.0 |

`npm run build` copies them to `dist/assets/models/`, with ONNX Runtime Web (MIT) to run them. The 8-bit SFace is
used because the full one (39 MB) is over Cloudflare's 25 MB limit for one file; `scripts/tag-photos.py` on a Mac
uses the full one, so the two are never compared with each other.
