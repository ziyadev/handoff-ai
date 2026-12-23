# Agent brush avatars

`app/engine.js` draws; `app/agents.js` holds the eight agents; `app/player.js` puts one on a canvas; `app/data.js` reads agents stored as JSON. `app/demo.html` shows all of it (serve the folder, modules do not load from file://).

    const avatar = createAvatar(canvas, AGENTS.fixer); avatar.go('working'); avatar.seek('done', 0.5); avatar.stop();

- States: idle, thinking, working, question, waiting, paused, error, done. `go` works at any moment, also in the middle of a change; the new move starts from the ink as it stands. A change takes 0.5 s, on 24 drawings a second.
- Colours: `--agent-ink` and `--agent-dab`. At 32 px and below the player drops the slits and widens the gaps. With reduced motion it shows one still drawing per state.
- Sound cues: `src/seq.mjs` writes them from the same timeline as the pictures.

## A new agent
Pick one thing the agent handles. Use 1 to 4 strokes and one orange part (up to 3 dabs) in a 0..100 box. Idle is the mark; working is the tool or act of its job; the question mark, tick and cross are made with the same strokes. No faces, limbs, grain or text. Keep `dry` between 0 and 0.4, for the lifted end of a stroke. Transitions are computed; nothing has to be drawn for them. Run `node src/box.mjs` and look at `python3 src/look.py all <agent>`.

## An agent written by a model
Ask for JSON only, in the shape of `app/example-agent.json`, with the rules above and two of the eight as examples. Strokes are `p` (centre x, y, left width, right width) or `r` (left x, y, right x, y). `check()` lists what is wrong as sentences to send back; `fromData()` plays it. No code from the model is run. `check()` judges form, not taste: render the eight states and have a person choose. No model has been tried with this yet; the example (Researcher) was written by hand.
