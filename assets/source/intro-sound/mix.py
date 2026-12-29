"""Soundtracks for the F0rced Entry and Slyce Alliance intro clips, cut from real samples.

    python mix.py forced-entry|slyce-alliance intro|mini out.wav

Reads the clip's timing from its times.mjs (needs Node), so sound and picture stay in step.
Samples (excerpts, 48 kHz) are in samples/: the F0rced Entry theme, a torch, a drum, dramatic
hits, a hatch, an alert, a chime and a confirmation beep. Needs numpy and FFmpeg.
"""
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SR = 48000
brand, clip, out = sys.argv[1:4]
times = (HERE.parent / brand / "times.mjs").as_uri()
T = json.loads(subprocess.run(
    ["node", "--input-type=module", "-e",
     f"import {{ TIMES }} from '{times}'; console.log(JSON.stringify(TIMES['{clip}']))"],
    capture_output=True, check=True, text=True).stdout)
N = round(T["dur"] * SR)
rng = np.random.default_rng(7)


def sample(name):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(HERE / "samples" / f"{name}.flac"),
                          "-f", "f32le", "-ac", "2", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(float)


def pitch(x, r):
    """Played r times as fast (higher and shorter)."""
    at = np.arange(0, len(x) - 1, r)
    i = at.astype(int)
    f = (at - i)[:, None]
    return x[i] * (1 - f) + x[i + 1] * f


def band(x, lo=0.0, hi=24000.0, slope=2):
    """Keeps lo…hi Hz, with gentle edges."""
    n = len(x) + SR // 4
    f = np.fft.rfftfreq(n, 1 / SR)[:, None]
    g = 1 / np.sqrt(1 + (f / hi) ** (2 * slope))
    if lo:
        g = g * (1 - 1 / np.sqrt(1 + (f / lo) ** (2 * slope)))
    return np.fft.irfft(np.fft.rfft(x, n, axis=0) * g, n, axis=0)[: len(x)]


def sweep(x, dark, bright, move):
    """Opens from `dark` to `bright` (two versions of x) as `move` goes 0…1 along it."""
    m = np.interp(np.linspace(0, 1, len(x)), np.linspace(0, 1, len(move)), move)[:, None]
    return dark * (1 - m) + bright * m


def curve(x, *points):
    """Volume through (seconds, gain) points."""
    t, g = zip(*points)
    return x * np.interp(np.arange(len(x)) / SR, t, g)[:, None]


def secs(x, a, b):
    return x[round(a * SR): round(b * SR)]


def pan(x, p):
    return x * np.array([min(1, 1 - p), min(1, 1 + p)])


def noise(length):
    return rng.standard_normal((round(length * SR), 2)) * 0.25


dry = np.zeros((N, 2))
wet = np.zeros((N, 2))  # goes to the hall


def put(x, t, db=0.0, room=0.0):
    """Mixes x in at t seconds; `room` is how much of it the hall hears."""
    a = round(t * SR)
    if a < 0:
        x, a = x[-a:], 0
    x = x[: N - a] * 10 ** (db / 20)
    dry[a: a + len(x)] += x
    wet[a: a + len(x)] += x * room


def fade(x, a=0.004, b=0.02):
    n, m = min(len(x), round(a * SR)), min(len(x), round(b * SR))
    x = x.copy()
    x[:n] *= np.linspace(0, 1, n)[:, None]
    x[-m:] *= np.linspace(1, 0, m)[:, None]
    return x


def sub(f, length, drop=3.0):
    """A deep thump: a sine falling to f Hz. Small speakers get its overtones."""
    t = np.arange(round(length * SR)) / SR
    ph = 2 * np.pi * (f * t + drop * f / 28 * (1 - np.exp(-28 * t)))
    y = np.tanh(1.7 * np.sin(ph)) * np.exp(-4.2 * t / length) * np.minimum(1, t / 0.002)
    return fade(np.stack([y, y], 1))


