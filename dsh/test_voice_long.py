import contextlib
import io
import queue
import sys
import threading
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
    def flush(self): pass

def fake_decode(model, data, rate): return {1: "A", 2: "B", 3: "C"}.get(round(float(np.max(data))), "")

def test_live_long():
    blocks = (np.full(1600, 1 if i == 10 else 2 if 3015 <= i < 3035 else 3 if i == 3100 else 0, dtype=np.float32) for i in range(3130))
    preview = []
    with patch.object(voice.sherpa_onnx, "VoiceActivityDetector", FakeVad), patch.object(voice, "decode", fake_decode):
        result = voice.live(None, blocks, 16000, preview.append)
    assert "".join(c for c in result if c in "ABC") == "ABC", result
    assert preview

def test_queue_blocks():
    q = queue.Queue(); a = np.array([1, 2]); q.put(a); q.put(None)
    assert list(voice.queue_blocks(q))[0] is a

def test_capture_long():
    stop = threading.Event(); q = queue.Queue()
    class Stream:
        def __init__(self, **kwargs): self.n = 0
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read(self, n):
            self.n += 1
            if self.n == 3010: stop.set()
            return np.full((n, 1), 0.01, dtype=np.float32), False
    with patch.dict(sys.modules, {"sounddevice": SimpleNamespace(InputStream=Stream)}), contextlib.redirect_stdout(io.StringIO()):
        voice.capture(None, stop, q)
    assert q.qsize() == 3010
if __name__ == "__main__":
    test_capture_long(); test_queue_blocks(); test_live_long(); print("voice tests passed")