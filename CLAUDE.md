# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Curator's Journal is an OSRS companion PWA. It combines live hiscores with
locally-tracked quest completions to answer "what can I actually start right
now," then builds a dependency-ordered quest queue. Deployed to Cloudflare
Workers with Static Assets; third-party API calls go through the Worker.

**Read [ROADMAP.md](ROADMAP.md) before starting work.** It carries what's done,
what's next, the open questions, and the decisions whose reasoning isn't visible
in the code — including why the hiscores come from Jagex rather than Wise Old
Man, and why the cache TTL is the only freshness knob. [NOTICE.md](NOTICE.md)
covers third-party licensing, which is more load-bearing here than usual.

`.memories/` holds checkpoints: a fuller decision log including dead ends,
filed as `<date>/<time>_<slug>.md`. Plain markdown and committed, so read and
grep them directly — `summary:` and `tags:` in the frontmatter are the index.
Write new ones with `/checkpoint`. ROADMAP.md is the summary and wins if they
disagree.

## Form factors — measured on device, not assumed

There is no single target size. Three real cases, all served by one codebase:

| Case                         | Shape            | Role                                            |
| ---------------------------- | ---------------- | ----------------------------------------------- |
| Portrait iPad, docked bottom | wide + shallow   | The working side-by-side. OSRS above, us below. |
| Phone, or a narrow window    | 375px wide, tall | Companion-on-a-second-screen                    |
| Full screen                  | large            | What you get when you swap to it                |

**Landscape side-by-side does not work — don't reintroduce it.** OSRS offers
only two window sizes (fullscreen and slightly smaller), and our 375px minimum
window width doesn't fit beside either, so Stage Manager overlaps rather than
tiles. The minimum window _height_ is larger still, which also rules out sitting
in OSRS's letterbox band. Portrait with Curator's Journal docked along the bottom is
the arrangement that works.

Two consequences worth holding onto:

- **The app is swapped to, not watched.** So UI state must survive being
  backgrounded — iOS suspends and eventually kills backgrounded PWAs. Active
  panel, scroll position, current quest and current step all need to persist, or
  swapping back costs enough that the app stops getting used. This is a core
  requirement, not polish.
- **Wide-and-shallow is a first-class layout, not a degraded one.** Vertical
  space is the scarce resource in the docked case, which is the opposite of the
  narrow case. A bottom tab bar that costs 12% of the height there is a bad
  trade; tabs likely belong in a left icon strip when short and wide.

## Commands

```bash
npm run dev            # Vite + HMR, with the Worker running in workerd. /api/* works.
npm run build          # vue-tsc -b && vite build -> dist/client (assets) + dist/curators_journal (Worker)
npm run preview        # build, then serve the built output in the Workers runtime
npm run deploy         # build && wrangler deploy
npm run typecheck      # vue-tsc app + tsc tsconfig.worker.json (both must pass)
npm run lint           # eslint --fix   (lint:check = no fix)
npm run format         # prettier --write   (format:check = verify)
npm run build:icons    # rasterize public/icons/icon.svg -> PWA/iOS PNGs
npm run build:icon-set # regenerate src/lib/icons.ts from the vendored packs
npm run build:quests   # regenerate src/data/quests.json (+ quests.sources.json lock)
npm run build:diaries  # regenerate src/data/diaries.json
npm run build:guides   # regenerate public/guides/*.json from the wiki's quick guides
npm run build:bosses   # regenerate src/data/bosses.json + public/boss-detail/*.json
npm run build:items    # regenerate src/data/items.json + item-bosses.json
npm run check:drift    # have the sources moved? (-- --open-pr to regenerate and raise one)
npx wrangler d1 migrations apply curators-journal --local   # once per clone, and after a new migration
```

Tests run in **workerd**, not Node — `vitest` with
`@cloudflare/vitest-pool-workers`, configured in `vitest.config.ts`. They
live in `test/` rather than beside the code, because `tsconfig.worker.json`
and `tsconfig.node.json` both include `src/lib` with no exclusions and would
try to compile a colocated test as Worker source. Nothing in `test/` is
covered by `npm run typecheck`.

