"""The three voice-over scripts, phrase by phrase, with direction.
text = what the engine is given (punctuation steers the delivery); say = the words as scripted (for checking).
gap = pause before the phrase in seconds (edited later against the music grid). ex/cfg = Chatterbox exaggeration / cfg."""
F1 = [
 dict(id="a", say="You've got five AI agents.", text="You've got five A.I. agents.", ex=0.65, cfg=0.4, gap=0.5),
 dict(id="b", say="Which means you've got a new job.", text="Which means... you've got a new job.", ex=0.7, cfg=0.35, gap=0.25),
 dict(id="c", say="Copying. Pasting. Explaining the same bug, five times.", text="Copying. Pasting. Explaining the same bug, five times!", ex=0.85, cfg=0.3, gap=0.35),
 dict(id="d", say="You were supposed to be the engineer.", text="You were supposed to be the engineer!", ex=0.85, cfg=0.3, gap=0.4),
 dict(id="e", say="Somehow, you're the clipboard.", text="Somehow... you're the clipboard.", ex=0.6, cfg=0.4, gap=0.3),
 dict(id="f", say="So. Hand it off.", text="So. Hand it off.", ex=0.55, cfg=0.45, gap=1.6),
 dict(id="g", say="Say it once. Handoff splits it up, and puts the right agent on each piece.", text="Say it once. Handoff splits it up, and puts the right agent on each piece.", ex=0.7, cfg=0.4, gap=0.6),
 dict(id="h", say="One finds the cause. One writes the fix. One tries to break it.", text="One finds the cause. One writes the fix. One tries to break it!", ex=0.75, cfg=0.35, gap=0.45),
 dict(id="i", say="And they pass the work to each other. Not through you.", text="And they pass the work to each other. Not through you.", ex=0.7, cfg=0.4, gap=0.45),
 dict(id="j", say="When it's a real decision, you get one question.", text="When it's a real decision, you get one question.", ex=0.65, cfg=0.4, gap=0.5),
 dict(id="k", say="Not forty notifications.", text="Not forty notifications.", ex=0.8, cfg=0.35, gap=0.3),
 dict(id="l", say="Ship it?", text="Ship it?", ex=0.6, cfg=0.4, gap=0.6),
 dict(id="m", say="Ship it.", text="Ship it!", ex=0.95, cfg=0.3, gap=0.45),
 dict(id="n", say="Handoff. Stop being the clipboard.", text="Handoff. Stop being the clipboard.", ex=0.7, cfg=0.4, gap=0.8),
]
F3 = [
 dict(id="a", say="Two forty-seven, A M. Something breaks.", text="Two forty-seven, A.M. Something breaks.", ex=0.5, cfg=0.5, gap=1.0),
 dict(id="b", say="Nobody's awake.", text="Nobody's awake.", ex=0.5, cfg=0.5, gap=0.9),
 dict(id="c", say="Well. Nobody human.", text="Well... nobody human.", ex=0.65, cfg=0.4, gap=0.6),
 dict(id="d", say="Handoff sees the error, and opens a thread.", text="Handoff sees the error, and opens a thread.", ex=0.55, cfg=0.45, gap=1.0),
 dict(id="e", say="Investigator follows it back to one line, changed on Tuesday.", text="Investigator follows it back, to one line... changed on Tuesday.", ex=0.6, cfg=0.45, gap=0.7),
 dict(id="f", say="Fixer writes a patch. Reviewer sends it back.", text="Fixer writes a patch. Reviewer sends it back.", ex=0.6, cfg=0.45, gap=0.7),
 dict(id="g", say="Fixer writes a better one.", text="Fixer writes a better one.", ex=0.65, cfg=0.4, gap=0.6),
 dict(id="h", say="Four ten. The tests pass.", text="Four ten. The tests pass.", ex=0.55, cfg=0.45, gap=0.8),
 dict(id="i", say="And then, everything stops.", text="And then... everything stops.", ex=0.5, cfg=0.5, gap=0.7),
 dict(id="j", say="Because shipping is your call.", text="Because shipping, is your call.", ex=0.6, cfg=0.45, gap=2.2),
 dict(id="k", say="Seven thirty. Coffee. One message. One button.", text="Seven thirty. Coffee. One message. One button.", ex=0.7, cfg=0.4, gap=1.0),
 dict(id="l", say="Whatever broke last night, you slept through it.", text="Whatever broke last night... you slept through it.", ex=0.75, cfg=0.4, gap=0.9),
 dict(id="m", say="Handoff.", text="Handoff.", ex=0.55, cfg=0.5, gap=1.0),
]
F5 = [
 dict(id="a", say="Hi. I'm a bug.", text="Hi. I'm a bug.", ex=0.8, cfg=0.3, gap=0.6),
 dict(id="b", say="I live in the checkout button. Three weeks now.", text="I live in the checkout button. Three weeks now.", ex=0.8, cfg=0.3, gap=0.5),
 dict(id="c", say="Nice place. Quiet.", text="Nice place. Quiet.", ex=0.75, cfg=0.35, gap=0.4),
 dict(id="d", say="People have seen me. They said, we should really look at that.", text="People have seen me. They said, \"We should REALLY look at that.\"", ex=0.9, cfg=0.3, gap=0.7),
 dict(id="e", say="I love that sentence.", text="I love that sentence.", ex=0.9, cfg=0.3, gap=0.5),
 dict(id="f", say="Then this morning, somebody typed one line into Handoff.", text="Then this morning, somebody typed one line into Handoff.", ex=0.75, cfg=0.35, gap=0.9),
 dict(id="g", say="One.", text="One!", ex=0.9, cfg=0.3, gap=0.4),
 dict(id="h", say="And suddenly there's a magnifying glass.", text="And suddenly, there's a magnifying glass.", ex=0.9, cfg=0.3, gap=0.5),
 dict(id="i", say="Okay. That's a wrench.", text="Okay... that's a wrench.", ex=0.9, cfg=0.3, gap=0.8),
 dict(id="j", say="So I hid on the small screens. Nobody checks small screens.", text="So I hid on the small screens. Nobody checks small screens.", ex=0.8, cfg=0.3, gap=0.7),
 dict(id="k", say="They check small screens.", text="They check small screens.", ex=0.7, cfg=0.4, gap=1.0),
 dict(id="l", say="They didn't even have a meeting.", text="They didn't even have a meeting!", ex=1.0, cfg=0.3, gap=0.6),
 dict(id="m", say="And now there's a boat. Why is there a boat?", text="And now there's a boat. Why is there a boat?!", ex=1.0, cfg=0.3, gap=0.7),
 dict(id="z", say="Handoff. Bugs hate it.", text="Handoff. Bugs hate it.", ex=0.5, cfg=0.5, gap=1.2, voice2=True),
]
FILMS = {1: F1, 3: F3, 5: F5}

def jobs(film, voice, style, n_takes=4, engine="cb", only=None, tag=None, ex_shift=0.0):
    out = []
    for ph in FILMS[film]:
        if only and ph["id"] not in only: continue
        if ph.get("voice2"): continue
        for k in range(n_takes):
            ex = ph["ex"] + ex_shift + (0.0, 0.15, -0.1, 0.25, 0.05, 0.1)[k % 6]
            cfg = max(0.2, ph["cfg"] + (0.0, -0.05, 0.1, -0.1, 0.05, 0.0)[k % 6])
            temp = (0.8, 0.9, 0.7, 0.95, 0.85, 0.75)[k % 6]
            out.append(dict(out=f"voice/takes/f{film}_{tag or voice}/{ph['id']}_{engine}_{k}.wav", text=ph["text"], ref=f"voice/refs/{voice}_{style}.wav" if voice != "default" else None,
                            engine=engine, ex=round(ex, 2), cfg=round(cfg, 2), temp=temp, seed=100 * film + 7 * k + ord(ph["id"])))
    return out