def whoosh(length, peak, lo, hi, p0=0.0, p1=0.0):
    """Rushing air (the torch sample, sped up) that swells to `peak` and passes across."""
    n = round(length * SR)
    src = pitch(torch, 2.0)
    src = np.resize(src, (n, 2))
    x = sweep(src, band(src, lo, hi * 0.35), band(src, lo * 2, hi), np.linspace(0, 1, 50) ** 2)
    u = np.linspace(0, 1, n)
    k = peak / length
    env = np.where(u < k, (u / k) ** 2.6, np.maximum(0, 1 - (u - k) / (1 - k)) ** 2.2)
    p = np.interp(u, [0, 1], [p0, p1])
    return fade(x * env[:, None] * np.stack([np.minimum(1, 1 - p), np.minimum(1, 1 + p)], 1))


def steel(base, length=2.2, seed=0):
    """Blade on blade: beating pairs of the overtones of a metal bar, brightest at the strike."""
    r = np.random.default_rng(seed)
    t = np.arange(round(length * SR)) / SR
    y = np.zeros((len(t), 2))
    for i, ratio in enumerate((1, 1.51, 2.76, 3.42, 4.1, 5.4, 6.85, 8.93, 10.6)):
        for ch in (0, 1):
            for _ in (0, 1):
                f = base * ratio * (1 + 0.0035 * r.standard_normal())
                y[:, ch] += (np.sin(2 * np.pi * f * t + r.uniform(0, 6.28)) / (1 + 0.3 * i)
                             * np.exp(-(2.2 + 1.1 * i) * t))
    scrape = band(r.standard_normal((len(t), 2)), 3000, 11000) * np.exp(-38 * t)[:, None]
    return fade(y * 0.09 + scrape * 0.5, 0.0008)


torch = sample("torch")
drum = fade(sample("drum")[: round(2.35 * SR)], 0.004, 0.3)  # hits at 0.05
hatch = sample("hatch")  # clunk at 0.19
dramatic = sample("dramatic")  # swells to its hits at 0.72, 5.0 and 9.3
chime = sample("chime")  # an A minor chord (A5 C6 E6)
accept = sample("accept")


def hit(t, db=0.0, low=46, metal=True):
    """A big impact at t: drum, a deeper copy of it, a thump, and the hatch slammed."""
    put(drum, t - 0.05, db + 1, 0.5)
    put(pitch(drum, 0.55), t - 0.05 / 0.55, db + 1, 0.5)
    put(sub(low, 1.3), t, db - 5)
    if metal:
        put(pitch(hatch, 0.62), t - 0.19 / 0.62, db - 3, 0.6)
        put(hatch, t - 0.19, db - 6, 0.5)


