# Voice casting

`casting.mp3` (22 s) plays six short clips in this order. Nobody has listened to them; they were chosen by measurement (every word recognised by speech recognition, pitch range, pace). Please listen and say if a different one should be used; switching is a re-render of that film's voice only.

| time in reel | film | option | timbre taken from (stock voice) | line |
|---|---|---|---|---|
| 0.3-3.8 | 1 The clipboard | A (used now) | Kokoro af_bella, a bright quick woman | "You've got five AI agents. Which means you've got a new job." |
| 4.4-8.3 | 1 The clipboard | B | Kokoro am_puck, a lively man | same line |
| 8.9-11.4 | 5 I'm a bug | A (used now) | Kokoro bm_george, a dry British man | "Hi. I'm a bug. I live in the checkout button." |
| 12.0-14.8 | 5 I'm a bug | B | Kokoro am_puck | same line |
| 15.3-18.3 | 3 2:47 | A (used now) | Kokoro am_onyx, the lowest voice | "Nobody's awake. Well. Nobody human." |
| 18.8-21.4 | 3 2:47 | B | Kokoro bm_lewis, low British | same line |

The last line of film 5 ("Handoff. Bugs hate it.") is a second, calm voice with the timbre of Kokoro af_heart.

How the voices are made: the performance (pace, stress, emotion) comes from Chatterbox, an expressive open speech model, directed line by line with several takes per line. The voice colour comes from a short clip of a stock synthetic voice. No real person was recorded or imitated.

## The finished performances
The full voice tracks with option A are in `film1/voice.wav`, `film3/voice.wav`, `film5/voice.wav` (voice alone) and in each `filmN/mix.wav` (with music). Each line was generated two to four times with its own direction (how excited, how fast), and the take was chosen by measurement: all words recognised, widest pitch movement, pace fitting the line. "Ship it? Ship it!" is one take with a rising question and a falling answer. In film 5 the bug's pitch sits near 140 Hz while it is smug and jumps to 170-200 Hz for "They didn't even have a meeting" and the boat.
