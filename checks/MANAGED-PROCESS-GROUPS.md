# Managed Linux process-group evidence (maintenance admission only)

Maintenance status distinguishes application records from observed subprocess
lifetime. A completed task, callback, cancellation, provider reply or successful
verification exit code does not prove that its subprocess group disappeared.

## Tracked current-runtime launches

- The real detached Linux provider launcher (the first maintenance candidate).
- The actual local OpenCode `--version` command used by explicit-effort runs.
- The owner-approved local delegation verification command.
- The actual resident remote worker verification command, bound to its exact
  reserved worker job and completed child task.

An admission lease is committed before spawning. The observed leader PID,
start ticks, boot identity, UID and PID namespace are retained. A genuine
Node child close is recorded separately; lack of identity/close evidence is
not repaired by an elapsed timeout or logical completion. A no-PID asynchronous
spawn error plus actual close is the only no-child proof. Known boot/namespace
mismatches, unknown process-group observations, interrupted writes, and live
group observations remain blockers. Legacy sessions cannot retroactively acquire
this evidence.

The explicit current-runtime owner operation `maintenance.providerGroupRecheck`
requires exact authenticated node/runtime scope. It only rechecks a bounded
batch of known-closed groups with recorded identity, conservatively observes
group absence, and never terminates a process. The existing signed channel and
desktop owner confirmation remain mandatory. Local CLI:
`uwa maintenance provider-recheck --node NODE --runtime SHA256`.
A persisted blocker survives daemon restart and prevents maintenance sealing
until observed absence is committed. This is not a general process manager.

## Deliberate exclusions

A descendant can leave the original process group. Other local system/user
processes, new sessions, previously launched groups, Git/SSH helper commands,
arbitrary independent work, non-Linux platforms and OS-wide quiescence are not
established by this evidence. No automatic runtime replacement, restart of a
remote host, OS-wide safe shutdown, or activation of a staged runtime follows
from a clear count. The service still reports `quiescenceVerified: false` and
`upgradeSupported: false`.

## Regression gates

- `node --test checks/provider-groups.test.cjs` runs actual Linux child
  processes under a disposable subreaper, including successful/cancelled
  version probes, no-PID spawn error, actual provider group lifetime, owner
  delegation checks and resident worker verification. It verifies that
  logical cancellation never starts the provider after a cancelled probe,
  group blockers are durable, and only exact real absence permits recheck.
- `UWA_MAINTENANCE_FENCE=1 bash checks/scoped-peer-ssh-ci.sh` adds genuine
  two-listener SSH coverage, authenticated owner rechecks, actual installed
  probe and remote-worker verification, daemon restart and existing peer
  receipt/identity regressions. Fixtures use their own fresh keys and state.
- The existing maintenance Electron scenario exercises decline, confirmation
  while a group remains live, actual disappearance and subsequent owner
  recheck. It checks the real backend and signed channel rather than a
  manufactured UI response.

Evidence is scoped to these observed groups, not provider correctness,
account/model compatibility, arbitrary commands or an entire operating system.
