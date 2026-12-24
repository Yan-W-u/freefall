import os
import sys
import threading
from pathlib import Path

import numpy as np
import sherpa_onnx


def load_model(engine="sensevoice", spec="qwen3-asr:0.6b"):
    if engine == "qwen3":
        from qwen_asr import QwenTranscription
        return QwenTranscription(spec)
    folder = Path(sys.prefix) / "sensevoice"
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(folder / "model.int8.onnx"),
        tokens=str(folder / "tokens.txt"),
        language="zh", use_itn=True, num_threads=4,
    )


def decode(model, samples, rate):
    if hasattr(model, "decode"):
        return model.decode(samples, rate).strip()
    stream = model.create_stream()
    stream.accept_waveform(rate, samples)
    model.decode_stream(stream)
    return stream.result.text.strip()


def transcribe(model, samples, rate):
    return live(model, [samples], rate, None)


def live(model, blocks, rate, preview):
    import time
    config = sherpa_onnx.VadModelConfig()
    vad = config.silero_vad
    vad.model = str(Path(sys.prefix) / "sensevoice" / "silero_vad.onnx")
    vad.threshold = 0.4
    vad.min_silence_duration = 0.45
    vad.min_speech_duration = 0.18
    vad.max_speech_duration = 18
    config.sample_rate = rate
    samples = np.zeros(rate * 302, dtype=np.float32)
    base = 0
    size = rate // 3
    detector = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=30)
    result = ""
    previous_end = offset = onset = 0
    deadline = 0

    def chunks():
        for block in blocks:
            for pos in range(0, len(block), rate):
                yield block[pos:pos + rate]
        yield None

    def join(text, start):
        mark = ""
        if result and result[-1] not in "，。！？；、,.!?":
            mark = "。" if start - previous_end > rate * 1.8 else "，"
        return result + mark + text

    for block in chunks():
        needed = rate // 3 if block is None else len(block)
        if size + needed - base > len(samples):
            keep = max(base, onset - rate // 2 if onset else offset - 2 * rate)
            retained = size - keep
            samples[:retained] = samples[keep - base:size - base].copy()
            base = keep
            if size + needed - base > len(samples):
                raise ValueError("语音缓冲区已满，请停止后重试")
        if block is None:
            samples[size - base:size - base + needed] = 0
            size += rate // 3
        else:
            samples[size - base:size - base + len(block)] = block
            size += len(block)
        while offset + 512 <= size:
            detector.accept_waveform(samples[offset - base:offset - base + 512])
            offset += 512
            if not onset and detector.is_speech_detected():
                onset = offset
        if block is None:
            detector.flush()
        while not detector.empty():
            segment = detector.front
            start = segment.start
            end = start + len(segment.samples)
            detector.pop()
            onset = offset if detector.is_speech_detected() else 0
            text = decode(model, samples[max(base, previous_end, start - rate // 2) - base:end - base], rate)
            if not text:
                continue
            result = join(text, start)
            previous_end = end
            if preview:
                preview(result)
        if (preview and block is not None and onset and size-onset >= rate*0.4
                and time.monotonic() >= deadline):
            text = decode(model, samples[max(base, previous_end, onset - rate // 2) - base:size - base], rate)
            if text:
                preview(join(text, onset))
            deadline = time.monotonic() + 0.55
    return result


def queue_blocks(pending):
    """Yield microphone blocks until the capture thread puts its None sentinel.

    ``iter(pending.get, None)`` is not safe here: it compares each returned
    numpy array with None, which raises the ambiguous-truth ValueError.
    """
    while True:
        item = pending.get()
        if item is None:
            return
        yield item


def capture(device, stop, pending):
    import sounddevice as sd
    if device:
        device = next(i for i, d in enumerate(sd.query_devices())
                      if d["max_input_channels"] and d["name"] == device)
    else:
        device = None
    rate = 16000
    count = 0
    peak = 0
    with sd.InputStream(device=device, channels=1, samplerate=rate, dtype="float32") as mic:
        print("level 0", flush=True)
        while True:
            if stop.is_set():
                break
            block, overflow = mic.read(rate // 10)
            pending.put(block[:, 0].copy())
            count += 1
            rms = float(np.sqrt(np.mean(block ** 2)))
            peak = max(peak, rms)
            print("level", min(10, int(rms * 180)), flush=True)
    if count < 3 or peak < 0.001:
        raise ValueError("没有检测到声音，请右键麦克风切换录音设备")



def main():
    import argparse
    import queue

    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=("sensevoice", "qwen3"),
                        default=os.environ.get("FREEFALL_ASR_ENGINE", "sensevoice"))
    parser.add_argument("--model", default=os.environ.get("FREEFALL_ASR_MODEL", "qwen3-asr:0.6b"))
    parser.add_argument("--install", metavar="SPEC",
                        help="download and verify a Qwen3-ASR model, then exit")
    args = parser.parse_args()
    if args.install:
        from qwen_asr import install_cli
        install_cli(args.install)
        return
    try:
        model = load_model(args.engine, args.model)
    except Exception as exc:
        print("error " + (str(exc) or "语音模型加载失败"), flush=True)
        return

    requests = queue.Queue()
    stop = threading.Event()

    def commands():
        for line in sys.stdin:
            if line.strip() == "stop":
                stop.set()
            else:
                stop.clear()
                requests.put(line.strip())
        stop.set()
        requests.put(None)

    threading.Thread(target=commands, daemon=True).start()
    while True:
        device = requests.get()
        if device is None:
            return
        try:
            pending = queue.Queue()
            errors = []

            def record():
                try:
                    capture(device, stop, pending)
                except Exception as exc:
                    errors.append(exc)
                finally:
                    print("decoding", flush=True)
                    pending.put(None)

            def preview(value):
                print("partial " + " ".join(value.splitlines()), flush=True)

            worker = threading.Thread(target=record, daemon=True)
            worker.start()
            try:
                text = live(model, queue_blocks(pending), 16000, preview)
            finally:
                stop.set()
                worker.join()
            if errors:
                raise errors[0]
            print("text " + " ".join(text.splitlines()), flush=True)
        except Exception as exc:
            print("error " + (str(exc) or "无法打开录音设备，请右键切换麦克风"), flush=True)


if __name__ == "__main__":
    main()


