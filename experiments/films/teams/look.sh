#!/bin/bash
# look.sh film t1,t2,... out.png [cols] : a sheet of stills, in time order
D=/tmp/claude-0/s/971888050800/scratchpad/films; rm -rf $D/$1/stills; cd $D/studio && node cli.js still ../$1/film.js $2 --scale 0.5 --nomb 2>&1 | grep -iE "error|undefined|fail|not " ; cd ../$1/stills && ffmpeg -v error -y -pattern_type glob -i '*.png' -vf "scale=640:-1,tile=${4:-3}x$(( ( $(ls | wc -l) + ${4:-3} - 1 ) / ${4:-3} )):padding=6:color=blue" -frames:v 1 $3
