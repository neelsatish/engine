# Third-party notices

Engine is licensed under [AGPL-3.0](LICENSE). It builds on the components below, each under its own license.

Portions of Engine are derived from [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai and [Jarvis](https://github.com/EricTechPro/jarvis) by EricTechPro, both AGPL-3.0. Their copyright notices are kept where they appear in the source.

| Component | How it's used | License |
| --------- | ------------- | ------- |
| [Tauri](https://tauri.app) 2 (`tauri`, `tauri-build`) and plugins `tauri-plugin-single-instance`, `tauri-plugin-updater` | desktop shell, see `app/Cargo.toml` | MIT OR Apache-2.0 |
| [Node.js](https://nodejs.org) v24.22.2 | bundled runtime for the sidecar (version in `brain/fetch-node.sh`) | MIT |
| [@kenkaiiii/gg-agent](https://github.com/KenKaiii/gg-framework), gg-ai, gg-core 5.95.0 | agent framework in the sidecar | AGPL-3.0-only |
| [zod](https://zod.dev) 4.6.7 | schema validation in the sidecar | MIT |
| [@anthropic-ai/claude-agent-sdk](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) 0.3.318 | Claude sign-in support in the sidecar | Proprietary: "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance." (not open source) |
| Claude Code | downloaded at sign-in with Claude, not bundled | Anthropic's terms |
| [Doto](https://github.com/oliverlalan/Doto), [Martian Mono](https://github.com/evilmartians/mono) and [Readex Pro](https://github.com/ThomasJockin/readexpro) (its Arabic letters, for replies in Arabic) fonts | text in the app | SIL Open Font License 1.1, texts in `ui/onboarding/fonts/` |
| [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [ONNX export by istupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx) | Windows speech model, downloaded at setup, not bundled | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Holo 3.1 0.8B](https://huggingface.co/Hcompany/Holo-3.1-0.8B) by H Company, [GGUF export by mradermacher](https://huggingface.co/mradermacher/Holo-3.1-0.8B-GGUF) | GPU mode's pointer model (Windows), downloaded the first time GPU mode is turned on, not bundled | Apache-2.0 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server` b13417 (CUDA 13.5 or Vulkan build, with NVIDIA's CUDA runtime for the CUDA build) | runs the pointer model on the graphics card; downloaded with it, not bundled | MIT (CUDA runtime: NVIDIA CUDA EULA) |
| Microsoft Visual C++ runtime (`msvcp140.dll`, `msvcp140_1.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`) | installed beside the Windows helpers, which need it | Microsoft Visual Studio redistributable code terms |
| [parakeet-rs](https://github.com/altunenes/parakeet-rs) 0.4.3 | runs the speech model in the Windows voice helper | MIT OR Apache-2.0 |
| [Freefall](https://github.com/walidboulanouar/freefall), Copyright (c) 2026 Freefall contributors | the instant-command grammar (`brain/instant.mjs`) and the change-gated screenshot idea (`brain/frames.mjs`) are adapted from it | MIT |

## Full dependency list

These are the main components. To see every dependency, including indirect ones:

```bash
(cd brain && npm ls --all)
(cd app && cargo tree)
(cd helpers/windows/voice && cargo tree)
```
