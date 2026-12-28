# Syncing from memos

| | Commit | Date |
| --- | --- | --- |
| Last checked | `d1603176` | 2026-12-28 |

Every commit on [usememos/memos](https://github.com/usememos/memos) `main` up to this one has been
ported or deliberately skipped. `lite` shares no history with memos, so this file is the only record.

## Not ported

lite has no counterpart for these, so skip commits that only touch them:

- spaces, explore, inbox, mentions
- users, sign-in, webhooks, email
- AI, MCP
- map and location
- import and export, share links and images
- offline mode
- link previews, math, Mermaid
- the audio player dialog, About page and welcome guide
- MySQL and PostgreSQL

## Sync

1. Fetch, adding the remote first if `git remote` does not list it:

   ```sh
   git remote add upstream https://github.com/usememos/memos.git
   git config remote.upstream.tagOpt --no-tags
   git fetch --filter=blob:none upstream main
   ```

2. List what is new, and sort each commit into port or skip:

   ```sh
   git log --reverse --format='%h %cs %s' d1603176..upstream/main
   ```

3. Port the end state, not each commit: later commits often rework earlier ones. Unpack both versions of `web/`
   outside the repository and compare them:

   ```sh
   up=$(mktemp -d) && mkdir "$up/old" "$up/new"
   git archive d1603176 web | tar -x -C "$up/old"
   git archive upstream/main web | tar -x -C "$up/new"
   diff -rq "$up/old" "$up/new"
   ```

4. Port in this order, one commit per area:

   | memos | lite |
   | --- | --- |
   | `@usememos/*`, `@pierre/highlights`, `dompurify` in `web/package.json` | `client/package.json`, same versions; then `npm install` |
   | `web/src/locales/*.json` | `client/locales/`, copied unchanged |
   | `web/src/lib`, `web/src/utils` | `client/src/memos/`, keeping lite's omissions |
   | `web/src/components`, `web/src/pages` | `server/templates/`, `server/src/pages/`, `server/src/views.rs`, `client/src/` |
   | `markdown/` | `server/src/content.rs` |
   | `filter/` | `server/src/query.rs`, which has its own syntax |
   | `server/`, `store/`, `core/`, `internal/` | `server/src/` |
   | `store/migration/sqlite` | `server/src/db/schema.rs`, only for data lite stores |

   `grep -rn "memos'" server/src client/src` finds code that names the memos component or function it follows.

5. Run the checks in `AGENTS.md` and `client/scripts/size-check.mjs`.

6. Set the commit and date in the table above and the commit in the commands to the new `upstream/main`, and add
   anything newly skipped to the list. Do this even when nothing was ported.

7. Tell the user what was ported, what was skipped and why, and every breaking change.
