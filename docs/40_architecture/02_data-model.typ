#import "../template.typ": mermaid, unreviewed

= Central data structures <architecture-data-model>

The `TypstDocument` is the model for each `.typ` file. Every view (Visual editor, Source editor, collaboration, preview) listens to these changes, and edits it with the same change format.

The `Project` is the collection of many files.

#figure(
  mermaid(read("../diagrams/data-model.mmd"), width: 70%),
  caption: [Who owns what; everything below a `TypstDocument` is derived from it.],
)

== TypstDocument <architecture-data-model-document>

*The text of one `.typ` file* (`src/core/typst-document/`): a way to change it, and its `syntaxTree` (the Lezer tree).

- *Offsets are `SourceOffset`s* (UTF\-16, as string indices, Lezer and CodeMirror count).

== Changes <architecture-data-model-changes>

A `TextChange` is `{ from, to, insert }` (CodeMirror's `ChangeSpec` shape). A view edits with `document.change(TextChange[], origin)`. `origin` is an identifier for the view, so that it can ignore the events it emitted.

- A view *ignores events* whose `origin` is itself, and applies all other events to its internal state.
- *In order:* a listener that changes the document while being notified of a change queues its own change until everyone heard the first one.
- *Whole new texts* (a file loaded, a remote state adopted) call `setText`, which applies one minimal change, so cursors and undo survive.

#figure(
  mermaid(read("../diagrams/keystroke.mmd"), width: 95%),
  caption: [A keystroke in the Visual editor; listeners are told in subscription order.],
) <architecture-data-model-keystroke>

== From Typst to ProseMirror nodes <architecture-data-model-nodes>

The Visual editor's conversion code (`src/hosts/visual-editor/typst-conversion/`) is a stateless library: `parseTypst(text, schema)` makes the ProseMirror document from Typst text, `typstChanges(tr, text)` turns a Prosemirror transaction back into `TextChange`s, `applyTypstChanges(tr, parsed)` brings a document up to date with a new parse.

*The framework knows only paragraphs, text, escapes, shorthands and raw Typst.* Every other construct (heading, list, table, image, …) is registered through `visualEditor.registerNode()`.

Lezer gives the top level of a file as one flat list of syntax nodes; a blank line is just a `Parbreak` node in it. ProseMirror needs a tree of blocks. So `parseTypst` first finds where each block starts and ends (step 1), then decides what each block becomes (step 2). This example walks through both:

#table(
  columns: (auto, 1fr),
  table.header[Source][Lezer's syntax nodes, in order],
  [```typ = Intro```], [`Heading`, `Space` (the line break)],
  [```typ Some *bold* text and #mystery()```], [`Text`, `Space`, `Strong`, `Space`, `Text`, `Space`, `Hash`, `FuncCall`, `Space`],
  [```typ - one```], [`ListItem`, `Space`],
  [```typ - two```], [`ListItem`],
  [_(blank line)_], [`Parbreak`],
  [```typ #table(columns: 2, [a], [b])```], [`Hash`, `FuncCall`],
  [_(blank line)_], [`Parbreak`],
  [```typ #let x = 1```], [`Hash`, `LetBinding`],
)

*Step 1: cut the list into segments.* A segment becomes one block. The nodes are read in order:

- A node that is always a block of its own is a segment by itself, even without blank lines around it. This is defined with `standsAlone=true` in the extension, f.e. `Heading` (headings extension) or `ListItem` (lists extension).
- Every other node is added to the current *run*. A `Parbreak` (blank line) or a standalone node ends the run.

#table(
  columns: (auto, auto, 1fr),
  table.header[Segment][Kind][Source],
  [1], [standalone], [`= Intro`],
  [2], [run], [`Some *bold* text and #mystery()`],
  [3], [standalone], [`- one`],
  [4], [standalone], [`- two`],
  [5], [run], [`#table(columns: 2, [a], [b])`],
  [6], [run], [`#let x = 1`],
)

*Step 2: make a block of each segment.* A standalone segment becomes a block. For a run, the first rule that matches decides:

#table(
  columns: (1fr, 1.4fr, auto),
  table.header[The run is][It becomes][Here],
  [exactly one node an extension reads as a block], [that block (f.e. a `Raw` over several lines: a code block)], [—],
  [has text or other inline syntax in it], [a `paragraph`; each inline node goes through the extensions' inline rules (marks, inline nodes)], [segment 2],
  [exactly one `#call(..)`], [the block of the extension that reads that function], [segment 5: `table`],
  [anything else], [a `rawBlock`: the source verbatim, shown as code], [segment 6],
)

Inside a paragraph the same principle happens: inline syntax no extension reads becomes a `rawInline` (`#mystery()`). An extension's rule may also return `null` (it cannot write this construct back exactly); then the next rule is tried, and in the end the raw box is used. The result:

```
doc
├─ heading  level 1  src "= Intro"                          sep "\n"
├─ paragraph         src "Some *bold* text and #mystery()"  sep "\n"
│  ├─ text "Some "
│  ├─ text "bold"   mark bold
│  ├─ text " text and "
│  └─ rawInline      src "#mystery()"
├─ bulletList                                               sep "\n\n"
│  ├─ listItem                                              sep "\n"
│  └─ listItem
├─ table                                                    sep "\n\n"
│  └─ tableRow …
└─ rawBlock          src "#let x = 1"
```

