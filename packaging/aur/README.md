# AUR package draft

`waylo-bin` repackages the AppImage from a GitHub Release. Status: ready to publish after the first public release (v0.1.0), untested on a real Arch system.

1. Publish a release (tag `v*`, the workflow creates a draft; publish it).
2. In `PKGBUILD` set `pkgver`, then run `updpkgsums` and `makepkg -si` on Arch to test.
3. The icon is downloaded from the tagged source (`icons/icons/png/256x256.png`).
4. Publish to the AUR from an AUR account (`git push` to `ssh://aur@aur.archlinux.org/waylo-bin.git`).

The release must be public for `makepkg` to download it.
