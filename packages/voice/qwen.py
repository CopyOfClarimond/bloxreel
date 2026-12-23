"""Speaks a whole script as one take and says where each line is in it. Qwen3-TTS VoiceDesign (Apache 2.0), on our own graphics card.
stdin: {"lines": [...], "instruct": "...", "seed": 10, "out": "take.wav", "tight": false}   last line of stdout: {"lines": [{"from": s, "to": s, "words": [[s, s], ...]}, ...]}
tight: pauses are cut short, the way a fast video is edited, and every word gets its time.
`qwen.py setup <dir>` fetches the model once."""
import difflib, json, os, re, struct, sys

HOME = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HOME, "model")


def setup():
    """The model in 400 MB pieces: Windows cannot load the 4 GB file while Studio is open."""
    from huggingface_hub import snapshot_download
    whole = os.path.join(MODEL, "model.safetensors")
    snapshot_download("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", local_dir=MODEL)
    with open(whole, "rb") as fh:
        n = struct.unpack("<Q", fh.read(8))[0]
        head = json.loads(fh.read(n))
        head.pop("__metadata__", None)
        groups, size = [[]], 0
        for k, v in sorted(head.items(), key=lambda x: x[1]["data_offsets"][0]):
            b = v["data_offsets"][1] - v["data_offsets"][0]
            if size + b > 400e6 and groups[-1]:
                groups.append([])
                size = 0
            groups[-1].append((k, v))
            size += b
        where, total = {}, 0
        for i, g in enumerate(groups):
            name, h, off = f"model-{i + 1:05d}-of-{len(groups):05d}.safetensors", {"__metadata__": {"format": "pt"}}, 0
            for k, v in g:
                b = v["data_offsets"][1] - v["data_offsets"][0]
                h[k] = {**v, "data_offsets": [off, off + b]}
                off += b
                where[k] = name
            j = json.dumps(h).encode()
            j += b" " * (-len(j) % 8)
            with open(os.path.join(MODEL, name), "wb") as o:
                o.write(struct.pack("<Q", len(j)) + j)
                for k, v in g:
                    fh.seek(8 + n + v["data_offsets"][0])
                    o.write(fh.read(v["data_offsets"][1] - v["data_offsets"][0]))
            total += off
    os.replace(whole, os.path.join(HOME, "whole-model.bak"))
    with open(os.path.join(MODEL, "model.safetensors.index.json"), "w") as o:
        json.dump({"metadata": {"total_size": total}, "weight_map": where}, o)


def bare(w):
    return re.sub(r"[^a-z0-9]", "", w.lower())


def split(lines, heard, quiet):
    """heard: [(word, from, to)]. quiet(a, b): the most silent second between a and b. None when the take does not say the script."""
    said = [(bare(w), i) for i, l in enumerate(lines) for w in l.split() if bare(w)]
    heard = [(bare(w), a, b) for w, a, b in heard if bare(w)]
    first, last, hits = {}, {}, 0
    for m in difflib.SequenceMatcher(None, [w for w, _ in said], [w for w, _, _ in heard], autojunk=False).get_matching_blocks():
        for k in range(m.size):
            line, (_, a, b) = said[m.a + k][1], heard[m.b + k]
            first.setdefault(line, a)
            last[line] = b
            hits += 1
    if hits < 0.7 * len(said) or len(first) < len(lines):
        return None
    cuts = [quiet(last[i], max(first[i + 1], last[i] + 0.05)) for i in range(len(lines) - 1)]
    return list(zip([0.0] + cuts, cuts + [last[len(lines) - 1] + 0.4]))


