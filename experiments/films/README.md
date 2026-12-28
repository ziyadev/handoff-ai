# Launch films

Sources, sound and finished videos of the launch films. Nothing here is part of the app.

| Film | English | Arabic |
|---|---|---|
| 1 The clipboard | `videos/1-the-clipboard.mp4` (delivered) | not rendered; picture in `film1ar`, voice in `audio/film1ar` |
| 2 One sentence | `videos/2-one-sentence.mp4` (final) | `videos/2-one-sentence-arabic.mp4` (final) |
| 3 2:47 | `videos/3-247-draft.mp4` (first draft; second pass in `film3` not finished) | not started |
| 4 The team | `videos/4-the-team.mp4` (final) | `videos/4-the-team-arabic.mp4` (final) |
| 5 I'm a bug | `videos/5-im-a-bug.mp4` (the slow first cut; the fast recut is `film5b` with finished voice and mix in `audio/film5b`, final render not done) | old script in `film5ar` |
| 6 Content team | | `videos/6-content-team-arabic.mp4` (final) |
| 7 Online shop sale | | `videos/7-shop-arabic.mp4` (final) |
| 8 Restaurant opening | | `videos/8-party-arabic.mp4` (final) |

Films 6 to 8 are "One sentence" for other fields: `teams/base.js` holds the shared opening and ending, `content`, `shop` and `party` the scenes, `audio/build_team_songs.py` writes their songs.

Still to do: the "build your own agent" ending (`MORE-AGENTS.md`) in films 1, 3 and 5. For film 1 it is built in `film1x` and `film1arx`; the new spoken line is not recorded.

- `studio/`: the renderer (`STUDIO.md`), `studio/crowd.js`: the 12 extra agent avatars.
- `audio/`: composing, effects, voice and mixing scripts (`AUDIO.md`, `LICENCES.md`). Sample libraries and voice models are not stored; music and voices are stored compressed as `.m4a`.
- `avatars/`: the approved brush avatars with their live states and sounds.
- Copied from a work folder: some scripts still contain absolute paths, and `film*/` expect `studio/` beside them. Run `npm install` in `studio/` first.
