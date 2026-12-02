# Packaged guru voice

The Docker build downloads the Indian-English model published by NavGurukul AI Labs. The model repository declares AGPL-3.0. The publisher attributes the model to its `spicor-english` fine-tuning run based on the Piper LJSpeech voice. `fetch_voice.py` pins the publisher's commit and verifies the ONNX model and companion configuration with SHA-256 before installation.

- [NavGurukul model, revision a4ff93e](https://huggingface.co/navgurukul-ai-labs/text-to-speech-en-IN-piper/tree/a4ff93ef95684b5dafc3800b99fb78a6b4c30235)
- [OHF Voice Piper 1.8.0 source and GPL-3.0-or-later terms](https://github.com/OHF-Voice/piper1-gpl/tree/v1.8.0)
- [GNU Affero General Public License v3](https://www.gnu.org/licenses/agpl-3.0.html)

The server runs Piper on the host CPU. The browser sends short written English guru replies to the same-origin `POST /api/tts` endpoint and receives a WAV. The endpoint serves requests from memory and does not save replies or generated audio. Practice recordings stay in the browser's pitch engine. Browser speech fallback uses voices installed on the learner's device.

[Verba-TTS-Indic-Zero](https://suryatk.in/work/verba-tts) is available as a hosted research demo. A self-hosted model artifact, integration contract and redistribution license could not be verified from the publisher's pages.