if brand == "forced-entry":
    # --- Music: the theme's first big hit lands on the breach, its closing run on the name.
    body, end = sample("theme-hit"), sample("theme-end")  # hits at 3.0; run 2.05…, last hit 3.0
    B, last = T["burst"], T["text1"]
    cross = last - 1.0
    lead = secs(body, 3.0 - B, 3.0)
    lead = sweep(lead, band(lead, 40, 260), band(lead, 40, 900), np.linspace(0, 1, 20) ** 2)
    put(curve(lead, (0, 0), (0.25, 1), (B - 0.12, 1.15), (B - 0.03, 0)), 0, -3, 0.3)
    put(curve(secs(body, 3.0, 3.0 + cross - B + 0.12), (0, 1), (cross - B, 1), (cross - B + 0.12, 0)), B, -4.5)
    put(curve(secs(end, 2.0, 7.5), (0, 0), (0.05, 1)), cross, -4.5, 0.12)

    # --- The torch on the door, close up, and an alarm on the other side of it.
    a, b = T["cut0"], T["cut1"]
    cut = secs(torch, 2.0, 2.0 + b - a + 0.08)
    ignite = np.exp(-np.arange(len(cut)) / SR / 0.12)[:, None]
    hiss = band(cut, 1500) * 1.7 + band(cut, 60, 700) * 0.9
    put(fade(hiss * (1 + 1.2 * ignite), 0.012, 0.07), a, 1.5, 0.12)
    t = a
    while t < b:  # spatter
        n = rng.uniform(0.004, 0.02)
        put(pan(fade(band(noise(n), 2500), 0.0005, n * 0.8), rng.uniform(-0.6, 0.6)), t, rng.uniform(-16, -5), 0.3)
        t += rng.exponential(0.035)
    alert = band(sample("alert"), 180, 1100)
    t = 0.0 if clip == "mini" else 0.08
    while t < B - 0.1:
        put(fade(secs(alert, 0, min(1.36, B - t)), 0.01, 0.05), t, -12, 0.7)
        t += 1.36

    # --- The breach: everything at once, then debris.
    hit(B, 0, 40)
    put(secs(dramatic, 0.68, 3.6), B, -1, 0.3)
    blast = noise(2.2)
    e = np.exp(-np.arange(len(blast)) / SR * 3.4)[:, None]
    put(fade(sweep(blast, band(blast, 30, 3800), band(blast, 30, 260), np.linspace(0, 1, 20) ** 0.5) * e, 0.001), B, -3, 0.4)
    for _ in range(9):
        r = rng.uniform(1.1, 2.3)
        put(pan(pitch(hatch, r), rng.uniform(-0.8, 0.8)), B + rng.uniform(0.2, 1.1 if clip == "intro" else 0.6), rng.uniform(-24, -15), 0.8)

    # --- The swords, from both sides.
    C = T["clash"]
    put(whoosh(0.5, 0.44, 300, 7000, -0.9, -0.1), C - 0.44, 6, 0.3)
    put(whoosh(0.5, 0.44, 420, 8000, 0.9, 0.1), C - 0.44, 6, 0.3)
    put(pan(steel(1240, seed=1), -0.25), C, 0, 0.7)
    put(pan(steel(1570, seed=2), 0.25), C + 0.007, -2, 0.7)
    put(drum, C - 0.05, -2, 0.4)

    # --- The flame catches with a whump, then burns on under the name.
    F = T["fire0"]
    put(whoosh(1.1, 0.28, 60, 1500), F, 7, 0.3)
    put(sub(38, 0.9), F + 0.08, -10)
    left = T["dur"] - F
    fire = np.resize(secs(torch, 1.5, 9.5), (round(left * SR), 2))
    fire = band(pitch(np.concatenate([fire, fire]), 0.7), 70, 2600)[: round(left * SR)]
    put(curve(fire, (0, 0), (0.3, 1.5), (1.4, 0.8), (left, 0.45)), F, -5)

    # --- The name: a dry key click a letter; the theme's closing run plays through it.
    title = T["title"]
    for i, ch in enumerate(title):
        if ch != " ":
            at = T["text0"] + (T["text1"] - T["text0"]) * i / len(title)
            put(pan(fade(pitch(secs(hatch, 0.17, 0.3), 2.6), 0.001, 0.03), -0.4 + 0.8 * i / len(title)), at, -11, 0.15)
    put(drum, last - 0.05, 0, 0.5)
    put(sub(44, 1.5), last, -5)
    if T["sub"]:
        put(accept, T["sub0"], -21, 0.5)

