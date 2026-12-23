import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import assemble as A
D = "voice/takes/f3_am_onyx"
PLAN = [
 dict(id="a", take="a_cb_0.wav", key="a1", part=0, start=1.5),
 dict(id="a", take="a_cb_0.wav", key="a2", part=1, start=3.3),
 dict(id="b", take="b_cb_0.wav", start=7.0),
 dict(id="c", take="c_cb_0.wav", start=9.6, gaps={"nobody": 0.65}),
 dict(id="d", take="d_cb_2.wav", start=12.2),
 dict(id="e", take="e_cb_0.wav", start=16.2),
 dict(id="f", take="f_cb_0.wav", key="f1", part=0, start=21.5),
 dict(id="f", take="f_cb_0.wav", key="f2", part=1, start=23.5),
 dict(id="g", take="g_cb_3.wav", start=26.2),
 dict(id="h", take="h_cb_3.wav", key="h1", part=0, start=29.0),
 dict(id="h", take="h_cb_3.wav", key="h2", part=1, start=30.7),
 dict(id="i", take="i_cb_1.wav", end=34.7, gaps={"everything": 0.45}),
 dict(id="j", take="j_cb_0.wav", start=37.2),
 dict(id="k", take="k_cb_1.wav", start=40.6, gaps={"coffee": 0.6, "one": 0.65, "one#2": 0.5}),
 dict(id="l", take="l_cb_1.wav", start=48.0, gaps={"you": 0.5}),
 dict(id="m", take="m_cb_0.wav", start=53.05),
]
if __name__ == "__main__":
    for p in PLAN:
        for a in sys.argv[1:]:
            k, v = a.split("=")
            if p.get("key", p["id"]) == k:
                p["take"] = v
    A.assemble(3, PLAN, D, "close", 58.0)
