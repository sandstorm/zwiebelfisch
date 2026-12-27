#import "../template.typ": mermaid, unreviewed

= Development <architecture-development>

*THIS CHAPTER IS FOR CODING AGENTS ONLY FOR NOW.*

Every operation is a mise task in `mise-tasks/`; tools are pinned to exact versions in `mise.toml` and `package.json`.

== Setup <architecture-development-setup>

Install #link("https://mise.jdx.dev")[mise]; it brings every other tool (Node, pnpm, the Typst CLI, Rust with the `wasm32` target, wasm-bindgen, binaryen). Then:

```sh
mise install            # the pinned tools
mise run install        # JS dependencies and Playwright browsers
mise run demo           # builds the engine and fonts, then starts the demo
```

The demo (@getting-started-demo) runs on `http://127.0.0.1:5199/`, the collaboration server with a fake GitLab on `ws://127.0.0.1:1234`; Ctrl-C stops both. It saves edits of the Documentation example to `docs/` (@architecture-development-writing-docs).

== Tasks <architecture-development-tasks>

`mise tasks ls` lists every task. The ones a newcomer needs first:

#table(
  columns: (auto, 1fr),
  table.header[Task][What it does],
  [`deps:lock`], [after a `package.json` change: install and update `pnpm-lock.yaml`],
  [`build:engine`], [Rust → wasm; skipped when the Rust sources are unchanged],
  [`test:e2e`], [Playwright in chromium, firefox and webkit, or one (`test:e2e chromium`); `test:e2e-all` runs every suite],
  [`server:dev`], [the collaboration server with SQLite in `server/.data/`, allowing the demo's pages (`ZWF_ALLOWED_ORIGINS`); GitLab rooms need `ZWF_GITLAB_URL`, the sign-in `ZWF_AUTH_CLIENT_ID` and `ZWF_AUTH_CLIENT_SECRET` (@architecture-data-model-collaboration)],
  [`docs:pdf`], [this book → `dist/docs/zwiebelfisch.pdf`],
)

== Checks before a commit <architecture-development-checks>

```sh
mise run typecheck
mise run quality       # ESLint, quality:top-comments, quality:module-cycles
mise run test:unit
mise run server:test   # when server/ or extensions/collaboration/room-protocol.ts changed
```

- *Lint limits*: cognitive complexity 12, cyclomatic 10, nesting depth 3, 60 lines per function (tests exempt), 4 parameters. `mise run quality:report` ranks every function.
- *Boundaries and layers* (@architecture-conventions): ESLint rules in `eslint-rules/`; exceptions are listed in `eslint.config.js` with their reason.
- *Stylesheets*: `src/stylesheets.test.ts` checks that every `.css` parses, has no nested rules and uses hex colors only in token definitions.

== Tests <architecture-development-tests>

- *Unit* (vitest, `*.test.ts` next to the code) run in node; DOM tests opt in with `// @vitest-environment jsdom`.
- *End-to-end* (Playwright, `tests/e2e/*.spec.ts`) run against `dist/demo` and `dist/lib` through request interception, so no port is opened. Suites that need a server (`test:e2e-collab`, `test:e2e-gitlab`, `test:e2e-docs`) have a config each (`playwright.<suite>.config.ts`) that starts it. Those against the playground server open the demo it serves on :5199: Chromium lets only a loopback page reach a server on 127.0.0.1 (Local Network Access). A slow connection is a route that holds requests back (`slow-connection.spec.ts`).
- *Random edits* (`src/editor/editor.typst-conversion-random.test.ts`) check the promises of the Visual editor's conversion on the `.typ` files of `docs` and `demo/examples`: every text, broken ones too, prints back byte for byte; what an edit prints reads back the same; an edit changes only its block. A new node or mark of a built-in extension takes part as soon as one of these files uses it. Failures repeat on every run; `CONVERSION_RUNS=60` in front of `pnpm exec vitest run` searches longer. Make each one a named case in `editor.typst-conversion.test.ts`, then fix it.
- *Test packages* (`greet`, `drafting`, `cheq`) sit next to the tests that use them.
- *Agents in the sandbox* cannot launch a browser or bind ports: they write Playwright specs, the user runs them.

