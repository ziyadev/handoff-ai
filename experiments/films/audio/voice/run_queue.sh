#!/bin/bash
cd /tmp/claude-0/s/971888050800/scratchpad/films/audio
for q in q1b q3 q5 q6 q7 q8; do [ -f voice/$q.json ] && .venv_cb/bin/python voice/cb_worker.py voice/$q.json >> voice/$q.log 2>&1; done
