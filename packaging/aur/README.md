# AUR package draft

`waylo-bin` repackages the AppImage from a GitHub Release. Status: draft, untested.

1. Publish a release (tag `v*`, the workflow creates a draft; publish it).
2. In `PKGBUILD` set `pkgver`, then run `updpkgsums` and `makepkg -si` on Arch to test.
3. Add an icon (`Icon=waylo` needs `/usr/share/icons/hicolor/256x256/apps/waylo.png`). Not packaged yet.
4. Publish to the AUR from an AUR account (`git push` to `ssh://aur@aur.archlinux.org/waylo-bin.git`).

The release must be public for `makepkg` to download it.
