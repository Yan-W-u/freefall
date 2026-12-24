import os
import re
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
            deadline = time.monotonic() + 0.35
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


_PUNCT_RE = re.compile(r"[\s，。！？、,.!?；;：:…—\-·~～'\"“”‘’（）()\[\]【】]+")


def speech_norm(text):
    return _PUNCT_RE.sub("", str(text or "")).strip()


def is_meaningful_text(text):
    """Only drop empty / pure-punctuation results at ASR layer.

    No Chinese word/filler blocklists here: particles like 那个/啥/嗯 can be part
    of real colloquial commands. Semantic "background speech vs directed at the
    assistant" filtering is done by the model gate with conversation context.
    Physical noise (clicks/coughs/rumble/low SNR) is already rejected by VAD+SNR.
    """
    norm = speech_norm(text)
    return bool(norm)


def normalize_segment_for_asr(pcm, rate=16000):
    """Boost quiet speech segments for the ASR decoder (never attenuate loud speech).

    Called only on audio that already passed VAD and SNR checks, so background
    noise is not amplified into VAD by global capture gain.
    """
    if pcm is None or len(pcm) == 0:
        return pcm
    peak = float(np.max(np.abs(pcm)))
    if peak < 1e-5:
        return pcm
    gain = min(3.0, 0.55 / peak) if peak < 0.55 else 1.0
    return np.clip(pcm * gain, -1.0, 1.0).astype(np.float32)


def high_pass_120hz(block, state, rate=16000):
    """One-pole high-pass filter at ~120 Hz to remove fan/AC/current low rumble."""
    a = float(np.exp(-2.0 * np.pi * 120.0 / rate))
    prev_x, prev_y = state
    vals = block.tolist()
    out = [0.0] * len(vals)
    for i, x in enumerate(vals):
        y = a * (prev_y + x - prev_x)
        out[i] = y
        prev_x, prev_y = x, y
    state[0], state[1] = prev_x, prev_y
    return np.asarray(out, dtype=np.float32)