What the datasets contain is snapshotted by identity in
`test/datasets.snapshot.test.ts`. After regenerating, read the changes and
accept them with `npx vitest run test/datasets.snapshot.test.ts -u` — path
first, or `-u` swallows it and updates every file.

Five things worth knowing, since examples on the web predate them:

- **`defineWorkersConfig` and the `/config` subpath are gone** as of 0.22,
  replaced by a `cloudflareTest()` Vite plugin used from a normal
  `defineConfig`.
- **`fetchMock` is gone as of 0.22 too**, and every example still imports it
  from `cloudflare:test`. To stand in for an upstream, stub the global `fetch`:
  the `main` worker runs in the test isolate, so a global mock reaches the
  handler. `test/prices-route.test.ts` is the pattern.
- **The Cache API is real here, and shared across a test file.** So a route
  that caches will answer later tests in the same file from the first one's
  response — which is how `/api/prices`' failure cases all passed with a 200
  until the test evicted the key in `beforeEach`. Evict it if the route caches.
- **Storage is isolated per test _file_, not per test.** Files run concurrently
  and each gets its own storage, but tests inside one file share a database —
  so `test/setup.ts` empties the tables before each test, or the suite quietly
  becomes order-dependent. (`--max-workers=1 --no-isolate` makes files share
  storage instead, for integration tests that want it.)
- **The pool bundles an older workerd than wrangler does**, so it refuses the
  `compatibility_date` in wrangler.jsonc and the test runtime pins its own.
  Raise it when the pool catches up.

## Working agreement

- **Committing:** You may commit, but only after explicitly asking "OK to commit?" and
  receiving explicit approval. Never commit without that back-and-forth. This applies to
  **every** commit — approval for one is not approval for the next, and small follow-up
  fixes during a debugging loop are exactly where this gets forgotten.
- **Before committing:** `git fetch` and check `git status -sb` as a **separate step,
  before staging**. If local `main` is behind, fast-forward first — folding the fetch
  into the same command as `git add`/`git commit` means its answer arrives too late to
  act on, which is exactly how this has gone wrong. The order is fetch → fast-forward →
  commit → push, so an upstream merge commit arrives by fast-forward and stays intact.
- **Pushing:** Ask first, separately. Approval to commit is not approval to push. If a
  push is rejected because the remote moved, say so and ask — don't resolve it and retry.
  (Rebasing local `main` onto `origin/main` repairs a divergence that already happened,
  and is fine; it is not a substitute for fast-forwarding first.)
- **Commit messages:** Conventional Commits format (release-please reads them). Body is
  one paragraph at most (omit it when the subject says enough). Do NOT append
  "Co-Authored-By: Claude" or any trailer.
- **Iteration size:** Keep changes small and committable. Get approval, commit, keep moving.
- **Larger changes:** Plan in slices/phases and work through them together — no big-bang diffs.

## The constraint that shapes everything

**OSRS hiscores do not expose quest state.** `index_lite.json` returns skills and
activities only — no quest points, no completions. So there are three kinds of
data and they must not be conflated:

- **Fetched, read-only:** skill levels, XP, activity scores, item prices.
- **User-owned, authoritative, precious:** quest completions and achievement
  diary task completions. Hand-entered, only in IndexedDB, and unrecoverable if
  lost. They are separate keyspaces and separate storage keys on purpose —
  `quests:progress` and `diaries:tasks` — because one map would let a task id
  collide with a quest slug, and a collision here marks the wrong thing done
  with no way to notice or undo it. This is why export/import exists
  (slice 4b′, from the Settings panel): `src/lib/backup.ts` builds and validates
  the backup shape. Anything hand-entered that lands in IndexedDB belongs in
  that shape — adding a new one means extending the backup too.
- **Synced, semi-trusted, disposable:** the RuneLite snapshot (`sync:snapshot`).
  It arrives over an endpoint that takes no credentials, so it is never written
  into the precious half. The merge happens in a computed and only ever adds —
  a synced state can promote a quest or diary tier, never demote one — so
  turning the merge off is a complete undo. It is deliberately not in the
  backup; it refetches itself. See ROADMAP.md Phase 5.

