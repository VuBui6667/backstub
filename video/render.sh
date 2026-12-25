#!/bin/bash
# render.sh <out.mp4>   Set BROWSER to use a Chrome of your own; otherwise Remotion downloads one.
cd "$(dirname "$0")" && mkdir -p "$(dirname "$1")"
npx remotion render src/index.tsx Demo "$1.raw.mp4" --codec h264 --crf 16 ${BROWSER:+--browser-executable="$BROWSER"} || exit 1
# Colours that every player reads the same way.
ffmpeg -y -loglevel error -i "$1.raw.mp4" -vf "scale=in_range=pc:out_range=tv,format=yuv420p" -color_range tv -c:v libx264 -crf 18 -preset medium -g 60 -c:a aac -b:a 192k -movflags +faststart "$1" && rm "$1.raw.mp4"
