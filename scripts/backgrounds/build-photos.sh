#!/usr/bin/env bash
# Builds the reduced photos bundled with the app from the originals listed in ATTRIBUTIONS.md.
# usage: scripts/backgrounds/build-photos.sh DIR_WITH_ORIGINALS
set -euo pipefail
originals="$1"
cd "$(dirname "$0")/../../public/wallpapers"
sha256sum --check --quiet <(sed "s|  |  $originals/|" ../../scripts/backgrounds/photos.sha256)
for id in matterhorn dunes milky-way misty-peak snowy-range fjord cosmic-cliffs; do
	magick "$originals/$id.jpg" -auto-orient -resize '3840x3840>' -strip -quality 82 "photo-$id.webp"
done