== Performance <architecture-development-performance>

*While you work*: turn on "Measure" in the devtools' Performance tab (the setting `devtools.measure`) and type. It shows how long a key takes until its frame is drawn, the parts of that time (waiting for the page, handled, waiting for the frame, layout and paint), which part of the widget that time goes to, what kept the page busy while keys waited, and the slowest keys. "Steps of a compile" splits a compile into taking over the files, Typst, SVG, eviction, JSON, copying it onto the page, and showing and painting the pages. The status bar shows the 95th percentile. "Save as JSON" keeps a session to compare with another. Every measurement is a `perf.span(name, …)` with its name in `MEASUREMENTS` (`src/core/perf/perf.ts`); listeners of a named `EventEmitter` are measured under the extension that subscribed them (`listener.labels.project.onDidChangeFile`).

*In the lab*: `mise run perf:typing` (`tests/perf/`, a measurement, no pass or fail) types into the whole widget with the real engine in jsdom (a paragraph, a list item and a table cell, in the advanced example and in these docs) and prints per keystroke: *sync* (what the keystroke blocks), *main thread* (by module and function), *engine* (the worker's work) and *layout reads* by caller (free in jsdom, a forced layout in a browser). Profiles land in `.cache/perf/*.cpuprofile` for Chrome DevTools. Style, layout and paint need DevTools' Performance panel: look at the long tasks after a keystroke and after a compile.

== Releasing <architecture-development-release>

GitHub runs the same mise tasks as a checkout (`.github/workflows/`, tools through `jdx/mise-action`). Every push and pull request runs `ci.yml`; a push to `main` also publishes the site (`pages.yml`) and the image `:main` (`docker.yml`).

- *CI*: `typecheck`, `quality`, `test:unit`, `server:test`, `check:examples`, the docs, and `test:e2e chromium` in a workflow of its own (`e2e.yml`; its `test-results/` kept on failure; a failure there fails neither CI nor a release, for now). A release runs it alongside, without waiting for it. A pull request builds the Docker image without pushing it. `mise run check:ci` lints the workflows and the `Dockerfile`.
- *The site* `https://<owner>.github.io/<repo>/`: the HTML docs, the PDF and the demo under `demo/` ("Try it" in each page's header). That demo is the static site (`build:demo -- --mode static`): the Documentation example, editable but nothing saved (a banner and ⌘S say so); Collaborate and GitLab show as unavailable.

A release is a version tag (`git tag v1.2.3 && git push origin v1.2.3`); it publishes only after all of CI passed:

- *Image*: `ghcr.io/<owner>/<repo>`, linux/amd64 and linux/arm64: the server with the app (@configuration-deployment), distroless.
- *npm package*: `@<owner>/zwiebelfisch@1.2.3` (`dist/lib`) on GitHub's npm registry. `package.json` stays `private` and unscoped; the release workflow sets name, version and registry in its own checkout.
- *Release*: generated notes, the book as PDF and the package's tarball.

A tag with a pre-release part (`v1.2.3-rc.1`) makes a pre-release, npm dist-tag `next`.

== Open work <architecture-development-open-work>

- *Verification*: run every Playwright spec in all three browsers (`test:e2e-all`); many have never run in a browser. Try a real GitLab. Check by eye: IronCalc's dark palette, the diagrams.net embed parameters (`noSaveBtn`, `saveAndExit=0`, `dark=1`) and its export reply.
- *Simplify* (analysis: `docs/2026_12_26_architecture-analysis.md`; measure with `mise run quality:report 100000`, summed per `src/<layer>/<name>/`): page-margin rewriting in `comments`; thin tests for `figures`, `markup`, `preview-sync`, `outline`; a contribution point with one user (`registerEditorHeaderFooter`); `diagrams` and `spreadsheets` as extensions a host adds, like collaboration.
- *Sign-in*: the user's tokens (in memory, refreshed when they expire) do all GitLab work (@architecture-data-model-gitlab); the project chooser (`read_api`) is the start page (*Deployment*). A sign-out ends that session's open connections (its rooms refuse them); an expired member session does not yet. Not tried yet: a push to a real GitLab with go-git (v6 is a pre-release; the read half was tried on gitlab.com). Cross-site embedding needs a short-lived ticket instead of the cookie (`POST /api/rooms/<room>/ticket`, @architecture-data-model-collaboration). Not run yet: the e2e sign-in and `TestServerBinary` with a real issuer (they need ports); a real GitLab as the provider.
- *GitLab rooms*: highlight conflict ranges in the editors (the data is sent); report an asset changed on both sides (the room's wins today); don't commit an empty main file when the repository lacks it. Rooms of one folder: an e2e spec (`gitlab.spec.ts` against `gitlab:demo/report@<branch>:/letters/welcome`); a way to undo a creation, rename or deletion outside the folder written into the room directly (every save is refused until then); a "GitLab (fake)" entry in the playground bar for the folder room.
- *Guest access* (@features-guest-access): view-only guests (a host read-only mechanism and a read-only scope on the server); the awareness name is the client's, so a guest can show another name to others' carets (the server's share list is what counts); behind a reverse proxy the join limit counts the proxy's address (`X-Forwarded-For` from a trusted proxy); a GitLab room that was never loaded cannot be opened by a guest first (it loads with the opener's token). Not run yet: `guest.spec.ts`.
- *Collaboration*: tell the user when the server is unreachable (it stays at "Connecting to the room…"); share non-`.typ` files outside GitLab rooms; `{ doc }` mode needs the host's Yjs instance, which `dist/lib` does not share.
- *Files*: empty folders live only in the panel; a folder rename, move or delete is one change per file and may stop half-way; file links don't follow paths built at run time; a dropped `.ic` gets no figure until its `.ic.gen.typ` exists; a dropped `.drawio` inserts nothing, a `.drawio.svg` becomes a plain `#image`.
- *Packages*: only `@preview` from packages.typst.org; a failed download is retried only after the worker restarts.
- *Visual editor*: tables with lines, footers, a header after the first row, placed cells (`x`, `y`), header arguments or computed `columns` or spans stay raw boxes; a cell's calls (`z(1)[..]`) are a label, not editable; the toolbar acts on the last main-text selection while the cursor is in a raw box; text typed into a raw box stays raw until re-read; a list item without text before its nested list, and a task of two paragraphs, become raw boxes when re-read; a paragraph starting with a space right after a list becomes part of its last item; a change before the first block re-renders the whole editor; margin-note cards edit raw markup; the document's styles leave out the widths of table columns, a frame at one side without a fill, gradients, small capitals and letter spacing, and the space beside a box; images keep their size when zooming.
- *Preview*: a call whose glyphs come from its definition (`ms(18)`, a helper outside an element such as `figure`) shows code, not a picture; snippets show only the first page of a range, in the document's colors; raw boxes ask for their boxes after every compile, also when their page did not change.
- *Typing speed* (`perf:typing`): the edited file is parsed anew after a change, once for all readers (2 ms in a docs chapter; in the Visual editor only when the typing pauses, in the Source editor with every key): the Typst grammar reuses no part of the old tree after a change; a raw box's picture is the whole page's SVG with a cropped `viewBox`, built and decoded per box and compile; in the docs the first and last pages change with every compile.
- *Search everywhere*: a bibliography group (`.bib` keys and titles); recently opened files first; commands listed while registered (no `enablement`); "Save to GitLab…" and "Download PDF" are no declared commands yet; a setting changed there is gone with the page.
- *Find in files*: should the Source editor stop recording other origins' changes in its undo (its ⌘Z also takes back a replace)? Panel keys ⌥⌘C / ⌥⌘W / ⌥⌘R, F4; `filesToInclude`; the scope is not remembered; the quick-open tooltip doesn't name ⌘P.
- *Custom styles*: swatches in the style menu; a style panel for a `template` function's set and show rules; templates from Typst Universe.
- *Text diagrams*: Mermaid only. D2 is not supported (`@preview/tiago` is too experimental); if needed, a converter with `@terrastruct/d2` writing `name.d2.gen.svg`.
- *Local folders* (@features-local-folders): file events (fsnotify) instead of reading the folder every second.
- *Diagnostics*: Typst only; other file kinds would get VS Code's `languages.createDiagnosticCollection`.
- *Start page* (@features-start-page): not tried against a real GitLab yet; no e2e spec for `app/` (a spec against the fake GitLab, which answers the project search and branch list); a branch name holding `/` in a pasted GitLab URL is read as branch plus folder; the Open dialog lists at most 100 branches and 20 projects.
- *Server*: run what needs a port where one can be bound, never run against the Go server yet: `TestServerBinary`, `TestPlaygroundBinary`, `test:e2e-collab`, `test:e2e-gitlab`, the Docker image. Then: read the config YAML file (env only today); expire stale presence (Hocuspocus drops it after 30 s); a file watcher for `server:dev` (watchexec, pinned).

== The docs <architecture-development-docs>

One Typst project in `docs/`, compiled from the repository root: `main.typ` (the book, one `#include` per chapter), `site.typ` (one HTML page per chapter) and `template.typ` (helpers).

- *Parts*: `10_getting-started/`, `20_features/` (for users), `30_configuration/` (for technical users), `40_architecture/` (for developers of the editor). One chapter is one file, numbered in reading order.
- *Style*: the model is `20_features/01`–`04`. Start with one sentence, or a screenshot and then that sentence. Name sections after the sub-feature or task. Speak to the reader ("Type `/`…"), keep sentences short, compare with tools the reader knows. Leave out "Why" and settings; settings go to the configuration part.
- *Labels*: a chapter's label is its path without the numbers, `/` → `-` (`<architecture-window>`). A section gets a label only when something refers to it. Cross-references are `@label`.
- *Font*: Gabarito (`fonts/`, SIL Open Font License), a project font for the editor and `--font-path docs/fonts` for `docs:pdf` / `docs:html`.
- *Diagrams*: Mermaid files in `diagrams/`, drawn by merman: `#figure(mermaid(read("../diagrams/x.mmd"), width: 80%), caption: […])`.
- *Contracts* are shown from the code, not copied: `#api("/src/hosts/commands/commands.ts", "Commands", docs: "first-sentence", only: ("registerCommand",))` is that declaration with its doc comments as a code block. `docs:pdf` / `docs:html` compile with `--root .`; the demo's Documentation example has the hosts' contracts (`src/hosts/*/*.ts`) only. A declaration or member renamed or gone fails the build. Use it only for a contract an extension author must read; otherwise one sentence of the idea.
- *Examples* show a Typst snippet and below it what Typst makes of it, compiled with the book (the Visual editor offers `example` in the text style menu). Each is evaluated alone, so the reader can copy it into an empty file; a `#set page(..)` shows its pages side by side.
  ````typ
  #example[```typ
  #set text(fill: red) // explain the code in comments
  Hello TYPST
  ```]
  ````
- *Screenshots*: `#screenshot("files")` shows `assets/screenshots/files.png`, named after the feature. Show only the element (a panel, a popup, a box with its toolbar) with a little room around it, and only where the text or an example cannot show it. `mise run docs:screenshots` takes them all (one Playwright test per picture in `tests/screenshots/features.spec.ts`) and lists them in `assets/screenshots/index.typ`; a name not listed shows "Screenshot pending". A changed feature: adjust its test, run `docs:screenshots -- --grep <name>`, look at the picture, commit it.

== Writing the docs in the demo <architecture-development-writing-docs>

On `mise run demo` and `mise run demo preview` (the last `build:demo`), the Documentation example (`?example=docs`) edits the files in `docs/` of the checkout: write, watch the preview, commit.

#figure(
  mermaid(read("../diagrams/development-docs-sync.mmd"), width: 75%),
  caption: [Saving to `docs/` and hearing about changes there.],
)

- *Saving*: an edit is written once typing pauses; a create, rename, delete or upload in the file panel happens on disk first. The playground bar says "Saving…", "Saved to …", or why not.
- *A static build* has no file API: edits stay in the page, and the bar says so (@architecture-development-release).

Depth (path guard, token, protocol): `docsFiles` in `demo/docs-files/plugin.ts`.