## Architecture

**Panels are the unit of composition** (`src/panels/registry.ts`). One panel is
visible at a time; the tab bar switches them; routes are generated from the
registry. Panels read data only through stores, never fetching directly. This is
deliberate: the eventual plugin system should be "register a panel from a
manifest," not an app rewrite. Keep `PanelDefinition` additive and serializable
— that's why `icon` is a name looked up in the icon set rather than a component.

**A drill-down route carries the panel it was reached from.** Quest detail is
not a registry panel, but it mounts at both `/quests/:id` and `/queue/:id` with
`meta.panelId` naming the origin, and derives its back target, its tab-bar
highlight and its own outgoing links from that. Put this context in the path,
never in a remembered variable: iOS kills backgrounded PWAs, and only the URL
survives the relaunch.

**Pure lib modules cross the `src/worker/` ↔ `src/` boundary.** Anything that
parses or computes lives in `src/lib/*` with no DOM and no network, so the
Worker and the client share one implementation. `src/worker/` is a different
runtime with different globals: it type-checks separately against
`tsconfig.worker.json` with workers-types, and `tsconfig.app.json` explicitly
excludes it. Both projects include `src/lib`, which is why that directory must
stay free of DOM and Node APIs.

**Everything third-party goes through the Worker.** Not optional:

| Source                          | Why it doesn't get called from the browser                               | Kind      |
| ------------------------------- | ------------------------------------------------------------------------ | --------- |
| `secure.runescape.com` hiscores | No CORS headers — the request simply fails                               | can't     |
| `prices.runescape.wiki`         | Wants a descriptive `User-Agent`; that's a forbidden header in `fetch()` | shouldn't |
| `oldschool.runescape.wiki`      | CORS works with `origin=*`, but same UA etiquette                        | shouldn't |

**The two kinds are not the same strength and it's worth knowing which you're
holding.** Only the hiscores are impossible from a browser. Both wiki hosts
send `access-control-allow-origin: *` (measured), so a direct call would
_work_ — and would ship a request the operator explicitly asked not to
receive, since a browser cannot set `User-Agent` at all. The Worker is how we
comply, not how we make it function. Shared edge caching is a second benefit
rather than the reason: both wiki hosts sit behind Cloudflare themselves, so
direct calls would hit their CDN rather than their origin.

