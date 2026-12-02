"""Serve the IsaiVerse build and synthesize short guru replies on the host CPU."""

import io
import json
import logging
import os
import socket
import threading
import wave
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from onnxruntime import InferenceSession, SessionOptions
from piper import PiperVoice, SynthesisConfig
from piper.config import PiperConfig

from fetch_voice import VOICE_FILENAME

MAX_BODY_BYTES = 4096
MAX_TEXT_CHARS = 420
LOG = logging.getLogger("isai-tts")


class GuruHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, voice, gate, **kwargs):
        self.voice = voice
        self.gate = gate
        super().__init__(*args, **kwargs)

    def log_message(self, *_):
        # Keep request paths, commands and dynamic replies out of access logs.
        pass

    def list_directory(self, _path):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_bytes(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def api_error(self, status, message):
        self.send_bytes(status, "application/json; charset=utf-8", json.dumps({"error": message}).encode())

    def do_GET(self):
        if self.path == "/healthz":
            self.send_bytes(HTTPStatus.OK, "application/json", b'{"status":"ready"}')
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/tts":
            self.api_error(HTTPStatus.NOT_FOUND, "Unknown route")
            return
        # Same-origin fetches may include Origin. Reject browser cross-origin requests.
        origin = self.headers.get("Origin")
        if origin:
            try:
                allowed = urlsplit(origin).netloc.lower() == self.headers.get("Host", "").lower()
            except ValueError:
                allowed = False
            if not allowed:
                self.api_error(HTTPStatus.FORBIDDEN, "Cross-origin speech requests are unavailable")
                return
        if self.headers.get_content_type() != "application/json":
            self.api_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Expected application/json")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_BODY_BYTES:
            self.api_error(HTTPStatus.BAD_REQUEST, "Send a short guru reply")
            return
        try:
            payload = json.loads(self.rfile.read(length))
            text = payload.get("text", "").strip()
        except (AttributeError, ValueError, RecursionError, socket.timeout):
            self.api_error(HTTPStatus.BAD_REQUEST, "Invalid speech request")
            return
        # Piper supports raw phoneme escapes in brackets. This endpoint accepts plain text only.
        text = text.replace("[", " ").replace("]", " ")
        if not 0 < len(text) <= MAX_TEXT_CHARS or not any(char.isalnum() for char in text):
            self.api_error(HTTPStatus.BAD_REQUEST, "Send a short, plain-text guru reply")
            return
        if not self.gate.acquire(blocking=False):
            self.api_error(HTTPStatus.SERVICE_UNAVAILABLE, "Guru speech is busy")
            return
        try:
            output = io.BytesIO()
            with wave.open(output, "wb") as audio:
                self.voice.synthesize_wav(text, audio, syn_config=SynthesisConfig(length_scale=1.04, volume=0.78))
            wav_data = output.getvalue()
            if len(wav_data) <= 44:
                self.api_error(HTTPStatus.UNPROCESSABLE_ENTITY, "The voice could not read the reply")
                return
        except Exception:
            LOG.warning("Guru synthesis failed")
            self.api_error(HTTPStatus.SERVICE_UNAVAILABLE, "Guru speech is unavailable")
            return
        finally:
            self.gate.release()
        self.send_bytes(HTTPStatus.OK, "audio/wav", wav_data)


class GuruServer(ThreadingHTTPServer):
    def get_request(self):
        client, address = super().get_request()
        client.settimeout(6)
        return client, address


def load_voice(path: Path) -> PiperVoice:
    options = SessionOptions()
    # A small thread pool avoids creating threads for every host core in a container.
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
    config = PiperConfig.from_dict(json.loads(Path(f"{path}.json").read_text(encoding="utf-8")))
    return PiperVoice(session=session, config=config)


def main():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # Avoid logging submitted replies from the speech library at any verbosity.
    logging.getLogger("piper").disabled = True
    logging.getLogger("piper.voice").disabled = True
    static = Path(os.environ.get("ISAI_STATIC_DIR", "dist"))
    voice_file = Path(os.environ.get("ISAI_VOICE_DIR", "voices")) / VOICE_FILENAME
    voice = load_voice(voice_file)
    handler = partial(GuruHandler, directory=str(static), voice=voice, gate=threading.Lock())
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8080"))
    with GuruServer((host, port), handler) as server:
        LOG.info("IsaiVerse listening on port %s", server.server_port)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
