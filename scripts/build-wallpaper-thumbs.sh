#!/usr/bin/env bash
# Regenerates the small picker tiles for bundled wallpapers. Renders always use the originals.
set -euo pipefail
cd "$(dirname "$0")/../public/wallpapers"
mkdir -p thumbs
for source in *.jpg *.webp; do
	[ -e "$source" ] || continue
	# Photos are shown in wider tiles than textures.
	case "$source" in
	photo-*) size=320x200 ;;
	*) size=192x120 ;;
	esac
	magick "$source" -auto-orient -thumbnail "${size}^" -gravity center -extent "$size" -quality 82 "thumbs/${source%.*}.webp"
done
