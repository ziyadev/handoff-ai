# Licences and sources for the film audio

Nothing here needs a credit line in the films. Everything used allows commercial use.

## Music
All five pieces are original, written for these films as code (`music_film1.py` ... `music_film5.py`; second versions, the first are `music_filmN_v1.py`) and played note by note with recorded instrument samples. No music model, no loops, no existing tune, no vocals.

| Source | Used for | Licence | Attribution |
|---|---|---|---|
| Versilian Studios Chamber Orchestra 2 Community Edition (VSCO 2 CE), github.com/sgossner/VSCO-2-CE | every recorded instrument: strings (pizzicato, spiccato, sustained, tremolo), harp, upright piano, marimba, xylophone, glockenspiel, clarinet, bassoon, all percussion | CC0 1.0 (public domain dedication), file `LICENSE` in the repository | none required. Credit to Versilian Studios (and Simon Dalzell / Ivy Audio for the upright piano) is "encouraged", not required |
| VSCO 2 CE, added for version 2 | trumpet, trombone, French horn, tuba, harmon-muted trumpet, timpani | CC0 1.0 | none required |
| Karoryfer Samples: Big Rusty Drums, Swirly Drums, Growlybass (electric bass), Meatbass (upright bass), Emilyguitar (acoustic guitar); github.com/sfzinstruments | drum kits in films 1, 2, 3, 5; brushes; electric bass in films 1-4; upright bass in film 5; guitar in films 2 and 4 | CC0 1.0, file `LICENSE` (Swirly Drums: `license`) in each repository | none required |
| Virtuosity Drums (Versilian Studios), github.com/sfzinstruments/virtuosity_drums | drum kit in film 4 | CC0 1.0 | none required |
| jRhodes3d by Jeff Learman, github.com/sfzinstruments/jlearman.jRhodes3d | electric piano in films 2 and 4 | its README: the samples are CC BY, and "for musicians using this to make music" the result is free of conditions (CC0). We use it only inside finished music and do not redistribute the samples | none required for music; credit "jRhodes3d by Jeff Learman" is a courtesy |
| Synthesis in `kit.py` | hand claps, finger snaps | own work | none |
| Synthesis in `synth.py` | kick drum body, low sine under the bass, soft pad, room and hall reverbs | own work | none |

Not used: MusicGen (non-commercial weights). ACE-Step was not run: on this machine (CPU only, 2 threads) it was not practical, and nobody could listen to its output to check it for resemblance to existing music.

## Sound effects
| Source | Used for | Licence | Attribution |
|---|---|---|---|
| Kenney "RPG Audio", "Casino Audio", "Interface Sounds", "UI Audio" (kenney.nl; downloaded from the Kenney mirrors on opengameart.org) | paper (book flips, card slides and places), cloth, metal latch and click (the lock), mouse click, key switches, glass, small ticks | CC0 1.0, stated in each pack's licence file | none required ("credit would be nice but is not mandatory") |
| VSCO 2 CE | ratchet (the wrench), bass drum (impacts), log drum (knocks), cymbal swells | CC0 1.0 | none |
| Handoff brush kit `../hand/final/sound` | avatar state sounds, brush and dab sounds | made earlier for this project by synthesis | none |
| Synthesis in `sfx.py` | whooshes, key "thock", press thud, water for the boat, pops, sub drops | own work | none |

## Voice
| Source | Used for | Licence | Notes |
|---|---|---|---|
| Chatterbox and Chatterbox Turbo by Resemble AI (pip `chatterbox-tts` 0.1.7, weights `ResembleAI/chatterbox`, `ResembleAI/chatterbox-turbo`) | all spoken lines | MIT for code and weights | its output carries Resemble's inaudible "Perth" watermark, which marks the audio as machine-made |
| Kokoro-82M v1.0 by hexgrad (weights), `kokoro-onnx` | only the timbre reference clips: a stock Kokoro voice speaks a few neutral sentences, and Chatterbox takes its voice colour from that clip | Apache-2.0 (weights), MIT (`kokoro-onnx`) | stock voices shipped with the model: af_bella, am_onyx, bm_george, af_heart (options in the casting reel: am_puck, bm_lewis). No recording of a real person was used as a voice reference |
| faster-whisper / OpenAI Whisper small.en; Praat via parselmouth | checking only: speech recognition and pitch measurement. Nothing of them is in the audio | MIT; GPL-3 for Praat (a measuring tool here, not distributed) | |

## What was not used
No commercial sample library, no stock-music site, no cloned real voice, no copyrighted recording, no sound from any film or game other than the CC0 packs above.
