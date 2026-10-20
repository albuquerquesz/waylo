#!/usr/bin/env bash
# Regenerates the small picker tiles for bundled wallpapers. Renders always use the originals.
set -euo pipefail
cd "$(dirname "$0")/../public/wallpapers"
mkdir -p thumbs
for source in *.jpg *.jpeg *.png; do
	[ -e "$source" ] || continue
	magick "$source" -auto-orient -thumbnail '192x192^' -gravity center -extent 192x120 -quality 82 "thumbs/${source%.*}.webp"
done
