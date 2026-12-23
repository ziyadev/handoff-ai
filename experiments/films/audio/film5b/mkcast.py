import json, os
from lines import *
J = []
for k in (0, 1):
    for v in ("am_puck", "bm_fable", "am_fenrir"):
        os.makedirs(f"{R}film5b/takes/{v}", exist_ok=True)
        J += jobs(v, "afi", [k])
json.dump(J, open("q_cast.json", "w"), indent=1); print(len(J))
