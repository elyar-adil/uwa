# Published Preview26–28 runtime catalogue evidence

Only official **published** Uwa release asset URLs and tag refs are used:

- [Preview26 / 2.0.25](https://github.com/elyar-adil/uwa/releases/tag/v2.0.25-preview.26)
- [Preview27 / 2.0.26](https://github.com/elyar-adil/uwa/releases/tag/v2.0.26-preview.27)
- [Preview28 / 2.0.27](https://github.com/elyar-adil/uwa/releases/tag/v2.0.27-preview.28)

The three tag refs were independently observed with `git ls-remote --tags`.
All nine actual published installers (three versions × macOS ARM64 ZIP,
Linux x64 DEB, Windows x64 NSIS) and the three published SHA256SUMS manifests
were downloaded into isolated storage. Each archive's outer SHA256 and size
matched the official release metadata and published checksum manifest.

Only the sixteen expected sidecar files were read from each archive. The ZIP
central directory and DEB data tar were read as data; the NSIS archive was
read with official 7-Zip without executing the installer. All **144/144**
actual files matched their exact tagged Git blobs, without line ending
conversion. The literal historical READS + MUTATIONS arrays were parsed as
data from the actual sidecar, not executed or inferred from current code.

| Release | Exact runtime identity | Raw bytes | Signed v1 capabilities |
|---|---|---:|---:|
| Preview26 | `408511aad8cd1e2317ce06cc3b991019fd94be3f526a479c398c50c68e7d0fc2` | 406374 | 29 |
| Preview27 | same | 406374 | 29 |
| Preview28 | `af6e2396e4d12c164b88fd8483c72fc6baa751dc0b35623b12430a34a4cc5c8c` | 526966 | 31 |

The shared Preview26/27 runtime cannot identify which desktop release was
originally installed; recommend Preview27 as the newest byte-identical
matching client, retaining both matching release identities. Preview28
exceeds the existing 400 KiB generic discovery ceiling; only its locally
fixed exact byte-size vector and exact content hashes may use the existing
bounded 1 MiB exact-read mechanism. No generic ceiling is increased.
Wrong-sized, same-sized wrong-hash, unknown, tampered or mismatched oversized
bytes do not yield an authenticated application channel. A successful
unauthenticated byte hint still requires the complete independently pinned
historical signed proof, exact capability list and selected workspace
before a matching official link appears.

Reproduce archive evidence locally with
`python checks/preview26-28-release-runtime.py --assets-dir DIR --7zip /path/7zz`
after obtaining all official archives/checksum files and the exact three Git
objects recorded in `preview26-28-runtime-proof.json`.
The disposable historical SSH and Electron regression executes the tagged
source-equivalent runtimes on fixture accounts (not downloaded installers
or a user's machine). The operation remains read-only: no active runtime
replacement, sealing, restart, installation, automatic upgrade, or OS-wide
quiescence claim follows from the catalogue match.
