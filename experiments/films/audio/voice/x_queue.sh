#!/bin/bash
cd /tmp/claude-0/s/971888050800/scratchpad/films/audio
export OMP_WAIT_POLICY=PASSIVE KMP_BLOCKTIME=0 GOMP_SPINCOUNT=0 OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
voice/ar_queue.sh q1_4
for try in 1 2 3 4 5 6; do
  left=$(python3 -c "import json,os; print(sum(not os.path.exists(j['out']) for j in json.load(open('voice/qx_en.json'))))")
  [ "$left" = "0" ] && break
  nice -n -10 .venv_cb/bin/python voice/cb_worker.py voice/qx_en.json >> voice/qx_en.log 2>&1; sleep 15
done
voice/ar_queue.sh q3_x q3_2