- *Raw boxes:* as fallback, typst is shown as code in a box (`rawBlock`, `rawInline`).

- *Printing:* an unchanged node prints its `src`; an edited or new one calls `toTypst`. This ensures that an edit changes only the source of what it touched.
- *Reading back:* what an edited node prints must read back as the same node, else the Visual editor shows something else after the next change from outside. The printer escapes text that would become markup, and puts a line break or blank line between blocks that would become one.
- *Position map:* `sourceToPos` and `posToSource` are the only conversion between `SourceOffset`s and ProseMirror positions, built while printing.

== Typing in the Visual editor <architecture-data-model-typing>

+ ProseMirror applies the keystroke as a transaction.
+ The Visual editor computes `typstChanges(tr, text)`, which creates one `TextChange` per touched textblock.
+ It calls `document.change(changes, this)` , which then triggers event listeners.

*The way back:* a change of another origin (Source editor, another user, an extension) reaches the Visual editor through `onDidChange`. It does not rebuild its document; `applyTypstChanges` changes only what differs, so the cursor and selection survive:

+ Parse the new text into a fresh document.
+ Compare it with the open document, ignoring the source attributes: `src`, `sep`, `label` (the invisible attributes in the ProseMirror syntax tree above). Without that, any edit inside a paragraph changes its `src`, so the whole paragraph would count as different and be replaced, and a cursor in it would jump.
+ Replace only the smallest range that really differs (a changed word, not its paragraph).
+ Copy the fresh `src`, `sep` and `label` onto the nodes in place.

That transaction stays out of the undo history: Ctrl+Z in the Visual editor undoes only what was typed there.

== Collaboration <architecture-data-model-collaboration>

The `collaboration` extension shares the project through one #link("https://yjs.dev/")[Yjs] `Y.Doc` per room, synced by a `HocuspocusProvider` with the Go server, or handed in by the host page (`collaboration({ doc })`, no server).

- *`TextBinding`* binds one `TypstDocument` to one `Y.Text`: local changes go into the `Y.Text` as one Y transaction each; another client's transaction comes back as `document.change(…, REMOTE_ORIGIN)`. From there it travels as any other change.

