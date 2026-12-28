# AGENTS.md

memos-lite: a single-user clone of memos' UI. The `lite` branch shares nothing with the
memos branches in this repository; never merge between them. `UPSTREAM.md` records the last
memos commit checked and how to sync from there.

## Layout

- `server/` — Rust. `server.rs` the hyper listener, `app.rs` routes, `pages/` GET handlers (full pages and HTML fragments
  under `/f/`), `actions.rs` POST handlers, `api.rs` JSON API, `files.rs` attachments,
  `db/` SQLite (schema in `db/schema.rs`, append-only migrations; writes go through
  `Db::tx`), `query.rs` the search
  syntax, `content.rs` stored-HTML handling, `views.rs` view models, `templates/` Askama.
- `client/` — TypeScript, no framework. `src/boot.ts` is the only script every page loads;
  everything else is a lazy chunk (`src/editor/`, `src/reactions.ts`). `src/memos/` holds
  files adapted from memos' `web/src/lib`. `build.mjs` builds into `dist/`.

## Rules

- `src/nav.ts` opens app links and search forms in place: it fetches the page, swaps `#root`
  and the popup templates, and fires `memos:page`. A page chunk exports
  `default (signal: AbortSignal)`, which runs on every visit; listeners on `document` or
  `window` take that `signal`. Use `go()` and `reload()` from `lib/dom.ts`, not `location`.
- Markup comes only from the server templates. The client fetches HTML fragments and swaps
  them in; it never builds cards.
- A memo's stored HTML is what memos' editor renders read-only in the browser
  (`client/src/editor/render.ts`). The server only sanitizes it (`content::sanitize`) and
  reads facts back out of it (`content::derive`). Memos created through the API get
  `content::fallback_html` until a browser renders them again.
- No backward compatibility unless memos has it for the same change: no backfills of stored data, fallbacks for old
  formats or aliases for old names. A schema change still appends the `CREATE` or `ALTER` that lets an existing
  database open. Call out every breaking change in the commit message and in the summary to the user.
- Match memos' DOM and class strings exactly; copy them from memos' source or a captured
  page rather than writing new styles. Tailwind scans `server/templates`, `server/src` and
  `client/src`, so class names must appear there literally.
- Strings come from memos' locales in `client/locales/`. Use `c.t.s("key")` in templates,
  `t("key")` in client code; `server/build.rs` fails the build on a key missing from
  `en.json`.
- The key in `t("key")` must be a literal: `server/build.rs` finds client keys by reading the source. A string with
  `{{name}}` in it takes `c.t.named("key", name)` in templates.
- Any string literal naming a Lucide icon is added to the sprite; names built at runtime go
  in `client/icons.txt`.
- Keep `boot.ts` and its chunks under 10 KB gzipped, `app.css` under 25 KB and the first page under 30 KB
  (`client/scripts/size-check.mjs`). Styles only a lazy chunk uses go with it: `lazySources` in `build.mjs`
  builds the classes found only in the files listed there, and the chunk adopts them with `adoptStyles`.

## Checks

```sh
cd server && cargo test && cargo clippy
cd client && npx tsc --noEmit && node build.mjs && npx playwright test
```
