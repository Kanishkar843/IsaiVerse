# IsaiVerse AI

IsaiVerse AI is a browser-based Carnatic singing practice studio. Set your Shruti, play a soft tanpura drone, and practice Sarali Varisai or the Tamil devotional phrase Vēl Vēl Murugā. The studio shows your pitch live and recommends a follow-up drill based on your take.

## Run locally

With Python 3 installed, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

On Windows, use `py` in place of `python3` if needed. Open [http://localhost:8000](http://localhost:8000) and allow microphone access when prompted. Use headphones if the drone or metronome is on.

The prototype requires no API keys or build step. Microphone audio is analyzed in the browser. The Tamil pronunciation check estimates vowel sounds, and spoken examples depend on the device having a Tamil voice.
