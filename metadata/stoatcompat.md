# Stoat compatibility baseline — DawnChat web client

Upstream repo: https://github.com/stoatchat/for-web

- Fork point / last fully ported commit: `6425e83f54d6a87c10d023b696dc8d74a51621dc` (2026-09-24)
- Port target as of 2026-12-14: upstream `main` (2026-12-13)
- Port status: COMPLETE as of 2026-12-14 — voice, multi-account switching,
  notification settings + timed mutes, view-as-role, moderation UI, rich
  embeds, emoji/GIF favourites, quick-switcher, accessibility all ported.
  Integration commit 7a59c437; vendored stoat.js at 0f76edb.
- Fork extensions beyond upstream: timed mutes (muted_until), direct Gifbox
  API with legacy Tenor-compatible fallback detection

## Post-completion ports (upstream commits after the 2026-12-13 target)

- `f8a398f3` "fix: role hierarchy enforcement (#1897)" — ported 2026-12-16.
  Roles at/above the user's own highest role render locked in the role
  overview (no reorder/delete/edit, read-only permission editor); reorder
  submissions keep locked roles pinned ahead of movable ones. The upstream
  `ServerRole.canManageRole()` rank logic is permission-bitmap-independent
  and was ported verbatim into the vendored stoat.js. The bitmap-era
  "can't grant permissions you lack" gating was already keymap-adapted in
  the fork (`context.permission.has(key)`); this port only adds the
  `readOnly` gate on top. Also ported prerequisite `7af0e6a8` fragments:
  the `Notice` and `BreakingText` design components (its Development.tsx
  demo-page changes intentionally skipped — dev showcase only). Server-side
  hierarchy enforcement already exists in the Go backend (NotElevated on
  role edit/delete/reorder/permission-set, CannotGiveMissingPermissions on
  permission escalation) — no backend gap.

Note: this client consumes the vendored stoat.js at packages/stoat.js, which was
rewritten for DawnChat's key-based permission wire format (no bitfields).

When finishing a port batch, update "last fully ported commit" and record
intentionally skipped commits with the reason.
