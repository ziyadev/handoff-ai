# Handoff AI: five launch films

For the founder to post on X, LinkedIn and YouTube. The bar: a film a top product studio would be proud of. Work ONLY in this folder. Never write or download into /home/user/handoff-ai (read it freely).

## Owner's words, condensed
"Really different from each other." "The interface shouldn't be a screenshot or a recording of the app; rebuilt for the video, components in 3D that come from behind the camera like papers and build the app." "Blur, 3D, amazing transitions, 60 fps." "Clicking, mouse moving, you type something, it fades out and opens the thread." "From the chat until the releasing." "Music behind, not a pop song." "Some with voice, some without." "Not boring, like 'here is the fixer and the fixer takes it from there'." 30 to 60 seconds each. Quality over everything.

## Look
- Warm white #F5F3EF, ink #1C1B19, orange #E53E1E (dark film: ink background, warm white, #F0512B). No purple, no gradients-as-decoration, no glow, no glassmorphism cliches, no stock particles, no emoji.
- Type: Geist (in repo node_modules). Big, tight, few words. Readable on a phone held upright: in 16:9, headline text at least 90 px and any UI text the viewer must read at least 40 px at 1080p. Zoom the camera into UI instead of shrinking text.
- Avatars: ../hand/final/app (createAvatar / engine.js, 8 agents, 8 states, any state to any state) and ../hand/final/NOTES.md. Use them exactly; they are approved and loved. The orange dab is "the task"; it may leave an avatar and travel.
- UI: rebuilt from the real app's structure (look at apps/web/src and ../hand/final/in-app.mp4), simplified: real words, real components (composer, thread, delegation row, diff, approval card, sidebar, board). Never lorem.

## Motion
- Real 3D: perspective camera with a lens, depth of field (near and far layers blur), parallax, components with thickness/soft contact shadow, sheets that fly in from behind the camera, turn, and settle into place. Motion blur on fast moves (sub-frame accumulation).
- Springs and arcs, overlap, anticipation, hard cuts on the beat. Nothing linear, nothing merely fading in. Contrast: dense/fast against still/quiet. At least one held, silent moment per film.
- The first 2 seconds must stop someone scrolling, also with the sound off. Every shot must earn its place.
- Cursor moves like a hand: curved, eased, small overshoot, press squash. Typing has human rhythm.

## Truth
Only show what the product does (README.md, docs/): one message opens a thread; the lead delegates to worker roles; agents hand work to each other; approvals stop the work until a person says yes; PRs, CI; signals from connected tools can open a thread; takes over sessions; proposes its own improvements. No invented customers, quotes, numbers of users, benchmarks, prices, dates, awards or web address. No other company's logo or name. End card: the Handoff mark, "Handoff AI", the line. Fictional work in the UI (checkout bug etc.) is fine.

## Format
60 fps true frames, H.264 High yuv420p, crf about 16, faststart, AAC 48 kHz 256k, about -14 LUFS integrated, true peak below -1 dBTP. 1 and 2 and 3: 1920x1080. 4 and 5: 1080x1920 (keep key content inside the middle 1080x1350). Voice films carry designed on-screen words so they work muted. Also a poster image per film.

## The five
### 1. The clipboard (16:9, voice, about 50 s) - problem, then relief
VO: "You've got five AI agents. / Which means you've got a new job. / Copying. Pasting. Explaining the same bug, five times. / You were supposed to be the engineer. / Somehow, you're the clipboard. / [everything stops] / So. Hand it off. / Say it once. Handoff splits it up, and puts the right agent on each piece. / One finds the cause. One writes the fix. One tries to break it. / And they pass the work to each other. Not through you. / When it's a real decision, you get one question. / Not forty notifications. / Ship it? / Ship it. / Handoff. Stop being the clipboard."
Picture: windows and sheets pile up from behind the camera, one cursor frantically copy-pasting between them, faster and faster until the frame is nearly full of paper; dead stop; the pile collapses into a single line in one composer; calm, spacious, the thread assembles itself in 3D; the orange dab passes between agents; one approval card; a click; release.

