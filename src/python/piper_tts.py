import argparse
import sys
import wave
from pathlib import Path

import numpy as np
from piper.voice import PiperVoice


def sanitize_text(text: str) -> str:
    cleaned = text.encode("utf-8", "ignore").decode("utf-8", "ignore")
    cleaned = "".join(
        char if (char.isprintable() or char in "\n\t ") else " "
        for char in cleaned
    )
    return " ".join(cleaned.split())


def main() -> int:
    parser = argparse.ArgumentParser(description="Synthesize speech with Piper's Python API.")
    parser.add_argument("--model", required=True, help="Path to the Piper .onnx voice model")
    parser.add_argument("--output", required=True, help="Path to write the output wav file")
    parser.add_argument("--config", default="", help="Optional path to the Piper .json config file")
    args = parser.parse_args()

    text = sanitize_text(sys.stdin.read().strip())
    if not text:
        raise SystemExit("No input text received on stdin.")

    model_path = Path(args.model)
    config_path = Path(args.config) if args.config else None
    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    voice = PiperVoice.load(model_path, config_path=config_path)

    chunks = list(voice.synthesize(text))
    if not chunks:
        raise RuntimeError("Piper returned no audio chunks.")

    with wave.open(str(output_path), "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(chunks[0].sample_rate)

        for chunk in chunks:
            audio = np.asarray(chunk.audio_int16_array, dtype=np.int16)
            wav_file.writeframes(audio.tobytes())

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