else:
    # Kept sparse on purpose: one sound for each thing you see, and quiet in between.
    W, D, C, L, last = T["warp"], T["drop"], T["slice"], T["lock"], T["text1"]

    # --- Warp: a single rush that rises and stops dead just before the ship appears.
    n = D - W - 0.06
    rush = np.resize(torch, (round(n * SR), 2))
    x = sweep(rush, band(rush, 60, 500), band(rush, 300, 6000), np.linspace(0, 1, 40) ** 2)
    put(curve(x, (0, 0), (n * 0.5, 0.25), (n - 0.03, 1.3), (n, 0)), W, 5, 0.1)

    # --- Out of warp: one deep drum hit, left to ring.
    put(pitch(drum, 0.55), D - 0.05 / 0.55, 2, 0.35)
    put(sub(38, 1.0), D, -7)

    # --- The slice: one swipe from left to right.
    put(whoosh(0.42, 0.13, 1200, 12000, -0.9, 0.9), C - 0.06, 15, 0.2)

    # --- The halves lock: one metal clunk.
    put(fade(pitch(secs(hatch, 0.165, 0.6), 0.7)), L - 0.025 / 0.7, -1, 0.3)
    put(sub(46, 0.5), L, -10)

    # --- The name: four soft notes up the chime's own chord, then the chord itself.
    for i, s in enumerate((0, 3, 7, 12)):
        note = pitch(secs(chime, 0.01, 1.0), 0.5 * 2 ** (s / 12))
        note = band(curve(note, (0, 1), (0.22, 0.3), (0.42, 0)), 300)
        put(note, T["text0"] + (last - T["text0"]) * i / 4, -14, 0.25)
    put(curve(pitch(chime, 0.5), (0, 1), (1.6, 0.5), (2.6, 0)), last, -5, 0.5)
    put(drum, last - 0.05, -2, 0.35)

# --- The hall: 2.2 s of decaying noise, its highs dying first.
n = round(2.2 * SR)
t = np.arange(n) / SR
ir = band(noise(2.2), 150, 6500) * np.exp(-3.6 * t)[:, None] + band(noise(2.2), 150, 1800) * np.exp(-2.4 * t)[:, None]
ir[: round(0.018 * SR)] = 0
ir /= np.sqrt((ir**2).sum(0))
size = N + n
hall = np.fft.irfft(np.fft.rfft(wet, size, axis=0) * np.fft.rfft(ir, size, axis=0), size, axis=0)[:N]
mix = dry + hall * 0.42
mix = band(mix, 26)

# Fades, then the level: an even loudness, peaks held below -2 dB.
tail = T["fade"] or 0.6
g = np.minimum(1, np.minimum(np.arange(N) / 240, (N - np.arange(N)) / (tail * SR)))
mix *= g[:, None]


def write(x):
    with wave.open(out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def loudness():
    log = subprocess.run(["ffmpeg", "-hide_banner", "-i", out, "-af", "ebur128", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    return float(log.rsplit("I:", 1)[1].split()[0])


def limit(x, top=0.78):
    """Turns down only around peaks (5 ms ahead, slow release), so hits stay clean."""
    p = np.abs(x).max(1)
    k = round(0.005 * SR)
    blocks = np.maximum.reduceat(p, np.arange(0, len(p), k))
    need = np.minimum(1, top / np.maximum(blocks, 1e-9))
    need = np.minimum(need, np.minimum(np.r_[need[1:], 1], np.r_[1, need[:-1]]))
    for i in range(1, len(need)):
        need[i] = min(need[i], need[i - 1] + (1 - need[i - 1]) * 0.06)
    return x * np.interp(np.arange(len(x)), (np.arange(len(need)) + 0.5) * k, need)[:, None]


# The sparse mix sits a little lower: its hits would be squashed at the same loudness.
target = -16.5 if brand == "forced-entry" else -18
gain = 0.25 / np.sqrt((mix**2).mean())
for _ in range(5):
    y = limit(mix * gain)
    write(y)
    now = loudness()
    gain *= 10 ** ((target - now) / 20)
print(f"{brand} {clip}: {now} LUFS, peak {20 * np.log10(np.abs(y).max()):.1f} dB, "
      f"limiter at most {20 * np.log10((np.abs(mix * gain).max() + 1e-9) / 0.78):.1f} dB")
