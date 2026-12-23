# Owner's feedback on film 2b (he loves it: "incredibly amazing", simple, explainable). Adds to DIRECTION-2.md.
1. CODE AS TEXT IS BORING. No more CSS lines shown as plain text for finding and fixing. Show the problem and the fix PHYSICALLY, on the real thing: the product screen itself is broken, the agent works on it, and it visibly works afterwards (the wrench unbolts the bar that sits on the button and swings it away; a leaking pipe between two boxes is tightened; a jammed gear, a crossed wire, a missing piece). If code must appear, it is a big designed object handled for under a second, with syntax colour from our palette, never the subject.
2. QA MUST BE A SPECTACLE. Not one button pressed politely. A whole stress test: a wall of phones, tablets and laptops filling the screen, hammered on the beat, taps raining down, screens shaken, rotated, stretched, squeezed tiny, dark mode, slow network, wrong input, everything at once, checks bursting across the wall in rhythm, and it holds. Joyful and a bit mad.
3. MORE ENTHUSIASM everywhere: higher energy, bigger gestures, builds and drops, moments that make you smile.
4. EVERY FILM IS A DIFFERENT IDEA with DIFFERENT MUSIC. Do not retell film 2b's order (sentence, find, fix, test, ship, slogan). Different job in each:
   1 The clipboard: the same bug pasted five times (checkout).  2 One sentence: checkout.  3 2:47: customers get the same receipt e-mail again and again in the night.  4 The team: not a bug at all: "Add dark mode." (the film itself can flip to dark).  5 I'm a bug: the bug's own story.
5. KEEP: simple, explainable, huge avatars, full-screen colours, real interface, things turning into things.

## 6. The interface must belong to the film (new; adjusts REAL-UI.md)
Owner: everything looks made for the video, "but the chat input and the approval look like they really come from the web component without any editing". Earlier he said the invented UI didn't look like the product. So: SAME PRODUCT, FILM VERSION. Recognisable at a glance as Handoff's composer and approval, redrawn in the film's graphic language.
- Keep the identity: overall arrangement, words ("Approve", "Deny"), black round send button, Geist, our colours, rounded white panel.
- Remove everything a film doesn't need: tiny icons and menus, repository picker, helper lines, hairline borders, secondary buttons at small size, metadata. Composer = one big white shape, one big sentence, one big send button. Approval = one short question in headline type, one giant Approve button, a quiet Deny. Nothing smaller than 60 px (16:9) or 56 px (9:16).
- Same drawing as the avatars and type: bold flat shapes, thick confident weights, solid colour, corners and proportions tuned to the frame, sized like a poster (60-100% of the width). On orange or ink the panel can itself be ink, orange or white. No thin outlines, no web shadows, no pink web tint.
- It is alive and part of the action: the composer stretches out of the caret or the dot, bulges as words are typed, the send button is the ball, the avatar holds, throws, opens, squashes or carries the panel; the question mark avatar's dot IS the Approve button's dot; the button compresses like a real object under the press and becomes the next scene. It enters and leaves by transforming, never by sliding in as a card.
- Shared drawings go into studio/filmui.js so all films agree, but each film stages them differently. The plain ui.js components are only for a full-app shot, if any.
- Test: put the still beside an avatar still from the same film; they must look drawn by the same hand.

## 7. Five different films (owner repeated this)
Each has its own look, not just its own story:
1 The clipboard: COLLAGE. Stickers, sheets, stamped words piling up; hard cuts.
2 One sentence: CLEAN POSTER CHAIN. One thing becomes the next. (Done; no other film may look like this.)
3 2:47: NIGHT. Almost all black; the orange light is the only lamp, shapes revealed by it, long shadows, slow and tense; the sunrise floods the screen white.
4 The team: GIANT TYPE AND RHYTHM. Letters are the set; avatars wreck and rebuild them on the beat; ends by flipping to dark mode.
5 I'm a bug: TINY ACTOR, TALL STAGE. One continuous vertical world in black and white, orange means danger.

## 8. Verdict so far
Owner on film2c and film4: "unbelievably amazing". That interface treatment, the physical fix and the wall of devices are the bar. Match that quality; keep your own look.
