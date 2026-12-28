# Third-party components

Everything the plugin uses, where it comes from, and its license. No cloud services, no API keys.
Kept up to date as the plugin changes.

| Component | Version | Used for | License | Source |
|---|---|---|---|---|
| **Vencord** | 1.15.22 (this checkout) | Host client mod; plugin compiles into it | GPL-3.0-or-later | https://github.com/Vendicated/Vencord |
| **sherpa-onnx-node** (npm) | 2.0.4 | Node-API binding + JS wrapper (`OfflineRecognizer`) | Apache-2.0 | https://github.com/k2-fsa/sherpa-onnx |
| **sherpa-onnx-win-x64** (npm) | 2.0.4 | Prebuilt `sherpa-onnx.node`, `sherpa-onnx-c-api.dll` | Apache-2.0 | https://github.com/k2-fsa/sherpa-onnx |
| **ONNX Runtime** (bundled `onnxruntime.dll` in sherpa-onnx-win-x64) | as shipped in 2.0.4 | CPU inference kernels (int8/MLAS) | MIT | https://github.com/microsoft/onnxruntime |
| **NVIDIA Parakeet TDT 0.6B v2** (weights) | int8 converted ONNX | English speech-to-text model | **CC-BY-4.0** (attribution required) | https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2 |
| ↳ converted ONNX export | `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8` | Model files used by sherpa-onnx | CC-BY-4.0 (inherits model license) | https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8 |
| **Peel Listen 1** (weights, 71 MB version) | int8 ONNX | English speech-to-text model (default) | Apache-2.0 | https://huggingface.co/BananaPeelLabs/peel-listen-1 |
| **idb-keyval** (via Vencord `DataStore`) | 6.2.0 | IndexedDB cache | Apache-2.0 | https://github.com/jakearchibald/idb-keyval |

## Attribution notice (CC-BY-4.0)

The optional Parakeet model is **NVIDIA Parakeet TDT 0.6B v2** by NVIDIA, licensed under
Creative Commons Attribution 4.0 International (CC-BY-4.0). The ONNX int8 conversion is
distributed by the sherpa-onnx project (`csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8`).
No changes were made to the weights; they are downloaded unmodified from the export above.

## Notes

- The plugin files in this folder are GPL-3.0-or-later because they are compiled into Vencord,
  which is GPL-3.0-or-later. (GPLv3 and Apache-2.0/MIT are compatible; CC-BY-4.0 applies to the
  model files, which are downloaded separately at setup time and not linked into the binary.)
- Nothing is fetched at runtime from Hugging Face, GitHub or any speech API. The only network
  request the plugin ever makes is downloading a voice-note attachment (once) from Discord's own
  CDN (`cdn.discordapp.com` / `media.discordapp.net`).
- Not used (deliberately): any cloud transcription endpoint (Groq, Azure, OpenAI, …), whisper.cpp,
  ffmpeg, any telemetry or logging SDK.
