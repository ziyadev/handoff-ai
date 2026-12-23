import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import assemble as A, build as B
D = "voice/takes/f5_bm_george"
B.EXTRA_SAY[5] = {}
PLAN = [
 dict(id="a", start=1.3, take="a_cb_1.wav", gaps={"i'm": 0.45}),
 dict(id="b", start=3.6, take="b_cb_1.wav", gaps={"three": 0.45}),
 dict(id="c", start=7.25, take="c_cb_1.wav", gaps={"quiet": 0.6}),
 dict(id="d", start=10.0, take="d_cb_1.wav", gaps={"they": 0.4, "we": 0.22}),
 dict(id="e", start=14.8, take="e_cb_0.wav"),
 dict(id="f", start=17.6, take="f_cb_1.wav"),
 dict(id="g", start=21.7, take="g_cb_0.wav"),
 dict(id="h", start=23.0, take="h_cb_1.wav"),
 dict(id="i", start=26.5, take="i_cb_1.wav", gaps={"that's": 0.6}),
 dict(id="j", start=29.5, take="j_cb_0.wav", gaps={"nobody": 0.45}),
 dict(id="k", start=34.6, take="k_cb_0.wav"),
 dict(id="l", start=37.2, take="l_cb_1.wav"),
 dict(id="m", start=40.2, take="m_cb_0.wav", gaps={"why": 0.35}),
 dict(id="z", start=45.0, take="z_cb_1.wav", dir="voice/takes/f5_z", chain="calm", gaps={"bugs": 0.45}),
]
if __name__ == "__main__":
    for p in PLAN:
        for a in sys.argv[1:]:
            k, v = a.split("=")
            if p.get("key", p["id"]) == k:
                p["take"] = v
    A.assemble(5, PLAN, D, "comic", 49.33)
