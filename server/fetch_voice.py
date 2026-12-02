"""Download and verify the pinned NavGurukul Indian-English Piper model."""

import argparse
import hashlib
import tempfile
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

VOICE_REPOSITORY = "navgurukul-ai-labs/text-to-speech-en-IN-piper"
VOICE_REVISION = "a4ff93ef95684b5dafc3800b99fb78a6b4c30235"
VOICE_FILENAME = "en_IN-dataset=spicor-english-base=ljspeech-epochs=1089.onnx"
VOICE_FILES = {
    VOICE_FILENAME: (63_516_050, "e19debae94b70ecc9d22603820373c4dc9bfceb4de8675e1138d2072fca11494"),
    f"{VOICE_FILENAME}.json": (4_858, "108c16883ad72e74f8c1894dd75b045fc955d4c3b338e4a501737cf6c85ce99e"),
}


def read_hash(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_voice(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for filename, (size, checksum) in VOICE_FILES.items():
        target = directory / filename
        if target.is_file() and target.stat().st_size == size and read_hash(target) == checksum:
            continue
        url = f"https://huggingface.co/{VOICE_REPOSITORY}/resolve/{VOICE_REVISION}/{quote(filename)}?download=true"
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as temporary:
            temporary_path = Path(temporary.name)
        try:
            with urlopen(url, timeout=45) as response, temporary_path.open("wb") as output:
                remaining = size
                while chunk := response.read(min(1024 * 1024, remaining + 1)):
                    remaining -= len(chunk)
                    if remaining < 0:
                        raise ValueError(f"Unexpected size for {filename}")
                    output.write(chunk)
            if remaining or read_hash(temporary_path) != checksum:
                raise ValueError(f"SHA-256 or size mismatch for {filename}")
            temporary_path.replace(target)
        finally:
            temporary_path.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    download_voice(parser.parse_args().directory)