### 2. One sentence (16:9, NO voice, about 45 s) - one unbroken camera move
A blinking caret in emptiness. A sentence is typed: "Checkout button does nothing on my phone." The cursor presses send. The camera falls through the sentence and never cuts again: words become the thread, the thread's cards fly in like paper from behind the camera and build, we pass through Investigator's lens into the code, out through the diff, past tests, up to the approval card, the cursor clicks "Ship it", the sheets fold away into the little boat, and we land on the working checkout button on a phone, which is finally pressed. Then pull back to the caret. Text only: "One sentence." ... "That was the whole job." The music and foley carry it. The showpiece of craft.

### 3. 2:47 (16:9, dark, calm deep voice, about 55 s) - a small thriller with a warm end
VO: "Two forty-seven, A M. Something breaks. / Nobody's awake. / Well. Nobody human. / Handoff sees the error, and opens a thread. / Investigator follows it back to one line, changed on Tuesday. / Fixer writes a patch. Reviewer sends it back. / Fixer writes a better one. / Four ten. The tests pass. / And then, everything stops. / Because shipping is your call. / Seven thirty. Coffee. One message. One button. / Whatever broke last night, / you slept through it. / Handoff."
Picture: near-black, a clock, a single red-orange line; light travels only with the work; deep shadows, long lens; hold in real silence at "everything stops"; dawn turns the whole world warm white as the button is pressed.

### 4. The team (9:16, NO voice, about 32 s) - cut on the beat
Kinetic type and giant avatars, percussion led. Each agent gets one bar and a line with bite, with its working animation doing something to the letters themselves (the magnifier enlarges them, the wrench tightens a crooked one, the press flattens the word, the lock shuts the counter of an O, the boat carries the word away):
"Meet the team." / Investigator: "Finds out why." / Fixer: "Never says 'works on my machine'." / Reviewer: "Reads every line. Yes, every line." / Security: "Trusts nobody. Including Fixer." / QA: "Presses everything. Twice." / Test writer: "Makes sure it stays fixed." / Release: "Waits for your yes." / Handoff: "Knows who's next." / then a fast run with all of them on one real thread / "And you?" / "You get the good part." (Ship it)

### 5. I'm a bug (9:16, comic voice, about 45 s) - told by the bug
VO, a smug, slightly weary character: "Hi. I'm a bug. / I live in the checkout button. Three weeks now. Nice place. Quiet. / People have seen me. They said, 'We should really look at that.' / I love that sentence. / Then this morning, somebody typed one line into Handoff. / One. / And suddenly there's a magnifying glass. / Okay. That's a wrench. / So I hid on the small screens. Nobody checks small screens. / They check small screens. / They didn't even have a meeting. / And now there's a boat. Why is there a boat?" / [it is swept off] / second, calm voice: "Handoff. Bugs hate it."
The bug: a small living ink blot, no face, no cartoon eyes; all acting through shape, timing and posture (scuttles, flattens, peeks round a letter, freezes under the lens). Comedy lives in the pauses. The UI is its physical world: it hides under the button, behind cards, in the letters.

## Added by the owner: voices
Not boring, nothing that sounds AI-generated: motivated, enthusiastic, human, with real energy. Pictures must match that energy: cut and move with the performance, land words on their stresses.

## Lessons from film 2 (read before starting any other film)
- Weakest habit: too much empty beige, small subjects, near-flat angles, long holds. Fill the frame; go big; keep the camera or the scene travelling.
- An empty app looks unfinished. Every UI surface shown wide needs believable content (messages, other threads, status), and must be SHARP when it is the hero image; use depth of field on things in front and behind, not on the hero.
- Never show the blank back of a sheet as the main subject. No square corner patches, no cut shadow boxes, no ghosts.
- Avatars are the stars: show them large.
- Each film needs its own world, camera language, palette balance and transitions. Don't reuse film 2's shots.
