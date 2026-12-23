#!/bin/bash
cd /tmp/claude-0/s/971888050800/scratchpad/films/audio
export OMP_WAIT_POLICY=PASSIVE KMP_BLOCKTIME=0 GOMP_SPINCOUNT=0 OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
for q in q1b q3 q5 q6 q7 q8 q9; do [ -f voice/$q.json ] && nice -n -10 .venv_cb/bin/python voice/cb_worker.py voice/$q.json >> voice/$q.log 2>&1; done
