"""Serve the IsaiVerse build and synthesize short guru replies on the host CPU."""

import io
import json
import logging
import os
import re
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


def video_range(header, size):
    match = re.fullmatch(r"bytes=(\d{0,20})-(\d{0,20})", header)
    if not match or not any(match.groups()) or size == 0:
        return None
    first, last = match.groups()
    if first:
        start = int(first)
        end = min(size - 1, int(last)) if last else size - 1
    else:
        start, end = max(0, size - int(last)), size - 1
    return (start, end) if 0 <= start <= end < size else None


def read_site_headers(static):
    path = static / "_headers"
    if not path.is_file():
        return ()
    global_rules = path.read_text(encoding="utf-8").split("\n\n", 1)[0]
    return tuple(tuple(line.strip().split(": ", 1)) for line in global_rules.splitlines()[1:])


class GuruHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, voice, gate, site_headers, **kwargs):
        self.voice = voice
        self.gate = gate
        self.site_headers = site_headers
        self.video_bytes = None
        super().__init__(*args, **kwargs)

    def log_message(self, *_):
        # Keep request paths, commands and dynamic replies out of access logs.
        pass

    def list_directory(self, _path):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None

    def end_headers(self):
        path = urlsplit(self.path).path
        if self.site_headers and not path.startswith("/api/") and path != "/healthz":
            for name, value in self.site_headers:
                self.send_header(name, value)
            cache = "public, max-age=31536000, immutable" if path.startswith("/assets/") else "no-cache"
            self.send_header("Cache-Control", cache)
        else:
            self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_head(self):
        path = urlsplit(self.path).path
        if path == "/_headers":
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        requested = self.headers.get("Range")
        asset = Path(self.translate_path(path))
        if not requested or not path.startswith("/assets/") or asset.suffix not in {".mp4", ".webm"} or not asset.is_file():
            return super().send_head()

        size = asset.stat().st_size
        bounds = video_range(requested, size)
        if not bounds:
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        start, end = bounds
        length = end - start + 1
        stream = asset.open("rb")
        stream.seek(start)
        self.video_bytes = length
        self.send_response(HTTPStatus.PARTIAL_CONTENT)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", self.guess_type(str(asset)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(length))
        self.end_headers()
        return stream

    def copyfile(self, source, outputfile):
        if self.video_bytes is None:
            return super().copyfile(source, outputfile)
        remaining = self.video_bytes
        while remaining:
            block = source.read(min(64 * 1024, remaining))
            if not block:
                break
            outputfile.write(block)
            remaining -= len(block)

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
    handler = partial(GuruHandler, directory=str(static), voice=voice, gate=threading.Lock(), site_headers=read_site_headers(static))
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
