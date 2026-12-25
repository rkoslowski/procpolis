#!/usr/bin/env bash
# Builds the demo website with a recording: build/demo-site. It works in any folder of a web server.
#   tools/demo/site.sh RECORDING.ppr.gz
set -euo pipefail
cd "$(dirname "$0")/../.."
recording=${1:?usage: site.sh RECORDING.ppr.gz}
[[ -e $recording ]] || { echo "There is no $recording. To make one: just demo-record" >&2; exit 1; }

VITE_RECORDING=demo.ppr.gz tools/dev/in-box pnpm --dir web exec vite build --base ./ --outDir ../build/demo-site --emptyOutDir
install -m 0644 "$recording" build/demo-site/demo.ppr.gz
install -m 0644 docs/images/city.jpg build/demo-site/preview.jpg
