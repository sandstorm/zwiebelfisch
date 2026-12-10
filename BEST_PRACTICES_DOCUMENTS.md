# Best practices: Typst files that edit well in Zwiebelfisch

The Visual editor shows what it understands as text, tables and figures. Anything else becomes a **raw box**: a
block of Typst code drawn with its picture from the preview. A raw box is fine for a title page or a computed
table, but its text can't be edited like the text around it. The rule of thumb is:

> **Keep the text plain and put the logic somewhere else.** Styling and computation go into rules, templates and
> functions at the top or in their own files. Chapters hold headings, paragraphs, lists, figures and tables.

## 1. Project layout

```
main.typ             // set/show rules, title page, outline, #include of the chapters
template.typ         // the document's look: #let doc(body) = { set ..; show ..; body }
styles.typ           // custom styles with /// @style (see 4.)
chapters/
  01_intro.typ       // text only: headings, paragraphs, figures, tables
  02_method.typ
images/              // pictures, *.drawio.png diagrams
diagrams/            // *.mmd Mermaid sources
data/                // *.ic spreadsheets, *.csv, *.json
references.bib
fonts/               // any .ttf / .otf in the project can be used as a font
```

- **One chapter per file**, included from `main.typ` (`#include "chapters/01_intro.typ"`). The editor builds the
  "← previous / next →" links from the order of these includes.
- **Use relative paths** in `image("…")`, `csv("…")` and `#include "…"`. The Source editor completes them, and you
  can ⌘-click a path to open the file.
- **Put the look in `main.typ` or a template**, applied with `#show: doc` or `#show: doc.with(..)`. That way the
  chapters don't contain any rules.

## 2. Rules and code: on their own lines, at the top

```typ
#import "template.typ": doc
#show: doc.with(title: [Compile times])
#set heading(numbering: "1.1")

= Introduction
Text the Visual editor edits as text.
```

- Write **each `#set` / `#show` rule on its own line**, at the start of the file, followed by a blank line. Each
  rule becomes a small raw box, and the text below it stays editable text.
- **Don't wrap text in a code block** (`#{ set text(..); [..] }`) or in a function call that takes the whole
  chapter (`#mystyle[ … the chapter … ]`). The whole thing becomes one raw box. Use `#show: mystyle` instead.
- Put `#let` definitions (functions, data) in the template or a separate `.typ` file and `#import` them, so they
  don't sit between paragraphs.

## 3. Text

What edits as text:

| Write | Shown as |
| --- | --- |
| `= Heading`, `== …`, `=== …` | headings 1 to 3 |
| paragraphs separated by a blank line | paragraphs |
| `*bold*`, `_italic_`, `` `code` `` | formatting |
| `- item`, `+ item`, `- [ ] task` | lists |
| ```` ```lang … ``` ```` | code blocks with syntax highlighting |
| `$x^2$`, `$ x^2 $` | inline and display math |
| `<label>` and `@label` | labels and references |
| `#margin-note[..][..]` (drafting) | comments in the margin |

- Use **labels with a prefix**, such as `<fig:…>`, `<tab:…>` and `<sec:…>`, and refer to them with `@`. Copy and
  paste keeps them unique.
- Don't add manual line breaks or spacing (`#v(..)`, `\`) between paragraphs. Set the spacing once with
  `#set par(..)` or `#set block(..)`.

## 4. Repeated looks: custom styles, not one-off calls

Instead of writing `#text(fill: red, weight: "bold")[…]` again and again, define a style once in `styles.typ`:

```typ
/// A hint set apart from the running text.
/// @style block Tip
#let tip(body) = block(inset: 8pt, fill: rgb("#eaf5ec"), body)

/// A key to press.
/// @style inline Key
#let key(body) = box(inset: (x: 3pt), stroke: 0.5pt, body)
```

The style then appears in the text style menu. The editor shows a block style as a named frame and an inline style
as underlined text, and the text inside stays editable. A one-off call with arguments, such as `#text(..)[..]`, is
often a raw box.

## 5. Figures and images

```typ
#figure(
  image("images/logo.svg", width: 40%, alt: "The logo"),
  caption: [The company's logo.],
) <fig:logo>
```

- **Put the image in a figure** with a `caption` and a label. The caption is editable text, and the editor's image
  bar sets the width (25 / 50 / 75 / 100 %).
- **Numbered markers on a screenshot**: `annotated(image("…"), (12%, 20%), ..)`, added with "Add marker" in the
  image bar and dragged on the picture; explain them in the text with `#marker[1]`.
- For diagrams, use **draw.io** (`.drawio.png`, included as a normal image) or **Mermaid** (`.mmd` files read via
  `mermaid(read("…"))`). Avoid hand-drawn `cetz`/`place` code in the running text.

## 6. Tables

Editable as a grid:

```typ
#figure(
  table(
    columns: (auto, 1fr, 1fr),
    table.header([*Pages*], [*Cold*], [*Incremental*]),
    [1], [18 ms], [4 ms],
    table.cell(colspan: 2)[merged], [12 ms],
    // comments between cells are kept
    [100], rating(1)[slow], [12 ms],
  ),
  caption: [Median compile times.],
) <tab:timings>
```

- **`columns`** must be a number or a list of sizes written out (`(auto, 1fr)`), not computed.
- **A cell** is `[..]`, a call around content (`rating(1)[..]`: the call is shown as a label and the text is
  editable), or a short expression (`ms(18)`: shown as a raw box inside the cell).
- **Merged cells**: `table.cell(colspan: n, rowspan: m, ..)` with numbers written out. Other arguments such as
  `fill` are kept.
- **Header**: at most one `table.header(..)` row, written as the first row.

**These make the whole table a raw box:**

- `table.hline` / `table.vline`, `table.footer`, or a `table.header` that isn't the first row
- cells placed with `x:` / `y:`
- computed `columns`, computed spans, or spans inside your own functions
- cells produced by code (`..for row in data { … }`)
- a table inside a code block (`#{ set text(..); table(..) }`): put the rules on their own lines instead (see 2.)

**Tables with computed values** belong in a **spreadsheet** (`.ic`, edited in IronCalc). Import the generated
`*.ic.gen.typ` and don't edit that file:

```typ
#import "data/runs.ic.gen.typ": sheets
#figure(sheets.Runs, caption: [Compile times.]) <tab:runs>
```

## 7. Checklist

- [ ] `main.typ` holds the rules, the title page and the includes; chapters hold only text
- [ ] each `#set` / `#show` is on its own line at the top, followed by a blank line
- [ ] no text inside `#{ … }` or `#f[ … the whole chapter … ]`; use `#show: f`
- [ ] repeated looks are `/// @style` functions in `styles.typ`
- [ ] images and tables are in `#figure(.., caption: [..]) <prefix:name>`
- [ ] tables: `columns` written out, no lines, footer or `x`/`y`; computed tables are spreadsheets
- [ ] paths are relative and point to files in the project
