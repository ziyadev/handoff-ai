# Handoff sound kit

Nobody has listened to these sounds yet. They were designed and checked by measurement only, so a person should listen on a phone and on headphones before they ship.

Everything is computed in `kit.py`; no recordings are used. One key throughout: D, using only D E F# A B.

## State sounds
Files: `wav/state/<agent>/<state>.wav`, web copies in `web/state/<agent>/`.

| State | What you hear | Seconds | Gain | When |
|---|---|---|---|---|
| idle | a breath of brush and one very soft note | 0.7 to 0.9 | 0.22 | film only |
| thinking | a brush stirred slowly in a circle, two or three quiet notes | 4.67 loop | 0.80 | large view, while thinking |
| working | light brush pulses with muted notes | 4.0 loop | 0.60 | large view, while working |
| question | a rising phrase that stops on E, unfinished | 1.3 to 1.8 | 1.00 | the agent needs you |
| waiting | two uneven taps on wood | 6.0 loop | 0.55 | large view, while waiting |
| done | falls from E home to D with a chord under it | 1.3 to 1.9 | 0.90 | the work is finished |
| error | falls a fourth, stopped by the hand, a dry knock | 0.5 to 0.6 | 0.80 | the work stopped and needs a look |
| paused | two or three notes settling, each softer | 1.4 to 2.0 | 0.60 | someone pauses the agent |

Length includes the fading tail. Gain is the suggested playback level, also in `manifest.json`.

## Agents
| Agent | Voice |
|---|---|
| Handoff | felt piano, two hands |
| Investigator | high plucked wood, a searching grace note |
| Fixer | muted mallet, square and even |
| Reviewer | piano with a low string under it, few notes |
| Security | mallet in octaves, open fifths |
| Release | pluck with a light upper piano, spreads upward |
| QA | high mallet, checks twice |
| Test writer | light pluck and mallet, quick threes |

## Brush sounds
Files: `foley/<name>-1` to `-4`. Pick at random and never play the same take twice in a row.

| Name | Meaning | Seconds | Gain |
|---|---|---|---|
| stroke-short-slow, stroke-short-fast | short brush stroke | 0.35 to 0.46 | 0.55 |
| stroke-long-slow, stroke-long-fast | long brush stroke | 0.6 to 0.86 | 0.55 |
| lift | hair leaving the paper | 0.3 | 0.35 |
| dab-land | orange paint lands: soft, wet; heavy dabs sound A, light ones D | 0.3 | 0.45 |
| dab-throw | paint lets go and moves through the air | 0.4 | 0.40 |
| dab-catch | paint caught, softer than landing | 0.3 | 0.50 |

## Adding sound to a film
`python3 mix.py silent.mp4 cues.json out.mp4`  (options: `--lufs -19`, `--no-loops`, `--wav mix.wav`)

`cues.json` is a list of cues. `t` is seconds in the film.
| Field | Meaning |
|---|---|
| t, agent, state, event | required. agent: Handoff, Investigator, Fixer, Reviewer, Security, Release, QA, Test writer |
| length | stroke length, 1 = the height of the mark |
| speed | mark heights per second, about 1 slow to 4 fast |
| weight | 0 to 1: brush pressure, or size of the dab |
| id | optional, pairs a stroke_start with its stroke_end when strokes overlap |
| dur | optional stroke seconds, if you send no stroke_end |
| shape | optional list of relative brush speeds along the stroke, e.g. one number per frame |
| x | optional 0 to 1, place on screen, for gentle stereo |

Events: `stroke_start` when the hair touches, `stroke_end` when it leaves (sets the exact length), `lift` when the brush comes off, `dab_throw` on the first moving frame, `dab_catch` / `dab_land` on the first contact frame, `state_enter` on the frame where the new pose becomes readable (about tick 11 of the 17-tick passage), not when the passage starts. Send `state_enter` once per change; loops run by themselves until the agent's next `state_enter`. Repeats of the same state are ignored unless the cue has `"force": true`.

