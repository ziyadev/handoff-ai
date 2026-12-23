# AUDIO.md: grids, key moments and cue format for the five films

Status line per film says whether times are FINAL or PROVISIONAL. Nobody has listened to any of this; everything is checked by measurement only.
All times are seconds from picture frame 0. Music files start at 0.000 = frame 0. At 60 fps, frame = round(t*60).

## What exists now
- Voice, music and a mix exist for every film. Per film in `audio/filmN/`: `music.wav` (+ `stem_perc/low/music.wav`), and for 1, 3, 5 `voice.wav` and `words.json` (every word with start and end; phrases with start and end).
- `filmN/mix.wav` is ready to mux, with the effects of the cues that existed at 12:30: film 1 (`films/film1/cues.json`), film 2 (`films/film2b/cues.json`; the same music with `films/film2c/cues.json` is `film2/mix_2c.wav`), film 4, film 5. Film 3 has no `cues.json` yet and is voice + music only. After a cue change: `cd audio && .venv/bin/python mix_film.py --film N` (about 1 min); for film 2: `.venv/bin/python mix_film.py --music-dir film2 --cues ../film2c/cues.json --out film2/mix.wav`.
- MUSIC IS VERSION 2 (owner: "other songs, more enthusiastic, different from film to film"). Tempo, length and every hit time are unchanged, so the grids below still hold; only the instruments, keys and energy changed. The first versions are kept as `filmN/music_v1.wav`, `filmN/mix_v1.wav`, `music_filmN_v1.py`.

| Film | Key | Band | Feel |
|---|---|---|---|
| 1 | B minor, then D major | part A as before (wood, shaker, hand drums, short cello bows); part B: drum kit, electric bass, pumping piano, marimba, strings, horns; trumpets and timpani on the hit | nervous, dead stop, then a climb in three steps to a fanfare on "Shipped" (44.47) and a big last chord (48.73) |
| 2 | E major | drum kit, claps, tambourine, electric bass, acoustic guitar, electric piano, piano + marimba + glockenspiel hook, strings, brass stabs | driving pop: groove from 4.8, hook from 9.6, build 26.4-33.6, stop, drop 36.0, big ending 40.8 |
| 3 | F# minor, then A major | night: heartbeat (two beats, every second), cello ostinato twice then four times a second, tremolo strings, low drum; dawn: piano, harp, strings, horns, kit, electric bass, timpani | thriller that tightens to the stop at 35.0; sunrise that doubles the pulse to 120, full band on the press (47.0), home on the name (53.0) |
| 4 | G dorian (G major on the press) | tight kit with ghost notes, electric bass riff, electric piano, muted guitar, three-part horn section, congas, cowbell, shaker | funk; a different colour on every agent's bar line; true silence 26.04-27.49; drum pick-up 27.5; horn climb to the press at 30.0 |
| 5 | C minor (C major on the button) | upright bass, brushes, ride, hi-hat foot, finger snaps, piano, muted trumpet, clarinet, trombone, tuba | small swing band, hard swing, same dead stops and licks as the table below |

- Every mix is also checked after AAC encoding (192 kb/s): the mixer dips single spots where the encoder overshoots, so the encoded peak stays below -1.3 dBFS (`aac_192k_sample_peak_db` in `filmN/mix.wav.report.json`).
- Mux: `ffmpeg -i silent.mp4 -i ../audio/filmN/mix.wav -c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart out.mp4`.
- Lengths: film 1 53.07 s, film 2 48.00 s, film 3 58.00 s, film 4 32.00 s, film 5 49.33 s. A shorter picture: add `--dur SECONDS` (the tail is faded).
- `casting.mp3` + `CASTING.md`: voice options for the owner. `LICENCES.md`: sources.
- The mixer sets each effect against the music at its moment by itself (heard but tucked in), so `strength` only needs to say how big the thing looks. Under the voice it pulls the music down just enough for every word to stay clear.
- To change a voice line or its position: edit `voice/plan1.py` (or 3, 5) and run it; it rewrites `voice.wav` and `words.json`; then `voice/timing_md.py N` refreshes the table here.

