import json, sys
R = "/tmp/claude-0/s/971888050800/scratchpad/films/audio/"
LINES = {
 "a": "Hi! I'm a bug!",
 "b": "I live in your checkout button. Three weeks, rent free!",
 "c": "Everybody's seen me! They all say, we should really look at that.",
 "d": "Ha! I love that sentence!",
 "e": "Then somebody types one line into Handoff. One!",
 "f": "Whoa, whoa, a magnifying glass! Is that a wrench?!",
 "g": "Okay, okay, small screens! I'll hide on the small screens. Nobody checks small screens.",
 "h": "They check all the screens! All of them! Twice!",
 "i": "They didn't even have a meeting!",
 "j": "Why is there a boat?!",
 "k": "Wait. You can build more of them?!",
 "z": "Handoff A I. Bugs hate it.",
}
PAR = [(0.85, 0.3, 0.8), (1.0, 0.3, 0.9), (0.75, 0.4, 0.8), (1.1, 0.25, 0.9), (0.95, 0.35, 0.85), (1.2, 0.3, 0.8)]
def jobs(voice, ids, takes, style="energetic"):
    out = []
    for k in takes:
        for i in ids:
            ex, cfg, temp = PAR[k % len(PAR)]
            if i in "hijk": ex += 0.15   # panic
            out.append(dict(out=f"{R}film5b/takes/{voice}/{i}_{k}.wav", text=LINES[i], ref=f"{R}voice/refs/{voice}_{style}.wav", ex=round(ex, 2), cfg=cfg, temp=temp, seed=5200 + 31 * k + ord(i)))
    return out
ALT = {"c": ["Everybody has seen me! They all say, we should really look at that.", "Everyone has seen me! They all say, we should really look at that."],
       "k": ["Wait, wait. You can build more of them?!", "Wait! You can build more of them?!"]}
