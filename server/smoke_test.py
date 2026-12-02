"""Verify that a running IsaiVerse server answers with audible PCM, not a stub."""

import argparse
import io
import json
import struct
import wave
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def check_server(base_url: str) -> None:
    url = f"{base_url.rstrip('/')}/api/tts"
    headers = {"Content-Type": "application/json"}
    content = json.dumps({"text": "Welcome to IsaiVerse. Your Ga was flat. Let's try the phrase more slowly."}).encode()
    with urlopen(Request(url, content, headers), timeout=12) as response:
        assert response.status == 200
        assert response.headers.get_content_type() == "audio/wav"
        assert response.headers["Cache-Control"] == "no-store"
        wav_data = response.read()
    with wave.open(io.BytesIO(wav_data), "rb") as audio:
        assert (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) == (1, 2, 22_050)
        seconds = audio.getnframes() / audio.getframerate()
        assert 1 < seconds < 14, f"Unexpected audio duration: {seconds:.2f} seconds"
        peak = max(abs(sample) for (sample,) in struct.iter_unpack("<h", audio.readframes(audio.getnframes())))
        assert peak > 1500, f"Synthesized audio is too quiet: {peak} peak sample"
    request = Request(url, b'{"text":""}', headers)
    try:
        with urlopen(request, timeout=5):
            raise AssertionError("Blank text should return HTTP 400")
    except HTTPError as error:
        assert error.code == 400
        error.close()
    print(f"Verified {seconds:.2f}s of synthesized 22,050 Hz mono speech (peak {peak}) and blank-input rejection.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", nargs="?", default="http://127.0.0.1:8080")
    check_server(parser.parse_args().base_url)