#table(
  columns: (auto, 1fr, auto),
  table.header[Y.Doc entry][Content][Rooms],
  [`files`], [`Y.Map<path, Y.Text>`: every `.typ` file], [all],
  [awareness], [`user`, `cursor` (relative positions): other users' carets], [all],
  [`project`], [`main`, the main file's path], [plain],
  [`assets`], [the other files: blob sha, or bytes not committed yet (uploaded or changed; the last change of a file wins)], [GitLab],
  [`spreadsheets`], [the `.ic` files edited: the file the edits `start` from, IronCalc's `diffs` since, `format`, `saved`], [all],
  [`meta`], [written by the server only: the base commit, `changes`, `conflict`, `commitFailure`, `autoCommit`, `pulledIn`, `guestEditable`], [GitLab],
)

*Spreadsheets* are not merged: IronCalc has no CRDT yet (#link("https://github.com/ironcalc/IronCalc/issues/349")[its issue]). Yjs only gives the diffs one order for everyone (`SharedSpreadsheets`). An edit is in one's own model at once; where another one comes in before it, the model is built anew from `start` and all diffs in order (`SharedModel`), so all have the same. An edit that IronCalc crashes on is left out, for everyone. Two gaps are left with IronCalc 0.9.1. Who fills cells with a formula that refers to a date or a percentage sees a plain number, the others the date. An undo works on the place where the edit was made, by row, column and sheet number. So once someone else inserted, deleted or moved rows, columns or sheets, nothing before that can be undone any more: each entry of `diffs` starts with a byte that says whether it did (`own-edits.ts`), and the model is built anew then. What stays is an undo made before such an edit of someone else arrived: it may change another cell, for everyone alike.

An `.ic` file is IronCalc's own memory layout, without a version: a new version of IronCalc may open none of the old files (0.9 did not open those of 0.8). A test opens the ones in the repository, so an update that needs a conversion is noticed. One of those who have the spreadsheet open writes the `.ic` file and its `.ic.gen.typ`. Whoever opens it later goes on from the diffs, unless the file was changed elsewhere (`saved` has its hash) or `format`, IronCalc's version, is another. Once IronCalc has its own CRDT, that replaces `diffs`.

*Allowed pages* (`auth.Auth.AllowedOrigin`): one rule, for the session (`Identify`), CORS with credentials, the sign-in's return URL, the guest join and the WebSocket upgrade (`collab`, checked before the upgrade). The list is `ZWF_ALLOWED_ORIGINS`, required: `config` refuses a missing one and every entry `auth.ParseOrigin` refuses, so the server does not start; `fake-gitlab` defaults to the demo's `http://127.0.0.1:5199` and `http://localhost:5199`.

#table(
  columns: (1fr, auto),
  table.header[`Origin` of the request][Allowed],
  [none (a navigation, not a browser)], [yes],
  [exactly one of the list (scheme, host, port; host lower-cased, `:80`/`:443` as the default)], [yes],
  [anything else: another port, scheme or host, `null`, malformed; the request's `Host` plays no part], [no],
)

Every Yjs item carries its client id and clock, and the room takes only the first item at a clock: items sent under someone else's client id at their next clock would make the room ignore that user's own edit there. So in a loaded room each client id belongs to a user (provider and id), who brought the first items or the first awareness entry under it (a client's awareness entry has its Yjs client id; `ydoc.HandleSyncFrom`, `ydoc.Doc.Claim`; in memory, gone when the room unloads):

#table(
  columns: (auto, 1fr),
  table.header[An update with items under a client id …][The room],
  [new to the room], [takes it; the id is now the sender's],
  [of the sender (also from another connection of theirs: a reconnect)], [takes it],
  [of another user, or the server's own (its `Write`s)], [refuses it, nothing of it applied, and the client ("an editing session that is not yours")],
  [in the stored document, nobody's yet (after a reload)], [a member's: takes it, the id is now theirs; a guest's: refuses it],
)

Deletions name no client id of the sender's and are not checked. An awareness entry follows the same rules, except that one the room may not take is only left out of the update (not applied, not relayed).

=== Guest links <architecture-data-model-guests>

A member shares one room with guests (package `guest`, `ZWF_GUESTS=1`; @configuration-collaboration-server-guests). The shares are the server's only state besides the rooms; guests' sessions live in `auth`'s memory like members', without a token.

#table(
  columns: (auto, 1fr),
  table.header[`shares` column][Content],
  [`id`], [public, random: lists and revokes, grants nothing],
  [`token_hash`], [SHA-256 of the link's secret (unique); the secret itself is never stored],
  [`room`], [the one room it opens],
  [`label`, `creator_*`], [whom it is for; who made it (provider, user id, name: asked again whether they may still share, with their token, else with any signed-in member's)],
  [`created_at`, `expires_at`], [milliseconds; an expired share is deleted],
)

#figure(
  mermaid(read("../diagrams/guest-join.mmd"), width: 90%),
  caption: [Link → join → session → authenticate → room.],
)

The shares belong to the room: every member who may share it lists all of them and revokes any. In a GitLab room a guest changes only the files of the types in `meta.guestEditable` (Typst, images, Mermaid, IronCalc; the list is the server's, `gitlab/guestfiles.go`). The room keeps everything else of the document as it was after the last change that was not a guest's; a guest's change to it is written back before anything else runs, and the guest's client is refused. So that a guest's change never takes effect later with another origin, `collab` takes a guest's update only when it adds and deletes nothing past what the room holds (`ydoc.HandleSyncFrom`, Restricted), else refuses the guest:

#figure(
  mermaid(read("../diagrams/guest-guard.mmd"), width: 85%),
  caption: [A guest's change to a file guests may not change never reaches a commit.],
)

The guest's widget shows those files Readonly (`workspace.fs`, from `meta.guestEditable`) and shares no change of them, so a guest is refused only when their client misbehaves.

=== GitLab rooms <architecture-data-model-gitlab>

The server holds no GitLab token of its own: everything a GitLab room does, it does with the token of a signed-in user (package `auth` keeps the tokens in memory and refreshes them; package `gitlab` asks it for one by user id).

#figure(
  mermaid(read("../diagrams/gitlab-tokens.mmd"), width: 85%),
  caption: [Whose token a GitLab room uses: the user it acts for.],
)

- *Loading, merging:* the token of who opens the room; a webhook's push, of someone in it (nobody: at the next join).
- *Saving:* the saver's, who is the commit's author; an auto-save, an editor's (who left last, else who edited most). The other editors are `Co-authored-by:` trailers, the committer is Zwiebelfisch.
- *The repository* is one bare, full git clone per project next to the SQLite file (`repositories/`): rooms read files from it only. Commits are built in memory and pushed only if the branch did not move. No token is ever written to it.
- *A room of one folder* (`…@<branch>:/<folder>`) holds the folder's files and the pulled-in ones (`meta.pulledIn`), at their repository paths: its base, merges and commits cover exactly these. The widget makes every other folder Readonly (`workspace.registerFileSystemProvider`), marks pulled-in files (a file decoration) and asks for what a compile misses (`gitlab:pull`); the server refuses commits that create, rename or delete outside the folder.
- *History* comes from the same clone (read lock only), checked as the room's files are (`Authenticate`); a room of one folder answers for its folder and pulled-in files only. Answers that name a commit are cached for good (`immutable`).
  - `GET /api/rooms/<room>/history?path=&cursor=`: the commits that changed `path` (`''` the room, `/dir/` a folder, `/a.typ` a file), newest first, 50 a page; people from the author and the `Co-authored-by:` trailers.
  - `GET /api/rooms/<room>/compare?sha=&from=`: the files that differ from commit `from` (default: the first parent) to commit `sha`.
  - `GET /api/rooms/<room>/files/<path>?ref=<sha>`: a file at a commit.
