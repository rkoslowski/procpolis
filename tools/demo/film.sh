#!/usr/bin/env bash
# Builds the demo page with the recording of the demo VM and films it (web/src/ui/film.ts): build/demo-film/procpolis.mp4, and a
# smaller one for a phone. Runs on the host, which needs ffmpeg with x264. The browser runs in the box, a few at a time: each one
# films other scenes.
set -euo pipefail
cd "$(dirname "$0")/../.."
in_box=tools/dev/in-box
recording=build/demo-vm/demo.ppr.gz
out=build/demo-film
[[ -e $recording ]] || { echo "No recording yet, see: just demo-record" >&2; exit 1; }

VITE_RECORDING=demo.ppr.gz $in_box pnpm --dir web exec vite build --base ./ --outDir ../build/demo-site --emptyOutDir
cp "$recording" build/demo-site/
rm -rf "$out/pictures"
mkdir -p "$out"
films=()
for scenes in 0,1 2,3 4,7 5,6; do
    $in_box node tools/demo/film.mjs build/demo-site "$out/pictures" --rate 60 --fine --scenes "$scenes" < /dev/null &
    films+=($!)
done
for film in "${films[@]}"; do
    wait "$film"
done
ffmpeg -hide_banner -loglevel error -y -framerate 60 -pattern_type glob -i "$out/pictures/*.jpg" \
    -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -movflags +faststart "$out/procpolis.mp4" \
    -r 30 -vf scale=1280:-2 -c:v libx264 -preset slow -crf 28 -pix_fmt yuv420p -movflags +faststart "$out/procpolis-small.mp4"
rm -r "$out/pictures"
ls -lh "$out"/*.mp4