**`sync.runescape.wiki` is off limits.** WikiSync is a RuneLite plugin that
publishes a player's quest state, achievement diary tiers, levels and combat
achievements as public JSON by username — it looks like the answer to every
"where does completion state come from" question this project has, and it is
not. The wiki asks third parties not to use it, in as many words: _"Please do
not use the WikiSync API in your own projects […] people who enable the plugin
are choosing to share their game data to improve their experience on the wiki,
rather than arbitrary third-parties."_ ([RuneScape:WikiSync
§Third-party use](https://oldschool.runescape.wiki/w/RuneScape:WikiSync#Third-party_use))
They also say they intend to block outside callers, so this is a dead end on
etiquette **and** on reliability. Don't call it, don't mirror it, don't scrape
it, and don't model our own sync shape on it. Completion state that isn't in
the hiscores gets hand-entered or arrives through our own plugin (Phase 5) —
there is no third route.

Route handlers carry a fetch timeout, a response byte cap, and short-TTL Cache
API caching so a remounting panel can't hammer Jagex. Follow the existing shape
when adding one. Register new routes in `src/worker/index.ts`; there is no
file-based routing here (that was a Pages Functions feature).

**Quest and diary data is static and committed.** `src/data/quests.json` and
`src/data/diaries.json` are generated by `scripts/build-quests.ts` and
`scripts/build-diaries.ts`, not fetched at runtime — the app has to work offline
on an iPad that dropped wifi, and a hand-correctable diffable dataset beats a
fragile live wiki query. Regenerate deliberately with `npm run build:quests` /
`npm run build:diaries` (`-- --check` reports whether the wiki has moved);
never fetch either at runtime.

**Quest walkthroughs are static and committed too, but served rather than
bundled.** `public/guides/<quest-id>.json` comes from the wiki's
`<quest>/Quick guide` pages via `scripts/build-guides.ts` — 204 of 214 quests
have one (two pages don't exist, eight redirect to the quest page), and a quest
without one falls back to the wiki link. They are **static assets fetched on
demand, not an imported dataset**, because at ~870 KB they outweigh
`quests.json` and `diaries.json` combined and would roughly double the precache
to ship 204 walkthroughs a player reads one at a time. `vite.config.ts` keeps
them out of the precache with `globIgnores` and gives them a
stale-while-revalidate runtime rule instead; drop that `globIgnores` and the
`json` in `globPatterns` silently swallows all 204.

**Boss detail works the same way, from `public/boss-detail/`.** 147 files,
~566 KB, generated by `build:bosses` alongside `src/data/bosses.json` — drop
tables plus the wiki's "Fight overview" prose. Another `diaries.json` of
precache to ship every player 147 boss pages they read one at a time, so same
`globIgnores` array, same runtime-rule treatment.

Named `boss-detail`, not `drops`, because it stopped being only drops within
the hour. What is deliberately **not** in it: the `<boss>/Strategies` subpages,
at 34–47 KB of gear setups and tables each, roughly 4 MB across the set. That
is a guide you read beforehand and the wiki is better at it; this is the
paragraph you want on a second screen mid-fight.

The directory is `boss-detail/`, **not** `bosses/`, and that is load-bearing:
`/bosses/:id` is the boss detail route. A service-worker rule matching
`/bosses/` would intercept navigations to it. Keep app routes and asset paths in
separate namespaces.

Both directories share a trap worth knowing before debugging one: **a missing
file does not 404.** `not_found_handling: "single-page-application"` makes every
unmatched path return `200 text/html` — the app's own `index.html`. So
`stores/guides.ts` and `stores/bossDetail.ts` classify by _what answered_, not by
status: a rejected `fetch` is a real failure worth retrying, while a body that
isn't this id's JSON means there is none. The id check matters as much as the
parse — a fallback returning some other valid JSON would otherwise render as
another boss's drop table.

**The item dataset is a deliberate subset.** `src/data/items.json` comes from
`prices.runescape.wiki/api/v1/osrs/mapping` — a real structured dataset, so
there is no parsing — and `scripts/build-items.ts` trims it to the 657 items our
drop tables name. That was weighed: the full mapping is 705 KB (117 KB gzipped)
without the icon field, which would make it the second-largest asset in the app,
and nothing can reach the other 4005 items because no item search exists. The
subset is 97 KB / 19 KB gzipped, about the size of `bosses.json`. **The cost is
that an item search over everything cannot be built on this file** — widening
the trim is one edit plus a re-measure, but it is a 600 KB decision, not a
detail.

The join is by **name**, and it is safe only because all 4662 mapping names are
distinct once normalized. The generator asserts that and fails on a duplicate
rather than picking one; `normalizeItemName` lives in `src/lib/items.ts` so the
generator's trim and the app's lookup cannot fold names differently. The `icon`
field is deliberately dropped — it names a Jagex sprite, and NOTICE.md's
position is that those are considered decisions, not defaults.

**`src/data/item-bosses.json` is the drop tables inverted**, written by the same
generator: item id → the rows that yield it, 2022 rows across 657 items, 18 KB
gzipped. It is **one entry per drop row, not per boss**, and that is measured
rather than stylistic — 115 (item, boss) pairs appear more than once and none is
a true duplicate. 92 differ by boss version (Black demon drops a Rune med helm
at 1/128 normally and 1/74 in the Wilderness Slayer Cave), 14 by table section,
and 9 are quantity tiers of one drop (Arrg rolls Earth runes as 60 at 8/128, 45
at 1/128, 25 at 1/128). Deduplicating to one row per boss would invent a rate or
discard most of the answer, so it carries `rarity`, `quantity` and `version` —
without those an item page lists Arrg three times with nothing to tell the rows
apart. It restates rarities that also live in `public/boss-detail/`, which is
accepted: the alternative is item detail fetching 44 boss files to say where
Death runes come from, and one run of one generator writes both.

Its own file rather than a field on `items.json`, following `quest-bosses.json`:
the boss page needs `items.json` to turn drop rows into links and has no use for
the index.

**Regenerate quests first, then diaries, then guides, then bosses, then items.**
`build-bosses` resolves each boss's `questAppearances` against `quests.json`,
so it shares the dependency below; it comes after the wiki-only generators
because it is the first that also reaches a _second_ host (the hiscores, for the
activity names), and a Jagex outage shouldn't stop work that would otherwise
have succeeded. `build-items` is last: it derives its trim from the drop tables
in `public/boss-detail/`, so against a stale set it silently omits the items a
newly added boss drops.
`build-diaries` resolves
every diary prerequisite against `quests.json` and fails loud on one it can't
find, so running it against a stale quest list turns a renamed quest into a
failed diary build. `build-guides` reads both the ids and the canonical page
titles out of `quests.sources.json` — that lock is the only file carrying page
titles, and the ten Recipe for Disaster subquests are filed under names that
don't match their display names.

**Every generator exits 0 / 1 / 2**, and the distinction is load-bearing rather
than decorative: `0` current, `1` a finding that wants a human (stale data, or
a parse that failed), `2` the wiki was unreachable. A volunteer-run wiki being
down says nothing about our data, and collapsing that into the same code as a
real finding is how a scheduled check trains everyone to ignore it. The
classification lives in one predicate in `scripts/lib/wiki.ts` — it was written
twice once, and the two copies disagreed.

**Four bundle invariants, all easy to break by adding one static import:**

- `src/data/quests.json` (~463 KB built, ~129 KB gzipped) must stay out of the
  entry chunk — the quest store imports it dynamically. It roughly tripled when
  4d′ added the items each quest wants, then grew again in 4g for description,
  kills and rewards; it is now the app's largest asset by a
  wide margin, so weigh anything that would grow it again.
- `src/data/diaries.json` (~256 KB built, ~45 KB gzipped) must too, for the
  same reason and by the same mechanism — `useDiariesStore().ensureDataset()`.
  Note that `SettingsView` imports the diaries **store** for export/import
  without pulling the dataset in; that only holds while the store's own import
  stays dynamic.
- `src/data/bosses.json` (~91 KB built, ~14 KB gzipped) must too, via
  `useBossesStore().ensureDataset()`. The smallest of the three because it is
  mostly facts — no walkthrough prose, and drop tables are deliberately not in
  it (they go to `public/boss-detail/`, per the guides precedent).
- localForage must too, which is why stores that persist are only reached from
  lazily-loaded panels, and why `App.vue`'s refresh handler imports its stores
  inside the function.

After `npm run build`, grep the `index-*.js` named in `dist/client/index.html`
for `cooks-assistant`, `ardougne-easy`, `abyssal-sire` and `localforage`. All
four must be absent. `dist/client/sw.js` must mention `guides/` only in the runtime rule,
never in the precache manifest. Those two checks are about _what_ ships, so
they hold regardless of how the build splits chunks.

**There is deliberately no pinned precache entry count or byte budget.** There
was one, and it was wrong three times running for reasons that shipped nothing
new: 58 → 62 when the `/sync` view made `sync`, `persist` and `api` shared
chunks, then → 60 when the Diaries panel was deleted and `DiaryList` folded
into the Quests chunk. Rollup re-splits whenever the set of lazy consumers
changes, which is most sessions, so the number measures chunking rather than
weight and a gate on it only teaches you to reset it unread. The thing actually
worth protecting is that the three datasets are most of the ~1.24 MB precache
and a **further** large asset wants weighing rather than adding — the quest
walkthroughs were weighed and kept _out_, which is why they're served from
`public/guides/`. That judgement is made when adding an asset, not read off a
build summary; if it ever needs enforcing, enforce the thing itself (total
precache bytes with real headroom) rather than an entry count.

**Anything a panel needs, it gets by calling one `ensure*` on a store.**
`useQuestsStore().ensureReady()` loads the dataset _and_ the levels. The
hiscores store hydrates itself from settings and cache via `ensureLoaded()` —
it did not always, and the bug was that a cold load into the quest panel had no
levels because only `StatsView` ever fetched them. Don't reintroduce a panel
that quietly depends on another panel having mounted first.

## Conventions

- `@/` aliases `src/` (vite + tsconfig). Prefer it in app code; `src/worker/`
  uses relative paths, since it resolves outside the app tsconfig.
- Tailwind v4 (`@tailwindcss/vite`, no config file). Tokens live in `@theme` in
  `src/style.css` — use them, never hardcode hex.

### Art direction: "Quest Journal"

Diegetic. It should look like it belongs to the game, not like a dashboard that
happens to be about it.

- **Parchment ground, oak chrome.** Panel bodies are `parchment`; headers,
  buttons and the tab bar are `brown`.
- **Everything raised or inset is beveled** with the `.bevel` / `.bevel-in`
  (parchment) and `.bevel-oak` / `.bevel-oak-in` (oak) pairs — light on the
  top/left, dark on the bottom/right, as OSRS draws its panels. Don't substitute
  plain borders or shadows; the bevel _is_ the visual system.
- **`.engraved`** puts the hard 1px black shadow under light text on oak. It's
  RuneScape's most recognisable typographic signature. Never use it on
  parchment, where it reads as a printing error.
- **Quest state is red / amber / green** (`todo` / `doing` / `done`), borrowed
  from the in-game journal and tempered for a warm ground. Players already read
  this code fluently; don't invent another one.
- **Type:** `font-display` (IM Fell English) for panel titles and headings only;
  `font-body` (Alegreya Sans, 400/700) for everything else. Both are
  **self-hosted** from `public/fonts` — never add a webfont link. A font request
  that fails offline takes the whole visual identity with it.
- Numbers get `.nums` for tabular figures.
- Radius is 0. Corners are square.

### Touch first

Every case above is a touchscreen operated with a thumb, often one-handed while
the other hand is on the game. This is not a desktop layout that also happens to
work on tablets.

- **Every interactive element gets `.tap`** (44px floor plus `touch-action:
manipulation`). No exceptions, including icon-only buttons.
- **Press states use `:active`, not `:hover`.** Touch has no hover, so a
  hover-only affordance is invisible on the target device. `.pressable` handles
  this. Any hover styling belongs inside `@media (hover: hover)`.
- **`.pressable` is oak-only; parchment controls get `.pressable-parchment`.**
  The first hard-codes brown tones, so putting it on a parchment control
  repaints it brown under the thumb — which is how the second came to exist.
  Match the press class to the surface, not to the element.
- **Never put information behind hover** — no tooltip as the only source of a
  fact.
- Base font size is 16px. Don't go below it for body text or inputs; iOS zooms
  the viewport when focusing an input under 16px.
- **Panel content uses container queries**, not viewport breakpoints — panels
  should respond to the space they're given, which is what makes one panel work
  in a bottom dock and on a phone. `.rail-shell` is a named container (`rail`):
  `@container rail (max-width: …)`.
- **The shell itself may use the viewport**, because the shell _is_ the window.
  Distinguishing the docked case from full screen needs height or aspect ratio,
  not width — a portrait iPad is ~820px wide whether it's full height or docked
  along the bottom. Don't try to tell them apart by width; it can't be done.
- **375px is the measured floor**, on both Safari and the installed PWA. The
  22rem container rule still earns its place as insurance (an iPhone SE 1st gen
  really is 320pt), but nothing on an iPad will trigger it. The Settings panel
  reports live window size — measure rather than assume.

### The tab bar degrades in three stages

Panel count and rail width collide here, and the plugin system will make panel
count unbounded. Don't "fix" a cramped tab bar by shrinking targets:

1. Roomy — icon over label.
2. Under ~76px of rail per tab — icon only. The label moves to `aria-label`, so
   a tab that drops its text keeps its meaning.
3. Genuinely out of room — the strip scrolls horizontally. Tabs shrink to a
   52px floor and then overflow rather than crushing further.

**Stage 2 is width-per-tab, not a tab count.** A label needs ~76px, so the
threshold is 76px × count, written as one `@container rail (max-width: …)` rule
per count in `style.css` — 4 → 22rem, 5 → 24rem, 6 → 29rem, and 7+
unconditional, since by then the strip is already scrolling. CSS can't divide a
container width by a child count, which is the only reason this is enumerated
rather than computed.

It used to be a flat "five or more tabs means icon-only", and that proxy was
wrong in the direction that mattered: it charged the docked iPad (~820px of
rail, where five labels fit easily) for a constraint that only bites at the
375px phone floor. Adding a fifth panel is what exposed it. If the count grows
past six, extend the ladder rather than reaching for the flat rule again.

Open work: in the wide-and-shallow docked case this bar is the wrong shape
entirely, since it spends scarce vertical space to save abundant horizontal
space. A left icon strip is the likely answer there.

### Icons

`src/lib/icons.ts` is **generated** by `scripts/build-icon-set.mjs` — don't edit
it. Add an entry to that script's `ICONS` list and re-run
`npm run build:icon-set`.

- Domain concepts (quests, locks, hourglasses) come from **game-icons.net**
  (CC BY 3.0). Interface chrome (charts, checks, gears) from **Phosphor** (MIT).
- Render through `AppIcon.vue`. Icons carry their own `viewBox` because the two
  packs draw on different grids (512 vs 256) — never assume 24.
- **Pick solid silhouettes, not line drawings.** game-icons are drawn on a 512
  grid for large display; a line-based glyph's strokes are ~18 units, which is
  0.7px at tab-bar size and renders as a grey smudge. `checklist` was exactly
  this mistake and was replaced by `scroll-unfurled`, which carries the same
  meaning as a filled shape. Path length is a decent proxy — under ~600 chars
  on the 512 grid usually means strokes, not mass. Always check a new glyph at
  20px before adopting it.
- **Skill icons are Jagex's own**, fetched at build time into the gitignored
  `public/skill-icons/` by `scripts/build-icon-set.mjs`'s sibling
  `fetch-skill-icons.mjs`. Rendered as `<img>` with `image-rendering: pixelated`
  (they are 23–25px pixel art; smooth downscaling ruins them). Read NOTICE.md
  before adding any further Jagex asset.

## Licensing

- Jagex's Fan Content Policy §8.1 requires this exact notice in a prominent
  place. It ships in the README and the app's Settings panel:
  "Created using intellectual property belonging to Jagex Limited under the
  terms of Jagex's Fan Content Policy. This content is not endorsed by or
  affiliated with Jagex."
- §2.4 carves trademarks out of the policy entirely: **never use the Jagex or
  RuneScape logos**, or anything implying endorsement.
- §6.1.2 forbids third-party _clients_. Curator's Journal reads public hiscores over
  HTTP and never touches the game client, so it isn't one — keep it that way.
- Embedding Jagex sprites in a third-party tool is **not addressed** by the
  policy — a genuine gap. We use the real skill icons anyway, as a considered
  decision: near-universal fan practice, low practical risk for a personal
  non-commercial tool carrying the §8.1 notice. **Full reasoning and its limits
  are in NOTICE.md — read it before adding another Jagex asset or before
  monetising anything.**
- Jagex assets are **never committed**. `public/skill-icons/` is gitignored and
  repopulated at build time, so the repo redistributes nothing.
- Distributing fan content under the policy grants Jagex a broad, irrevocable,
  sub-licensable licence to it. Known and accepted.
- Fonts are OFL; game-icons is CC BY 3.0 (attribution required); Phosphor is
  MIT. All third-party attribution lives in **NOTICE.md**, kept separate from
  our own code licence (**Apache-2.0**, see LICENSE).
- Apache-2.0 was chosen over MIT specifically for §4(d), which requires
  derivative works to carry the NOTICE forward. The repo ships no Jagex assets
  but every **build** does, so the obligation attaches to the fetch script
  rather than to the files in git — NOTICE.md spells this out for forks.

## Deploy notes

**Cloudflare Workers with Static Assets**, not Pages. Pages is Cloudflare's
legacy path for new projects; gotorecipe stays on it because it's already
deployed, but don't copy that shape here.

`wrangler.jsonc` is the input config. Two things about it are easy to get wrong:

- **Never set `assets.directory`.** `@cloudflare/vite-plugin` generates
  `dist/curators_journal/wrangler.json` at build time and populates that field from
  the client build output. Setting it by hand fights the plugin.
- `assets.not_found_handling: "single-page-application"` is what makes deep
  links work. Without it `/quests`, `/stats` and `/about` 404 on a cold load —
  which is exactly how a home-screen PWA launches. A Pages deploy needs a
  `public/_redirects` file for this; Workers does not.

`assets.run_worker_first: ["/api/*"]` means the Worker is invoked **only** for
`/api/*`. Browser navigations are served straight from assets without waking it,
which is both correct here and cheaper. Build output splits: `dist/client` for
assets, `dist/curators_journal` for the Worker.

Deploys run through **GitHub Actions** (`.github/workflows/release.yml`), on
release rather than on every push: the job is gated on release-please's
`release_created`, because the Settings panel advertises `__APP_VERSION__` from
`package.json` and only the release PR bumps it. Or manually with
`npm run deploy`.

**Dataset drift is checked on a schedule, never on a PR**
(`.github/workflows/dataset-drift.yml`, Thursdays — OSRS updates land Wednesday
and the wiki is edited hard for the rest of that day). Wiki drift is
time-driven and has nothing to do with whether someone opened a PR, and a
PR-triggered check would also make every PR depend on a volunteer-run third
party, where CI currently needs nothing but npm.

The workflow is four steps and calls one script — `npm run check:drift`,
`scripts/check-dataset-drift.ts`. The logic lives there rather than in a `run:`
block so that it reads the generators' exit codes against the constants they
are defined with instead of re-encoding them as numbers in YAML, and so that it
is type-checked, linted and runnable by hand. Without `--open-pr` it reports
and writes nothing, which is what makes it safe to run locally. It drives all
five generators from one `GENERATORS` list and stages `GENERATED_PATHS` —
adding a generator means adding it to both, or the refresh PR carries a lock
file claiming a change it doesn't contain. `GENERATED_PATHS` currently covers
`src/data`, `public/guides`, `public/boss-detail` and the dataset snapshot.

Quick guides churn far harder than requirements do, so expect this PR to be
mostly walkthrough prose. That does not make the tick worth more: the guides
are the part a wiki vandal would reach first, and they're the part the player
reads and acts on.

On drift it regenerates, accepts the new dataset snapshot (that one file only,
so the PR shows what came and went), then runs typecheck and tests **inside the
job**, because GitHub does not trigger workflows from events created by
`GITHUB_TOKEN` — a PR opened by this job would otherwise sit with no checks
unless we handed it a long-lived PAT.

It opens a PR and never writes to `main`, and there is deliberately no
auto-merge: the wiki is world-editable, so this is the one path by which
someone else's edit could reach production. A parser regression looks like a
clean exit code and an obvious diff, which is an argument for reading the diff
rather than the tick. The commit is `chore:`, so merging it does **not** deploy
— the data waits for the next release or a manual run of the Release workflow.

**Workers Builds is not connected.** Every deploy goes through GitHub Actions or
the CLI. It was proposed during the Pages→Workers migration and never set up, so
notes claiming git-connected builds are wrong.

Node comes from `.nvmrc` (22). That is wrangler's floor, not a preference:
wrangler 4.130 and miniflare 5 declare `engines: node >=22`, and that arrived
inside the existing `^4` range — so pinning CI to an older Node breaks the
deploy without anything in the repo changing. Keep local dev on the same
version.

Safari evicts IndexedDB for non-installed sites after ~7 days idle. Installing to
the home screen is the supported path, with export/import from the Settings panel as
the safety net underneath it — see ROADMAP.md slice 4b′.
