#!/bin/bash
# runs the given job lists in order; a list is repeated (the worker skips finished takes) until all of its outputs exist
cd /tmp/claude-0/s/971888050800/scratchpad/films/audio
export OMP_WAIT_POLICY=PASSIVE KMP_BLOCKTIME=0 GOMP_SPINCOUNT=0 OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
for q in "$@"; do
  for try in 1 2 3 4 5 6 7 8; do
    left=$(python3 -c "import json,os,sys; print(sum(not os.path.exists(j['out']) for j in json.load(open('voice/ar/$q.json'))))")
    [ "$left" = "0" ] && break
    nice -n -10 .venv_cb/bin/python voice/ar_worker.py voice/ar/$q.json >> voice/ar/$q.log 2>&1
    sleep 20
  done
done
