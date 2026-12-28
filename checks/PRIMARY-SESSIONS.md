# ORB-080 / ORB-103 — Unique primary conversation (local acceptance)

The authoritative SQLite registry is keyed by `(nodeId, canonical root, immutable botId)`; a random stable primary ID is also the sessionId on receiving tasks and explicitly directed user tasks. Owner-only inspection. Aliases canonicalize locally; remote/unverified projects do not receive a fabricated primary. No new remote access or provider account is required. Old IndexedDB records and old task/session rows are not promoted or merged. A message without verified route remains manual, with no implicit migration to an executable primary. Existing verified pending messages only enter primary when claimed; existing completed historical receipts are untouched.

- Real CLI + detached daemon fake OpenCode executable: one primary per Bot/root; rename and canonical alias preserve ID; sibling root and Bot isolated; provider continuation selects last same-engine completed primary task, never a different task session; wrong Bot/root/unknown registry rejected; no credential can inspect owner primary history. An explicit busy CLI primary run executes first, two peer requests wait in FIFO and execute in that same primary ID, with real durable source/receiver task linkage and reports; restart preserves primary and does not repeat executions.
- Real Linux Electron: create two Bots, new Bot selects its main, incoming message shows sender and content in receiver main together with receipt, no delete action; + opens isolated task with no incoming messages. Fixture writes a v2.0.14-style historical IndexedDB row, reloads, verifies one primary, original record unchanged, old history not imported. Daemon fixture closes all Electron processes during main execution, reopens and verifies exactly one reply/launch with same primary ID. No-fold sidebar fixture checks primary first, task rows, native keyboard navigation and dark/light/minimum window queue geometry; existing team, composer, memory fixtures remain separate regressions.

- Catalog startup/import does not rewrite historical IndexedDB rows. Subsequent explicit local identity changes update only known changed fields on the stored member and historical profile, without adopting new engine/model/provider context or persisting unrelated in-memory defaults. A same-ID SSH history remains untouched, and collaborative roles/preferences remain assignment-specific. The dedicated Electron fixture verifies exact records through reload before and after a local edit. It cannot recover metadata already overwritten by a prior build.

```sh
npm test
npm run build
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/inbox-desktop.cjs
xvfb-run -a node checks/daemon-desktop.cjs
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/sidebar-desktop.cjs
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/team.cjs
xvfb-run -a node checks/composer-desktop.cjs
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/memory-desktop.cjs
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/member-identity-desktop.cjs
```

Linux headless uses Electron flags `--headless --ozone-platform=headless`, plus `--ozone-override-screen-size=1600,1000` for the sidebar fixture; the Node fixtures use `UWA_HEADLESS=1`. Fixture engines are deterministic local executables, not actual paid models. See [REMOTE-PRIMARY.md](REMOTE-PRIMARY.md) for verified owner-pinned SSH CLI primary capability; remote GUI synchronization and cross-node automatic messages remain unsupported. Existing SSH desktop task pathways are independent. Physical macOS/Windows, real model/provider resume, clear/archive policy, and cross-device synchronization still need acceptance.

## Recorded result

Linux cloud checkout: complete `npm test` passed 31/31, Vite build passed, real Electron inbox fixture passed in all three screenshot viewports (1360×880 light/dark, 920×600 light), actual complete Electron process restart/one replay passed, composer/queue, team, memory and no-fold sidebar fixtures passed. `UWA_PINNED_GUI=1 UWA_HEADLESS=1 bash checks/remote-ssh-ci.sh` passed using two isolated real loopback SSH listeners (node/root/base isolation and pinned remote task/delegation/cancel). The SSH fixture does not establish remote primary support; remote physical nodes and allocation of a real remote PTY are still outside this acceptance. Screenshots contain only deterministic fixture content, not private project data.
