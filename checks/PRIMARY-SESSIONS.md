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

## OpenCode provider identity conflict (matching runtime)

A confirmed Stop still preserves the current established OpenCode provider
session ID, including an early cancellation before a new JSON event. The
managed primary/task runner directly resumes that ID after daemon restart;
no renderer-supplied replacement is accepted. The actual OpenCode CLI adapter
reads its top-level `sessionID` rather than the Codex/Claude field names.
Once the managed OpenCode run has a valid provider identity, a contradictory
session report is not a new continuation: Uwa records a bounded conflict
marker, revokes the task credential, suppresses the contradictory identity
and subsequent output, and requests termination of its actual CLI child.
Only a terminal callback records the execution as unknown; the previous ID
remains unchanged, and pending user/peer queue admission stays blocked.
A dead runner with an already persisted conflict does not automatically
close as a retryable failed turn. Deferred terminal receipts recover the
same unknown without repeated execution. A direct local owner may explicitly
reconcile the unknown record using the existing scoped acknowledgement;
remote unknown execution remains blocked rather than claiming recovery.

Validation: the pre-fix managed daemon incorrectly completed an actual
fixture continuation that reported a different `sessionID`. The corrected
`checks/service.test.cjs` regression runs real detached daemon processes and
an isolated deterministic OpenCode-shaped executable (not a model account).
It waits for real child exit, checks the original provider ID and absence of
wrong ID/output, verifies credential/runner revocation, exact-key replay and
blocked new local and remote admission, then checks explicit local owner
reconciliation and preserves all existing confirmed-Stop, early-Stop,
engine-change and daemon-restart tests. `checks/daemon-recovery.test.cjs`
checks actual isolated runner exit and a deferred terminal event rollback
with the conflict marker durable. `test.js` verifies the OpenCode event field
boundary. This does not establish that real OpenCode versions always emit
session IDs or support live steer, does not change other provider contracts,
and does not use real provider accounts, physical remote nodes or native
macOS/Windows. The remote runtime fingerprint changes; older released
clients/servers must preserve their exact matching runtime. No automatic
upgrade or implicit old-runtime replacement is enabled by this change.

The real dual OpenSSH signed-owner channel fixture also admits the actual
remote queued CLI continuation with the previously established provider ID,
queues another message while the CLI is held, emits a contradictory provider
session, and confirms the exact remote queue entry and task become unknown.
The original ID is retained, the actual child exits, the task credential is
revoked, the later message stays pending and cannot be resumed, and exact-key
read/reconciliation does not launch the original again. Run with
`UWA_SERVER_GUI=0 bash checks/server-ssh-ci.sh`; this fixture uses only
synthetic provider output in disposable local SSH accounts. The separate full
Electron fixture exposed an existing queue Delete dialog/refresh timing
failure; this provider-only candidate does not change or waive that GUI gate.

The integrated renderer candidate additionally addresses the independently
reproduced owner-confirmation/quiet-read contention without changing the
provider runtime contract: an accepted edit/delete awaits the existing
signed read, then rechecks the exact original queue revision, visible
entry, pin, workspace and modal scope before preparing a mutation. It never
reinterprets an accepted older revision or retries a rejected/unknown
mutation. The combined SSH/Electron fixture retains the previous known
failure evidence and verifies actual native owner confirmation while a
signed read is held, exact mutation count and stale competing-owner
rejection, alongside the provider conflict and drag controls.

### Explicit remote owner closure of a terminated identity conflict

Matching current Server owner channels alone expose a bounded conflict-close
operation and separate receipt read. The candidate row must be the exact
remote primary, Bot, node, canonical Git binding, queue revision, immutable
queue ID/task ID and persisted terminal event sequence, with the provider
conflict marker, original valid provider ID, unknown terminal callback, no
live task credential/runner, and its conflict pause. Normal unknown/stale
heartbeat, independent tasks, active execution and stale/wrong scope do not
qualify. An explicit owner acknowledgement affirms they have independently
checked external effects; Uwa does not certify or erase them. The original
unknown terminal event, provider ID, admission key, body and task remain.
The record closes as failed bookkeeping, with a separate owner reconciliation
event and an authenticated fixed history label “original result unknown”.
The queue remains paused; subsequent work requires another explicit Resume
and starts a new provider context, not an implicit restoration or replay.

The new close and receipt are exact signed CAS operations with bodyless
persisted receipt. Wrong/stale owner requests fail closed, unknown transport
retains the same intent, no replay or substitute key. The desktop waits for
an in-flight read, rechecks the original scope/revision/pin and terminal
evidence, shows an explicit owner confirmation with execution ID, preserves
unconfirmed intent across renderer reload, and only enables Resume after
same-key receipt confirmation. These are source-only matching runtime
changes, not automatic remote runtime upgrade or physical process isolation.
No paid provider or actual user host/account was used. The tests use a
synthetic executor which honors the exact current owner message and visibly
records provider session argv; history context must not be mistaken for a new
command by the fixture.

The administrative closure is also recognized by the existing application
idle maintenance blocker only when all three exact durable records agree:
bodyless closure receipt matching the same queue/task scope, original done
unknown conflict event at its exact sequence, and a later owner
reconciliation audit event. Missing receipt, missing original terminal or
missing audit each retain the final-event blocker. This does not fabricate a
second provider done event or treat a normal unknown as terminal. The
history label uses a bounded primary-key lookup of already-paged tasks,
not repeated scans of provider/tool payloads; only the closure transaction
writes its fixed marker. A matching signed owner may subsequently perform
ordinary explicit idle seal/read/release after all later work ends, with
quiescenceVerified and upgradeSupported still false.