## Extended versions for the "crowd" beat (MORE-AGENTS.md)
Each is the same piece as its film up to the insert (same notes, same times; only an overall level change of under 1 dB). Mix: `.venv/bin/python mix_film.py --music-dir film2x --cues ../YOURFILM/cues.json --out film2x/mix.wav` (same for `film4x`). The `mix.wav` there now has only the old cues before the insert; nothing after it.

**Film 2x, `audio/film2x/`, 52.80 s (22 bars of 2.4 s).** Unchanged 0-45.0 (through "That was the whole job." and the held last chord of 43.2). The old quiet tag (45.6-48.0) is gone. Inserted: 45.6-50.4.
| Time | Frame (60 fps) | What |
|---|---|---|
| 45.0-45.6 | 2700-2736 | tom fill and swell: something more is coming |
| **45.600** | **2736** | ENCORE: full band back, a whole tone higher (F# major), hook in octaves with brass. "Need another agent?" |
| 45.6-48.0 | | hook accents at 45.6, 46.05, 46.5, 46.8, 47.25, 47.7 (3-3-2 twice); good for avatars popping in |
| **48.000** | **2880** | bar 2 of the encore: the whole band on a rising figure, hits at 48.0, 48.45, 48.9 (first chord) and 49.2, 49.65, 50.1 (second chord, higher). "Build it." on 48.0, "Any job." on 49.2 |
| 49.8-50.4 | | snare run and swell |
| **50.400** | **3024** | LAST CHORD (F# major), crash, three bells at 50.4, 50.7, 51.0: the end card lands here |
| 50.4-52.8 | | rings out, silent by 52.8 |

**Film 4x, `audio/film4x/`, 37.50 s.** Unchanged 0-30.0. The press at 30.0 is still a full band hit, but instead of ringing out the groove goes straight on for two more bars in bright G major; the big ringing chord that was at 30.0 is now at 34.0. Inserted: 30.0-34.0. True silence 26.04-27.49 as before.
| Time | Frame | What |
|---|---|---|
| **30.000** | **1800** | the press: band hit, then full groove (four on the floor, claps on 30.5 and 31.5, horn riff). "And that's just the start." |
| **32.000** | **1920** | band hit, chord moves up (C). "Build your own." |
| **33.000** | **1980** | band hit, up again (D); snare and tom run in sixteenths 33.0-34.0, riser. "For any job." |
| **34.000** | **2040** | END CARD: the big G major chord, crash, bells at 34.0, 34.125, 34.25 |
| 34.0-37.5 | | rings out; by 36.0 it is a quiet tail, silent by 37.5 |

## Cue format (films/filmN/cues.json), read by audio/mix_film.py
A JSON list: `{"t": 12.40, "kind": "land", "strength": 0.7, "x": 0.35}`.
`t` = the frame where the thing is SEEN to happen (contact frame, first key-down frame). `strength` 0..1 (size/weight; default 0.6). `x` 0..1 left to right (default 0.5; panning is kept narrow). Optional `dur` (seconds) for sounds with length. Unknown kinds are reported and skipped, never fatal.

| kind | use | notes |
|---|---|---|
| `key` | one keystroke (send every key of the typing, with human timing) | `"char":" "` gives the space bar, `"char":"\n"` enter |
| `typing` | shorthand: a run of typing | needs `dur`; optional `n` = number of keys; mixer invents a human rhythm (use `key` if the picture shows each letter land) |
| `click` | mouse/trackpad click (down+up) | strength 1 = the decisive click |
| `press` | a physical button/phone press, QA's press | soft thud + release |
| `whoosh` | something passes the camera | `dur` 0.25..1.2 = pass length, `t` = moment of closest pass |
| `flyby` | a paper sheet flies past the lens | like whoosh but papery; `t` = closest pass |
| `land` | sheet/card settles in place | strength = size |
| `fold` | paper folds (one crease per cue) | |
| `rustle` | loose paper movement, pile shifting | `dur` |
| `stamp` | a stamp or check landing on paper: short woody thump + paper slap, no tail; fine in quick runs | |
| `impact` | the heavy one: title slam, big landing; long low tail | use sparingly, `strength` 1 = big |
| `tick` | small UI tick: check mark, caret blink, counter | |
| `lens` | Investigator's glass: glassy ring/slide | `dur` |
| `wrench` | Fixer: ratchet turn | `dur` 0.2..0.8 |
| `lock` | Security: bolt shuts | |
| `boat` | Release: water lap + soft wooden knock | `dur` |
| `pop` | small soft pop (dab splits, bubble) | |
| `swell` | reverse-swell that ENDS at `t` | `dur` 0.5..3 |
| `sub` | low drop starting at `t` | |
| `state` | avatar state sound from the brush kit | needs `"agent"` (Handoff, Investigator, Fixer, Reviewer, Security, Release, QA, Test writer) and `"state"` (idle, thinking, working, question, waiting, done, error, paused); send on the frame the new pose is readable |
| `dab_throw`, `dab_catch`, `dab_land`, `stroke`, `lift` | brush kit foley | `stroke` takes `dur` |
| `silence` | forces everything (music, tails, room) to true digital silence from `t` for `dur` | only where AUDIO.md says so |

Effects are tuned to the film's key where they have pitch (kit is in D: D E F# A B). Do not send more than about 12 cues per second; denser runs are thinned.

---

## Film 2 "One sentence": FINAL grid (music is being written to exactly this)
100 BPM, 4/4. Beat = 0.600 s = 36 frames. Bar = 2.400 s = 144 frames. 20 bars = 48.000 s (last chord rings out; picture may end anywhere from 46.8 to 48.0). Key D major. No voice.
Bar n starts at (n-1) x 2.4 s. Eighth = 0.3 s (18 frames), sixteenth = 0.15 s (9 frames).

| bars | seconds | frames | music | picture it is written for |
|---|---|---|---|---|
| 1-2 | 0.0-4.8 | 0-288 | almost nothing: room, one soft low D at 0.0, a faint tick each beat (caret) | caret blinks in emptiness (blink on the beat: 0.0, 0.6, 1.2 ...) |
| 3-4 | 4.8-9.6 | 288-576 | a quiet plucked pulse enters, one note per beat, slightly rising | the sentence is typed (41 keys; anywhere between 4.8 and 8.7 fits), cursor goes to send |
| 5.1 | **9.600** | **576** | **HIT 1 (drop)**: low note + first groove bar | send is pressed on this frame; the fall begins |
| 5-8 | 9.6-19.2 | 576-1152 | groove A: marimba figure, plucked bass, light shaker. Strong beats every 0.6 s; card landings sound best on beats or eighths | falling through the sentence; words become the thread; cards fly in and build |
| 9.1 | **19.200** | **1152** | **HIT 2**: filter opens, harp and low strings join | pass through Investigator's lens into the code |
| 9-12 | 19.2-28.8 | 1152-1728 | groove B, wider, sustained cello line climbing | code, then out through the diff (bar 11.1 = 24.0 s is a good place for the diff) |
| 13-14 | 28.8-33.6 | 1728-2016 | groove C, densest: sixteenth ticks, rising line, crescendo to the bar line | tests pass one by one (eighth grid 0.3 s), rise to the approval card |
| 15.1 | **33.600** | **2016** | **STOP**: everything cuts to one held high note and room. Not total silence, but nearly | the approval card, alone. Cursor travels to "Ship it" |
| 15 | 33.6-36.0 | 2016-2160 | held; a soft heartbeat tick at 34.8 | the wait |
| 16.1 | **36.000** | **2160** | **HIT 3, the biggest**: full band returns, major, open | the click on "Ship it" lands on this frame |
| 16-17 | 36.0-40.8 | 2160-2448 | full, forward, two bars | sheets fold into the boat (folds on beats: 36.6, 37.2, 37.8 ...), travel to the phone |
| 18.1 | **40.800** | **2448** | **HIT 4, the resolve**: one warm chord, band drops out under it | the checkout button on the phone is pressed on this frame |
| 18-19 | 40.8-45.6 | 2448-2736 | chord rings, the opening pluck returns, thinning | pull back; "One sentence." (good at 42.0), "That was the whole job." (good at 44.4) |
| 20 | 45.6-48.0 | 2736-2880 | last soft low D at 45.6, caret ticks, tail to silence by 48.0 | the caret, blinking again |

If the picture needs a hit somewhere else, tell the audio agent the frame; the bar structure can move by whole bars.

## Film 4 "The team": FINAL grid
120 BPM, 4/4. Beat = 0.500 s = 30 frames. Bar = 2.000 s = 120 frames. 16 bars = 32.000 s. No voice. Percussion led; hard cut (a clear new sound) on every bar line.
| bar | seconds | what | accent inside the bar |
|---|---|---|---|
| 1 | 0-2 | "Meet the team." pickup hit at 0.0, groove starts | fill on beat 4 (1.5) |
| 2 | 2-4 | Investigator | woody, searching; grace note before beat 3 (3.0) |
| 3 | 4-6 | Fixer | ratchet turns on beats 2 and 4 (4.5, 5.5), square hits |
| 4 | 6-8 | Reviewer | sparse: only beats 1 and 3, low piano; quiet bar |
| 5 | 8-10 | Security | lock shuts on beat 3 (9.0), open fifths |
| 6 | 10-12 | QA | double hits ("twice"): 10.5+10.75 and 11.5+11.75 |
| 7 | 12-14 | Test writer | triplets, quick threes |
| 8 | 14-16 | Release | groove thins, a held swell that STOPS at 15.5; half a beat of air ("waits") |
| 9 | 16-18 | Handoff | fullest bar, piano chord on 16.0 |
| 10-13 | 18-26 | the run, all of them on one thread | every beat is strong; half-bar cuts (every 1.0 s) work; build through bar 13 |
| 14 | 26-28 | "And you?" | **dead stop at 26.0**: true silence 26.0-27.5, pickup fill 27.5-28.0 |
| 15-16 | 28-32 | "You get the good part." | full groove at 28.0; **final hit at 30.0** for the Ship it click; ring out to 32.0 |

## Film 1 "The clipboard": music moments FINAL. Voice is CUT: use the "Film 1 voice: FINAL times" table below this one (the voice column here was the plan)
Part A: 150 BPM. Beat = 0.400 s = 24 frames. Bar = 1.600 s = 96 frames. 12 bars, 0.0 to 19.2 s. Nervous percussion; one layer more every two bars.
Part B: starts at 21.000 s. 112.5 BPM. Beat = 0.5333 s = 32 frames. Bar = 2.1333 s = 128 frames. 14 bars. Bar k starts at 21.0 + (k-1) x 2.1333. Film length 51.5 to 53.0 s (music is silent by 53.0).

| seconds | frames | music | voice (target start) | picture |
|---|---|---|---|---|
| 0.0 | 0 | a lone uneven tick (3+3+2), loud enough to be heard at once | | first window |
| 0.5 | | | "You've got five AI agents." | |
| 2.4 | | | "Which means you've got a new job." | |
| 3.2 (bar 3) | 192 | + shaker, short low strings on one note | | |
| 5.0 | | | "Copying. Pasting. Explaining the same bug, five times." | copy-paste speeds up |
| 6.4 (bar 5) | 384 | + hand drums, claves; the string note starts to twitch | | |
| 9.6 (bar 7) | 576 | + snare ghosts, a marimba cell that never resolves | | |
| 10.4 | | | "You were supposed to be the engineer." | |
| 12.8 (bar 9) | 768 | + tremolo strings climbing, tambourine, low hits each bar | | frame filling with paper |
| 14.2 | | | "Somehow, you're the clipboard." (ends by 16.4) | |
| 16.0 (bar 11) | 960 | everything; snare roll through bar 12 (17.6-19.2), swell | | frame nearly full |
| **19.200** | **1152** | **DEAD STOP. True digital silence 19.2 to 20.2 at least** (nothing until the voice) | | everything freezes on this frame |
| 20.25 | 1215 | (still no music) | "So." dry, alone | |
| **21.000** | **1260** | **Part B bar 1: one warm chord**, low and wide | "Hand it off." (the word "Hand" on 21.0) | the pile collapses into one line |
| 23.13 (bar 2) | 1388 | light pulse leaning forward | | composer, one sentence |
| 25.27 (bar 3) | 1516 | groove starts: marimba (the nervous cell, now resolved), bass, soft kick | "Say it once. Handoff splits it up, and puts the right agent on each piece." (25.4) | thread assembles |
| 29.53 (bar 5) | 1772 | + second marimba, rim on 2 and 4, strings begin a long climb | "One finds the cause. One writes the fix. One tries to break it." (30.4) | three agents, three beats: good cuts at 30.4, 31.9, 33.4 (will be exact in words.json) |
| 33.80 (bar 7) | 2028 | fuller: harp, soft cymbal | "And they pass the work to each other. Not through you." (35.2) | the dab travels |
| 38.07 (bar 9) | 2284 | lift | "When it's a real decision, you get one question." (38.6) | approval card |
| **42.333** (bar 11) | **2540** | **drums out: held strings and a slow pluck: the question hangs** | "Not forty notifications." (41.4) then "Ship it?" (43.0) | cursor to the button |
| 43.9 | | | "Ship it." | |
| **44.467** (bar 12) | **2668** | **THE HIT: full band, tune on top** | | **the click lands on this frame**; release |
| 46.60 (bar 13) | 2796 | full | "Handoff." (46.7) "Stop being the clipboard." (47.6) | end card builds |
| **48.733** (bar 14) | **2924** | **last chord**, rings to 52.5 | | mark + line settle on this frame |

<!-- voice1 -->
### Film 1 voice: FINAL times (from `audio/film1/words.json`; these replace the targets in the table above)

| start s | frame | end s | line (as scripted; a split line shows its whole sentence) | each word as recognised, with its start (s) |
|---|---|---|---|---|
| 0.55 | 33 | 2.49 | You've got five AI agents. | You've 0.55 got 0.79 five 0.95 AI 1.37 agents 1.83 |
| 2.55 | 153 | 4.67 | Which means you've got a new job. | Which 2.55 means 2.73 you've 3.07 got 3.83 a 3.95 new 4.07 job 4.17 |
| 5.20 | 312 | 9.05 | Copying. Pasting. Explaining the same bug, five times. | Copying 5.20 pasting 6.00 explaining 6.64 the 7.06 same 7.30 bug 7.56 five 7.88 times 8.32 |
| 10.50 | 630 | 12.49 | You were supposed to be the engineer. | You 10.50 were 10.72 supposed 10.96 to 11.28 be 11.52 the 11.64 engineer 11.78 |
| 15.10 | 906 | 17.14 | Somehow, you're the clipboard. | Somehow 15.10 you're 16.12 the 16.44 clipboard 16.56 |
| 20.27 | 1216 | 20.78 | So. Hand it off. | so 20.27 |
| 21.00 | 1260 | 21.66 | So. Hand it off. | Hand 21.00 it 21.16 off 21.28 |
| 25.20 | 1512 | 29.61 | Say it once. Handoff splits it up, and puts the right agent on each piece. | Say 25.20 it 25.44 once 25.56 Handoff 26.56 splits 26.82 it 27.16 up 27.34 and 27.52 puts 27.76 the 27.92 right 28.12 agent 28.34 on 28.70 each 28.90 piece 29.12 |
| 30.20 | 1812 | 34.50 | One finds the cause. One writes the fix. One tries to break it. | One 30.20 finds 30.46 the 30.78 cause 30.96 One 31.94 writes 32.02 the 32.32 fix 32.48 One 33.34 tries 33.58 to 33.82 break 34.02 it 34.20 |
| 35.00 | 2100 | 37.84 | And they pass the work to each other. Not through you. | And 35.00 they 35.16 pass 35.32 the 35.54 work 35.74 to 35.92 each 36.12 other 36.30 not 37.02 through 37.22 you 37.44 |
| 38.15 | 2289 | 41.03 | When it's a real decision, you get one question. | When 38.15 it's 38.35 a 38.59 real 38.73 decision 38.95 you 39.87 get 39.95 one 40.13 question 40.41 |
| 41.10 | 2466 | 42.59 | Not forty notifications. | Not 41.10 40 41.36 notifications 41.70 |
| 42.95 | 2577 | 43.33 | Ship it? | I 42.95 ship 43.03 it 43.17 |
| 43.93 | 2636 | 44.42 | Ship it. | Ship 43.93 it 44.15 |
| 46.65 | 2799 | 48.99 | Handoff. Stop being the clipboard. | Hand 46.65 off 46.87 Stop 47.87 being 48.05 the 48.29 clipboard 48.47 |

<!-- /voice1 -->

## Film 3 "2:47": music moments FINAL. Voice is CUT: use the "Film 3 voice: FINAL times" table below (the voice column here was the plan)
60 BPM: one soft low pulse on every whole second from 1.0 (a heartbeat; from 12.0 it gets a second, softer "dub" 0.3 s later), and a very quiet clock tick on every whole second from 0.0. B minor, long notes. Animate the clock/second hand to whole seconds. Film length 57 to 58 s.

| seconds | music | voice (target start) |
|---|---|---|
| 0.0 | tick. Low drone fades in over 3 s | |
| 1.5 | | "Two forty-seven, A M." |
| **3.64** (the word "breaks") | **low hit and one wrong note** | "Something breaks." (3.3) |
| 7.0 | one far piano note | "Nobody's awake." |
| 9.6 | | "Well. Nobody human." |
| **12.0** | two soft plucks a fifth apart begin, one a second (the first order in the dark); heartbeat gets its "dub" | "Handoff sees the error, and opens a thread." |
| **16.0** | harp steps down, one note per second for 5 s (following it back) | "Investigator follows it back to one line, changed on Tuesday." |
| **21.5** | cellos rise a step at a time | "Fixer writes a patch." |
| **24.45** (the word "back") | the rise falls onto a sour note | "Reviewer sends it back." (23.5) |
| **26.0** | the same rise, this time it lands, warm third on top at 28.1 | "Fixer writes a better one." |
| 29.0 | tick doubles (every half second) | "Four ten." |
| 30.5 | one small bright harp note every 0.5 s (each test), high strings swell | "The tests pass." |
| 32.6 | | "And then, everything stops." (ends by 34.8) |
| **35.000** | **DEAD STOP. True digital silence 35.0 to 37.0** | |
| 37.0 | (no music) | "Because shipping is your call." dry |
| **40.000** | **DAWN: one warm D major chord opens slowly over 6 s (dull to bright)**; from 41.0 a warm pluck each second; from 43.0 it starts to walk (notes on the half seconds too) | "Seven thirty." (40.6) "Coffee." "One message." "One button." (ends by 46.4) |
| **47.000** | **soft sure hit, chord changes (the button)** | |
| 48.0 | | "Whatever broke last night, you slept through it." |
| **53.000** | **home chord**, rings to 57 | "Handoff." |

<!-- voice3 -->
### Film 3 voice: FINAL times (from `audio/film3/words.json`; these replace the targets in the table above)

| start s | frame | end s | line (as scripted; a split line shows its whole sentence) | each word as recognised, with its start (s) |
|---|---|---|---|---|
| 1.50 | 90 | 2.71 | Two forty-seven, A M. Something breaks. | 2 1.50 47 1.64 a 2.22 m 2.50 |
| 3.30 | 198 | 4.19 | Two forty-seven, A M. Something breaks. | Something 3.30 Breaks 3.64 |
| 7.00 | 420 | 8.09 | Nobody's awake. | Nobody's 7.00 awake 7.72 |
| 9.60 | 576 | 11.33 | Well. Nobody human. | Well 9.60 nobody 10.62 human 10.84 |
| 12.20 | 732 | 15.09 | Handoff sees the error, and opens a thread. | Handoff 12.20 sees 12.86 the 13.14 error 13.38 and 13.72 opens 14.08 a 14.48 thread 14.66 |
| 16.20 | 972 | 20.12 | Investigator follows it back to one line, changed on Tuesday. | The 16.20 investigator 16.38 follows 16.82 it 17.20 back 17.42 to 17.72 one 18.08 line 18.36 changed 18.96 on 19.34 Tuesday 19.58 |
| 21.50 | 1290 | 22.84 | Fixer writes a patch. Reviewer sends it back. | Fixer 21.50 writes 22.04 a 22.24 patch 22.42 |
| 23.50 | 1410 | 24.83 | Fixer writes a patch. Reviewer sends it back. | Reviewer 23.50 sends 24.06 it 24.26 back 24.46 |
| 26.20 | 1572 | 27.77 | Fixer writes a better one. | Fixer 26.20 writes 26.60 a 27.14 better 27.24 one 27.48 |
| 29.00 | 1740 | 29.63 | Four ten. The tests pass. | 4 29.00 10 29.22 |
| 30.70 | 1842 | 31.80 | Four ten. The tests pass. | The 30.70 tests 30.92 pass 31.20 |
| 32.68 | 1961 | 34.70 | And then, everything stops. | And 32.68 then 32.84 everything 33.58 stops 34.04 |
| 37.20 | 2232 | 39.16 | Because shipping is your call. | Because 37.20 shipping 37.62 is 37.98 your 38.54 call 38.76 |
| 40.60 | 2436 | 44.99 | Seven thirty. Coffee. One message. One button. | 730 40.60 coffee 42.14 one 43.06 message 43.30 one 44.42 button 44.62 |
| 48.00 | 2880 | 51.18 | Whatever broke last night, you slept through it. | Whatever 48.00 broke 48.36 last 48.74 night 49.10 you 50.06 slept 50.32 through 50.72 it 51.04 |
| 53.05 | 3183 | 53.67 | Handoff. | Handoff 53.05 |

<!-- /voice3 -->

## Film 5 "I'm a bug": music table FINAL (the voice was cut to it). Voice is CUT: use the "Film 5 voice: FINAL times" table below
90 BPM, swung. Beat = 0.6667 s = 40 frames. Everything in the music starts and stops on beats or half beats. Dry plucked strings, low reeds, wood. The music STOPS dead before each punchline and the line is said into silence. About 49 s.

| seconds (beat) | music | voice (target start) |
|---|---|---|
| 0.0 (0) | "bom ... bom-bom" + knock (1.0 s), stop | "Hi. I'm a bug." (1.3) |
| 3.33-7.0 (5-10.5) | tiptoe vamp, stop with a tick at 7.0 | "I live in the checkout button. Three weeks now." (3.6) |
| 7.2 | silence | "Nice place. Quiet." |
| 9.33 (14) | clarinet shrug | |
| 10.0-14.33 (15-21.5) | tiptoe vamp, stop at 14.33 | "People have seen me. They said, 'We should really look at that.'" (10.0) |
| 14.8 | silence | "I love that sentence." |
| 16.67 (25) | one smug low bassoon note | |
| 17.33-21.33 (26-32) | suspense: pedal, tremolo swelling, ticking tightens, thump + stop at 21.33 | "Then this morning, somebody typed one line into Handoff." (17.6) |
| 21.7 | silence | "One." |
| 22.67 (34) | one high pluck | |
| 23.0-25.67 (34.5-38.5) | hurried tiptoe | "And suddenly there's a magnifying glass." (23.0) |
| **25.67 (38.5)** | **cold bell cluster + shiver (the lens finds it)** | |
| 26.5 | silence | "Okay. That's a wrench." |
| 28.67 (43) | bassoon sinks, four notes | |
| 29.33-33.67 (44-50.5) | hiding: the same walk two octaves up, tiny | "So I hid on the small screens. Nobody checks small screens." (29.5) |
| 34.6 | silence | "They check small screens." |
| **36.33 (54.5)** | **sting** | |
| 36.67-43.67 (55-65.5) | chase, double time, climbing by semitones, crescendo | "They didn't even have a meeting." (37.2) "And now there's a boat. Why is there a boat?" (40.2) |
| **43.67 (65.5)** | **run up + thump: swept off**, then nothing | |
| 45.0 | silence | second voice: "Handoff. Bugs hate it." |
| **47.33 (71)** | **one clean major pluck and a bell** | |

<!-- voice5 -->
### Film 5 voice: FINAL times (from `audio/film5/words.json`; these replace the targets in the table above)

| start s | frame | end s | line (as scripted; a split line shows its whole sentence) | each word as recognised, with its start (s) |
|---|---|---|---|---|
| 1.30 | 78 | 3.04 | Hi. I'm a bug. | Hi 1.30 I'm 2.04 a 2.48 bug 2.58 |
| 3.60 | 216 | 6.81 | I live in the checkout button. Three weeks now. | I 3.60 live 3.80 in 4.14 the 4.32 checkout 4.44 button 4.78 three 5.68 weeks 6.06 now 6.38 |
| 7.25 | 435 | 9.16 | Nice place. Quiet. | Nice 7.25 place 7.51 Quiet 8.79 |
| 10.00 | 600 | 13.51 | People have seen me. They said, we should really look at that. | People 10.00 have 10.24 seen 10.40 me 10.66 They 11.32 said 11.40 we 11.70 should 12.10 really 12.26 look 12.66 at 12.98 that 13.12 |
| 14.80 | 888 | 15.87 | I love that sentence. | I 14.80 love 14.92 that 15.12 sentence 15.36 |
| 17.60 | 1056 | 20.91 | Then this morning, somebody typed one line into Handoff. | Then 17.60 this 17.78 morning 18.00 somebody 18.84 typed 19.02 one 19.36 line 19.68 into 19.98 handoff 20.30 |
| 21.70 | 1302 | 22.23 | One. | 1 21.70 |
| 23.00 | 1380 | 25.20 | And suddenly there's a magnifying glass. | And 23.00 suddenly 23.12 there's 23.76 a 24.04 magnifying 24.14 glass 24.66 |
| 26.50 | 1590 | 28.73 | Okay. That's a wrench. | Okay 26.50 that's 27.60 a 28.00 wrench 28.12 |
| 29.50 | 1770 | 33.88 | So I hid on the small screens. Nobody checks small screens. | So 29.50 I 29.88 hid 29.88 on 30.12 the 30.56 small 30.70 screens 30.98 Nobody 32.16 checks 32.34 small 32.76 screens 33.24 |
| 34.60 | 2076 | 36.02 | They check small screens. | They 34.60 check 34.74 small 34.96 screens 35.30 |
| 37.20 | 2232 | 38.76 | They didn't even have a meeting. | They 37.20 didn't 37.38 even 37.76 have 37.90 a 38.18 meeting 38.32 |
| 40.20 | 2412 | 43.31 | And now there's a boat. Why is there a boat? | And 40.20 now 40.32 there's 40.50 a 40.72 boat 40.84 Why 41.72 is 41.86 there 42.34 a 42.62 boat 42.82 |
| 45.00 | 2700 | 47.12 | Handoff. Bugs hate it. | Hand 45.00 off 45.22 bugs 46.18 hate 46.40 it 46.80 |

<!-- /voice5 -->

## Film 5b "I'm a bug", fast cut: FINAL voice and music (replaces film 5 for the picture; `film5/` is kept untouched)
150 BPM straight, beat 0.4 s = 24 frames, bar 1.6 s. 21 bars = 33.6 s. Everything is in `audio/film5b/`: `voice.wav`, `words.json` (timing master), `music.wav` + stems, `mix.wav`, `voice_report.txt` (the measurements per line).
- Voice: Chatterbox, timbre from the stock Kokoro voice am_fenrir (chosen by measurement against am_puck and bm_fable: all casting takes recognised, widest pitch range and movement, fastest); end line af_heart. Four takes per line, chosen by recognition, pitch range, loudness variation and pace. Lines f, g, h are sped up 4 to 7 %.
- Line starts (s): Hi 0.20 · I live 1.45 · Everybody's 4.32 · Ha 7.74 · Then somebody 10.02 ("One!" ends 12.72) · Whoa 12.82 · Okay okay 15.81 (ends 20.29) · They check all 20.80 · meeting 24.12 · boat 25.95 · "Wait. You can build more of them?!" 27.25-29.06 · "Handoff AI. Bugs hate it." 30.50-32.75.
- Song "Bug Chase" (`film5b/music_film5b.py`, original, CC0 samples): A minor from frame 0 (rock kit with floor toms, bass riff with octave pops, claps, xylophone + piano hook, brass stabs); bar 7 (9.6) drops to bass and "typing" xylophone, bar 8 roll; **12.8** chase in B minor; bars 11-13 shrink to a glockenspiel; **true silence 20.40-20.79**; **20.8** drop in C sharp minor, brass has the tune; **24.0** Approve stab; bar 17 run-up; **27.2-30.4** the crowd, tune in E major, one glockenspiel pop per sixteenth, fold-down from 29.6; **30.4** end-card chord; light strut; two-note button at 32.8 / **33.0**.
- Rebuild: `.venv/bin/python film5b/assemble5b.py tempo_f=1.04 tempo_g=1.07 tempo_h=1.06` (voice), `.venv/bin/python film5b/music_film5b.py` (song), `.venv/bin/python mix_film.py --music-dir film5b --voice film5b/voice.wav --cues ../film5b/cues.json --out film5b/mix.wav` (mix).
