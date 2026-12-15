# Stoat compatibility baseline — DawnChat web client

Upstream repo: https://github.com/stoatchat/for-web

- Fork point / last fully ported commit: `6425e83f54d6a87c10d023b696dc8d74a51621dc` (2026-09-24)
- Port target as of 2026-12-14: upstream `main` (2026-12-13)
- Port status: IN PROGRESS — feature clusters being ported by wave agents

Note: this client consumes the vendored stoat.js at packages/stoat.js, which was
rewritten for DawnChat's key-based permission wire format (no bitfields).

When finishing a port batch, update "last fully ported commit" and record
intentionally skipped commits with the reason.