Short example:
```json
[{"t":1.00,"agent":"Handoff","state":"question","event":"stroke_start","length":1.5,"weight":0.7},
 {"t":1.42,"agent":"Handoff","state":"question","event":"stroke_end"},
 {"t":1.38,"agent":"Handoff","state":"question","event":"state_enter"},
 {"t":1.42,"agent":"Handoff","state":"question","event":"dab_land","weight":0.7}]
```
What the mixer does by itself: draws each stroke sound to the exact length, speed and weight; plays at most 3 strokes, 5 brush sounds, 2 loops and 2 state sounds at once; turns down gestures that repeat; lowers loops and brush under question, done and error; fades an older phrase when a new one starts; uses only the notes of the working loop when the film sends its own throws and catches; adds a trace of room tone; aims for -19 LUFS (sparse films land lower) with peaks near -5.5 dBFS and never limits by more than 3 dB. It prints what it did, and notes any cue it skipped. The picture is copied, not re-encoded. Needs numpy, scipy and ffmpeg.

`demo-cues.json` and `demo.py` show a full film, with cue ticks for the 17-tick passages.

## In the app: recommendation
**On by default, only three:** question, done, error.
- Question and error play once, when they happen, for work the person owns or follows.
- Done plays only when a whole task ends and the person is not already looking at it. Steps inside a task stay silent.
- At most one sound every 4 seconds. If several arrive together, play one: question first, then error, then done.

**Only in the large view, or after half a second of hover on a large avatar:** thinking, working, waiting, paused, idle and all brush sounds. Fade in over 0.35 s, out over 0.2 s. Never in lists or next to messages.

**Volume:** start at 40% of full, multiplied by the gain in `manifest.json`. Large-view sounds at half of that.

**Setting:** "Sounds": Off, Important only (default), Everything; a volume slider; and a mute button in the large view. Remember the choice on that device. Keep every sound paired with something visible, because sound must never be the only signal.

**Reduced motion:** when the system asks for reduced motion, play no brush sounds or loops. The three important sounds can stay, since they do not depend on movement.

**Quiet hours:** follow the person's own quiet hours and time zone, 20:00 to 08:00 and weekends by default. Stay silent then, and do not replay missed sounds later. Also stay silent during a call if the app knows about it. Browsers cannot see the system's Do Not Disturb.

**Browser limits:** browsers block sound until the person has clicked or typed on the page. Create one `AudioContext`, call `resume()` on the first click or key press, and drop (do not queue) sounds before that. Background tabs can delay timers, so trigger from the incoming event. On iPhones the silent switch can mute web audio; accept that. If several tabs are open, let one tab play (Web Locks).

**Files:** WebM/Opus first, M4A/AAC when the browser cannot decode it.
| Set | WebM | M4A |
|---|---|---|
| question, done, error for 8 agents (24) | 172 KB | 272 KB |
| all states for one agent (8) | 92 KB | 150 KB |
| brush sounds (32) | 86 KB | 152 KB |
| everything (96) | 843 KB | 1.34 MB |

Load the first set after the page settles, the rest when a large view opens. Sizes per file are in `manifest.json`.

**Loops** carry 0.2 s of themselves on each side, so the codec cannot leave a gap. Always use the loop points:
```js
const node = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: s.loopStart, loopEnd: s.loopEnd });
node.connect(gain); node.start(0, s.loopStart);
```

## Checked by measurement
- Cue to sound in the finished film: 3 to 6 ms for dabs, throws and state sounds, 15 to 28 ms for strokes and lifts, which swell in on purpose.
- Question, done, error and paused have under 0.1% of their energy at 2 to 5 kHz; working loops up to about 13%; brush strokes 6 to 22%, at low level.
- WAV loops are seamless; in the web copies the largest step measured at a loop point is 40 dB below the sound's own peak.
- Notes a step apart are damped when the next begins, and phrases from two agents measure mostly between a fourth and a second in roughness. The mixer fades the older one; the app rule above avoids it.
- Loudness is matched halfway between full speakers and a simulated phone, so low voices are a little louder on headphones and a little quieter on phones.

Repeat: `python3 kit.py`, then `check.py`, `sync.py`, `webcheck.py`.

## Not known until someone listens
- Whether the brush reads as hair on paper or as soft noise.
- Whether the notes feel like felt and wood or still sound electronic.
- Whether Reviewer and Handoff are easy to tell apart.
- Whether the loops tire after a few minutes.
