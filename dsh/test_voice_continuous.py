from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
import voice


class FakeVad:
    def __init__(self, *args, **kwargs):
        self.pos = 0
        self.start = None
        self.parts = []
    def accept_waveform(self, data):
        assert len(data) == 512
        active = np.max(data) > 0.5
        if active and self.start is None:
            self.start = self.pos
        if not active and self.start is not None:
            self.parts.append(SimpleNamespace(start=self.start, samples=np.zeros(self.pos - self.start)))
            self.start = None
        self.pos += len(data)
    def is_speech_detected(self): return self.start is not None
    def empty(self): return not self.parts
    @property
    def front(self): return self.parts[0]
    def pop(self): self.parts.pop(0)
    def flush(self):
        if self.start is not None:
            self.parts.append(SimpleNamespace(start=self.start, samples=np.zeros(self.pos - self.start)))
            self.start = None


def fake_decode(model, data, rate):
    peak = float(np.max(np.abs(data))) if len(data) else 0.0
    if peak < 0.4:
        return ""
    return "第一句" if peak < 0.8 else "第二句"


def test_two_continuous_utterances():
    # Two speech bursts separated by silence, then trailing None sentinel (pause).
    blocks = []
    for i in range(60):  # 6s of 100ms blocks
        if i < 8 or 26 <= i < 36:
            val = 0.6 if i < 8 else 1.0
            blocks.append(np.full(1600, val, dtype=np.float32))
        else:
            blocks.append(np.zeros(1600, dtype=np.float32))
    blocks.append(None)
    partials, utterances = [], []
    with patch.object(voice.sherpa_onnx, "VoiceActivityDetector", FakeVad), patch.object(voice, "decode", fake_decode):
        last_id = voice.continuous(None, blocks, 16000,
                                   lambda n, t: partials.append((n, t)),
                                   lambda n, t: utterances.append((n, t)))
    texts = [t for _, t in utterances]
    assert len(utterances) == 2, utterances
    assert texts == ["第一句", "第二句"], utterances
    assert [n for n, _ in utterances] == [1, 2]
    assert last_id == 2
    assert partials and partials[0][0] == 1
    assert all(n in (1, 2) for n, _ in partials)


def test_noise_and_hallucination_filtered():
    # Unit checks on pure text filter
    for bad in ["", "，。", "！！"]:
        assert not voice.is_meaningful_text(bad), f"should reject empty: {bad!r}"
    for good in ["打开记事本", "停止", "愣着干啥呢", "嗯", "那个帮我把这个打开", "把文字改成黄色"]:
        assert voice.is_meaningful_text(good), f"should keep colloquial speech: {good!r}"

    # ASR layer must NOT drop colloquial filler-containing text; model gate handles semantics.
    class ColloquialModel:
        def decode(self, data, rate):
            return "愣着干啥呢"

    blocks2 = [np.full(1600, 0.6, dtype=np.float32) for _ in range(8)] + [np.zeros(1600, dtype=np.float32) for _ in range(10)] + [None]
    partials, utts = [], []
    with patch.object(voice.sherpa_onnx, "VoiceActivityDetector", FakeVad):
        voice.continuous(ColloquialModel(), blocks2, 16000, lambda n, t: partials.append(t), lambda n, t: utts.append(t))
        assert utts == ["愣着干啥呢"], f"colloquial speech must reach semantic gate untouched: {utts}"

    # High background floor: noise floor 0.03, burst RMS only 0.05 (< 2.2x floor*? adjust): verify SNR gate rejects weak burst
    noise_low = [np.full(1600, 0.03, dtype=np.float32) for _ in range(30)]
    # FakeVad requires >0.5 for active so construct custom VAD that opens on peak > 0.04
    class LowThreshVad(FakeVad):
        def accept_waveform(self, data):
            assert len(data) == 512
            active = np.max(data) > 0.04
            if active and self.start is None:
                self.start = self.pos
            if not active and self.start is not None:
                self.parts.append(SimpleNamespace(start=self.start, samples=np.zeros(self.pos - self.start)))
                self.start = None
            self.pos += len(data)

    # Loud background hum (0.05 RMS, peak 0.05 <0.04? no >0.04 so VAD stays open) then quiet speech-like blip -> SNR gate
    b3 = [np.zeros(1600, dtype=np.float32) for _ in range(10)] + [np.full(1600, 0.045, dtype=np.float32) for _ in range(6)] + [np.zeros(1600, dtype=np.float32) for _ in range(10)] + [None]
    utts3 = []
    with patch.object(voice.sherpa_onnx, "VoiceActivityDetector", LowThreshVad), patch.object(voice, "decode", lambda m, d, r: "打开微信"):
        voice.continuous(None, b3, 16000, lambda n, t: None, lambda n, t: utts3.append(t))
    # 0.045 amplitude sine-free constant has rms 0.045; noise floor is 0 so it passes — test true SNR:
    # Establish background noise floor of 0.03 RMS for 4s, then a 0.045 RMS burst (SNR 1.5x < 2.2x) -> must be rejected.
    bg = []
    for _ in range(40):
        blk = np.random.RandomState(0).normal(0, 0.03, 1600).astype(np.float32)
        bg.append(np.sign(blk) * np.minimum(np.abs(blk), 0.039))  # keep below FakeVad 0.04 threshold
    burst = [np.full(1600, 0.045, dtype=np.float32) for _ in range(6)]
    sil = [np.zeros(1600, dtype=np.float32) for _ in range(10)] + [None]
    utts4 = []
    with patch.object(voice.sherpa_onnx, "VoiceActivityDetector", LowThreshVad), patch.object(voice, "decode", lambda m, d, r: "打开微信"):
        voice.continuous(None, bg + burst + sil, 16000, lambda n, t: None, lambda n, t: utts4.append(t))
    assert utts4 == [], f"low-SNR background burst must be rejected: {utts4}"

    # High-pass filter removes DC and attenuates 20Hz rumble relative to 1kHz tone
    import math
    state = [0.0, 0.0]
    rumble = np.array([math.sin(2 * math.pi * 20 * i / 16000) * 0.5 for i in range(3200)], dtype=np.float32)
    out = voice.high_pass_120hz(rumble, state, 16000)
    assert float(np.sqrt(np.mean(out[1600:] ** 2))) < 0.06, "20Hz rumble should be strongly attenuated"


if __name__ == "__main__":
    test_two_continuous_utterances()
    test_noise_and_hallucination_filtered()
    print("continuous voice test ok")
