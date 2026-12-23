import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import assemble as A
D = "voice/takes/f1_af_bella"
PLAN = [
 dict(id="a", start=0.55),
 dict(id="b", start=2.55),
 dict(id="c", start=5.2, pauses=[0.34, 0.26, None]),
 dict(id="d", start=10.5),
 dict(id="e", start=15.1, pauses=[0.45]),
 dict(id="f", key="f1", part=0, start=20.27, take="f_cb_1.wav"),
 dict(id="f", key="f2", part=1, start=21.0, take="f_cb_1.wav"),
 dict(id="g", start=25.2, pauses=[0.42]),
 dict(id="h", start=30.2, pauses=[0.38, 0.38]),
 dict(id="i", start=35.0, pauses=[0.45]),
 dict(id="j", start=38.15, take="j_cb_2.wav"),
 dict(id="k", start=41.1, take="k_cb_2.wav"),
 dict(id="l", start=42.95, take="lm_cb_1.wav", words=[0, 1]),
 dict(id="m", end=44.42, take="lm_cb_1.wav", words=[2, 3], gain_db=1.0),
 dict(id="n", start=46.65, pauses=[0.5]),
]
if __name__ == "__main__":
    A.assemble(1, PLAN, D, "warm", 53.07)