def clock(lines, heard):
    """The seconds of every word of the script, line by line. A word that was heard as another one ("ten thousand", "10,000") gets its share of the gap."""
    said = [(w, i) for i, l in enumerate(lines) for w in l.split()]
    heard = [(bare(w), a, b) for w, a, b in heard if bare(w)]
    at = [None] * len(said)
    for m in difflib.SequenceMatcher(None, [bare(w) for w, _ in said], [w for w, _, _ in heard], autojunk=False).get_matching_blocks():
        for k in range(m.size):
            at[m.a + k] = heard[m.b + k][1:]
    if not heard or sum(x is not None for x in at) < 0.7 * len(said):
        return None
    i = 0
    while i < len(at):
        if at[i]:
            i += 1
            continue
        j = i
        while j < len(at) and not at[j]:
            j += 1
        a = at[i - 1][1] if i else heard[0][1]
        b = max(a, at[j][0] if j < len(at) else heard[-1][2])
        size, t = [len(w) + 1 for w, _ in said[i:j]], a
        for k, n in enumerate(size):
            e = t + (b - a) * n / sum(size)
            at[i + k] = (t, e)
            t = e
        i = j
    out = [[] for _ in lines]
    for (_, line), x in zip(said, at):
        out[line].append(x)
    return out


def tighten(wav, sr, keep=0.13):
    """Every silence over 0.18 s becomes `keep` seconds; the ends get none."""
    import numpy as np
    step = int(sr * 0.01)
    loud = np.array([np.abs(wav[p:p + step]).max() for p in range(0, len(wav), step)]) > 0.02 * np.abs(wav).max()
    on = np.flatnonzero(loud)
    out, fade = [], np.linspace(0, 1, step)
    start = on[0]
    for a, b in zip(on, list(on[1:]) + [None]):
        if b is None or (b - a) * 0.01 > 0.18:
            half = int(keep / 2 / 0.01)
            piece = np.array(wav[max(0, start - half) * step:(a + half) * step])
            if len(piece) > 2 * step:
                piece[:step] *= fade
                piece[-step:] *= fade[::-1]
            out.append(piece)
            start = b
    return np.concatenate(out)


def main():
    job = json.load(sys.stdin)
    import gc, librosa, numpy as np, soundfile as sf, torch
    from faster_whisper import WhisperModel
    from qwen_tts import Qwen3TTSModel
    for seed in range(job["seed"], job["seed"] + 3):
        # One model in memory at a time: a computer with Studio open has no room for both. A second take is rare, so loading again is fine.
        tts = Qwen3TTSModel.from_pretrained(MODEL, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa")
        torch.manual_seed(seed)
        with torch.inference_mode():
            w, sr = tts.generate_voice_design(text=" ".join(job["lines"]), language="English", instruct=job["instruct"])
        del tts
        gc.collect()
        torch.cuda.empty_cache()
        wav = tighten(w[0], sr) if job.get("tight") else w[0]
        sf.write(job["out"], wav, sr)
        ear = WhisperModel("small.en", device="cpu", compute_type="int8")
        heard = [(x.word, x.start, x.end) for s in ear.transcribe(librosa.resample(np.asarray(wav, dtype=np.float32), orig_sr=sr, target_sr=16000), word_timestamps=True)[0] for x in s.words]
        del ear

        def quiet(a, b):
            step = int(sr * 0.02)
            i = [(float(np.abs(wav[p:p + 2 * step]).mean()), p) for p in range(int(a * sr), max(int(b * sr), int(a * sr) + 1), step)]
            return (min(i)[1] + step) / sr

        if job.get("tight"):
            words = clock(job["lines"], heard)
            if words:
                cuts = [0.0] + [quiet(a[-1][1], max(b[0][0], a[-1][1] + 0.04)) for a, b in zip(words, words[1:])] + [len(wav) / sr]
                print(json.dumps({"lines": [{"from": a, "to": b, "words": [[float(x), float(y)] for x, y in ws]} for a, b, ws in zip(cuts, cuts[1:], words)]}))
                return
            continue
        parts = split(job["lines"], heard, quiet)
        if parts:
            print(json.dumps({"lines": [{"from": a, "to": min(b, len(wav) / sr)} for a, b in parts]}))
            return
    sys.exit("the voice did not say the script in three takes")


if __name__ == "__main__":
    if sys.argv[1:2] == ["setup"]:
        setup()
    else:
        main()
