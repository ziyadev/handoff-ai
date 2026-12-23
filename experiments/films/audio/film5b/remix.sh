#!/bin/bash
cd /tmp/claude-0/s/971888050800/scratchpad/films/audio
.venv/bin/python mix_film.py --music-dir film5b --voice film5b/voice.wav --cues ../film5b/cues.json --out film5b/mix.wav > film5b/mix.log 2>&1
.venv/bin/python - > film5b/mixcheck.txt 2>/dev/null <<'PY'
import sys, json; sys.path.insert(0, "voice")
import score as sc
r = json.load(open("film5b/mix.wav.report.json"))
print({k: r[k] for k in ("lufs", "true_peak_db", "aac_192k_sample_peak_db", "dur", "silence_peak", "voice_minus_bed_1000_4000_db", "phrase_voice_minus_bed_1k_4k_db")})
print("cues", r["cues"], "skipped", len(r["skipped"]))
w = sc.transcribe("film5b/mix.wav"); hyp = " ".join(x["w"] for x in w)
ref = json.load(open("film5b/words.json"))["script"]
print("mix WER", round(float(sc.wer(ref, hyp)), 3)); print(hyp)
PY
