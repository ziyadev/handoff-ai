#!/bin/bash
# finish.sh FILM NAME: waits for the picture, checks it, mixes, muxes, makes a sheet
S=/tmp/claude-0/s/971888050800/scratchpad/films; f=$1; n=$2; cd $S/audio
until [ -s $S/$f/silent.mp4 ] && [ "$(ffprobe -v error -show_entries format=duration -of csv=p=0 $S/$f/silent.mp4 2>/dev/null)" = "52.800000" ]; do sleep 5; done
.venv/bin/python mix_film.py --music-dir team_$f --cues ../$f/cues.json --out ../$f/mix.wav > ../$f/mix.log 2>&1 </dev/null &
ffmpeg -v error -y -i ../$f/silent.mp4 -vf "fps=1.6,scale=480:-1,tile=8x11" -frames:v 1 $S/../shots/f_$f.png </dev/null &
(cd $S/studio; node cli.js check ../$f/silent.mp4 </dev/null > ../$f/check.json 2>&1) & wait
.venv/bin/python analyze.py ../$f/mix.wav | head -2
ffmpeg -v error -y -i ../$f/silent.mp4 -i ../$f/mix.wav -c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart $S/deliver/$n.mp4 </dev/null
ffprobe -v error -show_entries stream=codec_name,duration,width,r_frame_rate -of csv $S/deliver/$n.mp4; ls -la $S/deliver/$n.mp4
tr -d ' \n' < ../$f/check.json | head -c 1800