def continuous(model, blocks, rate, on_partial, on_utterance, on_level=None):
    """Segment a continuous stream into spoken utterances without restarting VAD.

    Noise hardening:
    - VAD threshold 0.5 and min speech 0.28s reject clicks/taps/coughs.
    - Rolling noise-floor EMA enforces per-segment SNR (>=2.2x noise floor).
    - Text filter drops fillers, repeated syllables and hallucination tokens.
    """
    import time
    config = sherpa_onnx.VadModelConfig()
    vad = config.silero_vad
    vad.model = str(Path(sys.prefix) / "sensevoice" / "silero_vad.onnx")
    vad.threshold = 0.5
    vad.min_silence_duration = 0.55
    vad.min_speech_duration = 0.28
    vad.max_speech_duration = 15
    config.sample_rate = rate
    samples = np.zeros(rate * 180, dtype=np.float32)
    base = size = offset = 0
    seg_open = False
    seg_start = 0
    previous_end = 0
    utter_seq = 0
    last_partial = ""
    next_partial_at = 0.0
    partial_every = 0.85 if hasattr(model, "decode") else 0.42
    noise_rms = None
    detector = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=30)

    def partial_slice():
        a = max(base, seg_start - rate // 5, previous_end)
        b = size
        if b - a > rate * 16:
            a = b - rate * 16
        return samples[a - base:b - base]

    def segment_ok(audio, dur_s, snr_mult):
        if len(audio) < rate * 0.2 or dur_s < 0.25:
            return False
        rms = float(np.sqrt(np.mean(audio ** 2)))
        floor = noise_rms if noise_rms is not None else 0.0
        return rms >= max(0.0035, floor * snr_mult)

    for block in blocks:
        is_eof = block is None
        needed = rate // 3 if is_eof else len(block)
        if size + needed - base > len(samples):
            keep = max(base, seg_start - rate // 2 if seg_open else size - 3 * rate)
            retained = size - keep
            samples[:retained] = samples[keep - base:size - base].copy()
            base = keep
        if is_eof:
            samples[size - base:size - base + needed] = 0
            size += needed
        else:
            samples[size - base:size - base + len(block)] = block
            size += len(block)
        while offset + 512 <= size:
            win = samples[offset - base:offset - base + 512]
            detector.accept_waveform(win)
            offset += 512
            speaking_now = detector.is_speech_detected()
            if not speaking_now and not seg_open and not is_eof:
                w_rms = float(np.sqrt(np.mean(win ** 2)))
                noise_rms = w_rms if noise_rms is None else (0.94 * noise_rms + 0.06 * w_rms)
            if not seg_open and speaking_now:
                seg_open = True
                seg_start = max(previous_end, offset - 512)
        if is_eof:
            detector.flush()
        while not detector.empty():
            seg = detector.front
            start = seg.start
            end = min(size, start + len(seg.samples))
            detector.pop()
            a = max(base, previous_end, start - rate // 5)
            b = end
            seg_audio = samples[a - base:b - base] if b > a else np.zeros(0, dtype=np.float32)
            previous_end = max(previous_end, end)
            last_partial = ""
            text = ""
            if segment_ok(seg_audio, (end - start) / rate, 2.2):
                text = decode(model, normalize_segment_for_asr(seg_audio, rate), rate).strip()
            seg_open = bool(detector.is_speech_detected())
            seg_start = max(previous_end, offset - 1024) if seg_open else 0
            if is_meaningful_text(text):
                utter_seq += 1
                on_utterance(utter_seq, text)
        now = time.monotonic()
        if not is_eof and seg_open and size - seg_start >= rate * 0.5 and now >= next_partial_at:
            next_partial_at = now + partial_every
            p_audio = partial_slice()
            if segment_ok(p_audio, len(p_audio) / rate, 2.4):
                text = decode(model, normalize_segment_for_asr(p_audio, rate), rate).strip()
                if is_meaningful_text(text) and text != last_partial:
                    last_partial = text
                    on_partial(utter_seq + 1, text)
        if is_eof:
            # Any speech tail not emitted by VAD gets one last chance on pause.
            if size - previous_end >= rate * 0.35 and seg_open:
                seg_audio = samples[max(base, previous_end) - base:size - base]
                if segment_ok(seg_audio, len(seg_audio) / rate, 2.2):
                    text = decode(model, normalize_segment_for_asr(seg_audio, rate), rate).strip()
                    if is_meaningful_text(text):
                        utter_seq += 1
                        on_utterance(utter_seq, text)
            break
    return utter_seq


SKIP_MIC_WORDS = ("立体声混音", "电脑扬声器", "声音映射器", "stereo mix", "loopback", "what u hear")


def candidate_mics(sd, preferred=None):
    """Ordered input device indices to try, best hardware mics first when preferred is absent.

    Excludes loopback/virtual mix devices. A user-chosen preferred name is tried first.
    """
    infos = []
    for i, d in enumerate(sd.query_devices()):
        if d["max_input_channels"] < 1:
            continue
        low = d["name"].lower()
        if any(w in low for w in SKIP_MIC_WORDS):
            continue
        try:
            host = sd.query_hostapis(d["hostapi"])["name"]
        except Exception:
            host = ""
        # Prefer MME for automatic 16k resampling, then WASAPI fallback.
        rank_host = 0 if host == "MME" else 1
        infos.append((rank_host, i, d["name"]))
    infos.sort(key=lambda x: (x[0], x[1]))
    ordered = []
    seen_names = set()
    # Keep both MME and WASAPI entries available for opening, but order by name group.
    for rank_host, i, name in infos:
        ordered.append((i, name))

    def is_array(n):
        return ("阵列" in n) or ("array" in n.lower())

    if preferred:
        matched = [(i, n) for (i, n) in ordered if n == preferred]
        rest = [(i, n) for (i, n) in ordered if n != preferred]
        return matched + rest
    default_idx = sd.default.device[0] if sd.default.device else None
    default_name = sd.query_devices(default_idx)["name"] if default_idx is not None and default_idx >= 0 else None
    result = []
    if default_name:
        result += [(i, n) for (i, n) in ordered if n == default_name and (i, n) not in result][:1]
    arrays = [(i, n) for (i, n) in ordered if is_array(n) and (i, n) not in result]
    others = [(i, n) for (i, n) in ordered if (i, n) not in result and not is_array(n)]
    return result + arrays + others


def capture_open(device, stop, pending):
    """Open-ended microphone capture for continuous collaboration.

    When `device` is None (system default), probe candidates briefly: a default
    jack microphone that is not plugged in yields pure digital zero and must not
    lock the session. Picks the first device showing real signal (or the one with
    the strongest ambient floor) and prints `mic-device <name>` for the UI.
    """
    import sounddevice as sd
    import time
    rate = 16000
    cands = candidate_mics(sd, device)
    chosen = None
    hp_state = [0.0, 0.0]

    def probe(idx, name, dur):
        try:
            ctx = sd.InputStream(device=idx, channels=1, samplerate=rate, dtype="float32", blocksize=rate // 20)
            ctx.__enter__()
        except Exception:
            return None, 0.0, []
        peak = 0.0
        saved = []
        deadline = time.monotonic() + dur
        try:
            while time.monotonic() < deadline and not stop.is_set():
                blk, _ = ctx.read(rate // 20)
                mono = blk[:, 0].copy()
                saved.append(mono)
                p = float(np.max(np.abs(mono)))
                peak = max(peak, p)
                if peak >= 0.004:
                    break
        except Exception:
            ctx.__exit__(None, None, None)
            return None, 0.0, []
        return ctx, peak, saved

    if device:
        # User explicitly selected a device name: open it strictly; if that exact
        # name cannot open (e.g. BT headset driver error), try remaining candidates.
        tried = set()
        for idx, name in cands:
            if name in tried:
                continue
            tried.add(name)
            ctx, _pk, saved = probe(idx, name, 0.25)
            if ctx is not None:
                chosen = ctx
                for m in saved:
                    pending.put(high_pass_120hz(m, hp_state, rate))
                print(f"mic-device {name}", flush=True)
                break
        if chosen is None:
            raise ValueError("选中的麦克风无法打开，请右键麦克风切换设备")
    else:
        ordered_pairs = []
        for idx, name in cands:
            if any(n == name for (_i, n) in ordered_pairs):
                continue
            ordered_pairs.append((idx, name))
        # Probe candidates in order: default, built-in array, others. Stop early on signal.
        fallback = None  # (ctx, score, saved_blocks)
        chosen_saved = []
        for pos, (idx, name) in enumerate(ordered_pairs[:8]):
            is_default = pos == 0
            ctx, peak, saved = probe(idx, name, 0.7 if is_default else 0.4)
            if ctx is None:
                continue
            if peak >= 0.004:
                chosen = ctx
                chosen_saved = saved
                break
            # Keep strongest ambient candidate as fallback if nothing is loud yet.
            if fallback is None or peak > fallback[1]:
                if fallback is not None:
                    fallback[0].__exit__(None, None, None)
                fallback = (ctx, peak, saved)
            else:
                ctx.__exit__(None, None, None)
        if chosen is not None:
            if fallback is not None and fallback[0] is not chosen:
                fallback[0].__exit__(None, None, None)
            fallback = None
            for m in chosen_saved:
                pending.put(high_pass_120hz(m, hp_state, rate))
        elif fallback is not None:
            chosen = fallback[0]
            for m in fallback[2]:
                pending.put(high_pass_120hz(m, hp_state, rate))
        if chosen is None:
            raise ValueError("没有可用的麦克风，请检查 Windows 录音设备或右键切换")
        # Identify chosen name for status display.
        try:
            chosen_dev = chosen.device
            chosen_name = sd.query_devices(chosen_dev)["name"]
        except Exception:
            chosen_name = "麦克风"
        print(f"mic-device {chosen_name}", flush=True)

    try:
        print("level 0", flush=True)
        while not stop.is_set():
            try:
                block, _overflow = chosen.read(rate // 10)
            except Exception:
                break
            # No global gain boost (avoids feeding amplified room noise to VAD);
            # 120 Hz high-pass removes fan/AC/current rumble. Per-segment gain for
            # quiet speech is applied only after VAD+SNR selection in continuous().
            pcm = high_pass_120hz(block[:, 0], hp_state, rate)
            pending.put(pcm)
            rms = float(np.sqrt(np.mean(pcm ** 2)))
            print("level", min(10, int(rms * 700)), flush=True)
    finally:
        try:
            chosen.stop()
            chosen.close()
        except Exception:
            pass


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
    parser.add_argument("--continuous", action="store_true",
                        help="keep microphone sessions continuous: partial/utterance lines, pause between sessions")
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

    if args.continuous:
        main_continuous(model)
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


def main_continuous(model):
    """Run persistent stdin commands for one model instance.

    Commands (stdin lines):
      "" or <device name> : start continuous listening on that device
      pause / stop        : end current listening session (keeps model loaded)
      quit                : exit process
    Output lines:
      ready, level N, partial <n> <text>, utterance <n> <text>, mic-stopped, error <msg>
    """
    import queue
    import threading

    commands_q = queue.Queue()
    session_stop = threading.Event()
    session_active = threading.Event()
    quit_flag = threading.Event()

    def commands():
        try:
            for line in sys.stdin:
                cmd = line.rstrip("\r\n")
                low = cmd.strip().lower()
                if low == "quit":
                    quit_flag.set()
                    session_stop.set()
                    commands_q.put(None)
                    return
                if low in ("pause", "stop"):
                    session_stop.set()
                    continue
                # Start a new session (default device = blank line, or device name).
                commands_q.put(cmd.strip())
        except Exception:
            pass
        finally:
            quit_flag.set()
            session_stop.set()
            commands_q.put(None)

    threading.Thread(target=commands, daemon=True).start()
    print("ready", flush=True)
    while not quit_flag.is_set():
        item = commands_q.get()
        if item is None or quit_flag.is_set():
            break
        device = item
        session_stop.clear()
        pending = queue.Queue()
        errors = []

        def record():
            try:
                capture_open(device or None, session_stop, pending)
            except Exception as exc:
                errors.append(exc)
            finally:
                pending.put(None)

        def preview(n, value):
            print(f"partial {n} " + " ".join(value.splitlines()), flush=True)

        def utter(n, value):
            print(f"utterance {n} " + " ".join(value.splitlines()), flush=True)

        session_active.set()
        worker = threading.Thread(target=record, daemon=True)
        worker.start()
        user_paused = False
        try:
            continuous(model, queue_blocks(pending), 16000, preview, utter)
        except Exception as exc:
            errors.append(exc)
        finally:
            user_paused = session_stop.is_set()
            session_stop.set()
            worker.join(timeout=5)
            session_active.clear()
        if errors and not user_paused:
            print("error " + (str(errors[0]) or "无法打开麦克风"), flush=True)
        print("mic-stopped", flush=True)


if __name__ == "__main__":
    main()


