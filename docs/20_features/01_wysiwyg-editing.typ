= WYSIWYG editing <features-wysiwyg-editing>
#set heading(outlined: false)

#import "../template.typ": screenshot

The Visual editor shows a Typst file as a word processor does: headings, paragraphs, lists, tables and figures as they read, the markup hidden as much as possible.

#screenshot("styling-and-shortcuts")

== Document styles and zoom

The Visual editor shows text as your document sets it: the font, size, weight and color of headings and paragraphs, the line height and the space between them, the background and frame of blocks (a callout), the fills and lines of tables, also where a template or a `#show` rule makes them. It follows the preview: a changed rule shows once the document is compiled.

- *Close to the PDF, not the same*: lines break where the editor's width says, and pages, columns and the widths of table columns are not shown. A dotted line in a table is only a hint: the document draws none there.
- *Switch it off* with the page button in the toolbar, or "Document styles" in the View menu; then every document has the editor's own, plain look.
- *Zoom* with − and + at the end of the toolbar; a click on the number between goes back to 100%, the document's real size.

== Rendering preview

The preview on the right shows the final compiled PDF, and updates while you type.

== Source editor

The Source tab of a Typst file shows its text as written, in #link("https://codemirror.net/")[CodeMirror].

#screenshot("source-editor")

- It edits the same text as the Visual editor; cursor and undo history survive a tab switch.
- Errors and warnings are underlined.
- In the path of `#include "…"`, `#import "…"`, `image("…")`, `json("…")` and the like, it suggests the project's files that fit (Typst files, images, data); Ctrl+Space shows them too.

== Styling and shortcuts

The Visual editor's formatting works as in a word processor (built via #link("https://tiptap.dev/")[Tiptap] on #link("https://prosemirror.net/")[ProseMirror]).

*Keyboard shortcuts* like ⌘B, ⌘I, ⌘U work as expected. ⌘X with nothing selected cuts the whole paragraph, as IntelliJ cuts the line.

The "markdown shortcuts" you know, like typing `- ` or `- [ ]` work as expected.

Code blocks work with \`\`\`, as you know from Markdown.

*Moving blocks:* hovering a block (a paragraph, a heading, a list item, a table, a figure, a styled block, …) shows a grip (six dots) in the left margin, as in Notion or Slite. Drag it to move the block, its Typst unchanged; click it to select the block.

*Before and after a block:* the arrow keys stop between a block style, figure, table, code box or code block and what follows (one level at a time: after a code block inside a block style, then after the block style) (a blinking line across the text), so you can write right after it; lists are text here: the arrows go straight between a paragraph and a list's items; a click into the space between blocks does the same. Backspace there selects the block before.

== Copy and paste

Copying copies the Typst source. Pasting tries to determine intelligently what format the pasted text is, and converts it accordingly. The following formats are supported:

- *Typst*
- *Code in another language*
- *Markdown*
- *Web pages and word processors* (Word, Google Docs, LibreOffice)
- ⌘⇧V pastes as plain text

After pasting, a *Paste as* floating menu ("Paste as: Typst ▾") appears; and you can pick the format manually in case the wrong format was chosen. You can also *paste as plain text* via this menu.

== Slash commands

#screenshot("slash-commands")

Type `/` in the Visual editor is a *quick-insert* control.

- *Examples*: `/spreadsheet` also finds "Insert table", `/123` finds "Numbered list", `/equation` finds "Inline math" and "Display math".

- *Context Sensitive*: Only what can apply at the cursor is listed.

Related Feature: Typing `@` is used to reference existing *labels* like figures or sections.

== Search everywhere

#screenshot("search-everywhere")

*Press Shift twice* (or Ctrl+P, ⌘P on Mac), or click its button on the left rail (a field over a list). To find every occurrence of a text, and replace it: @features-find-in-files.

#table(
  columns: 3,
  [Group], [Prefix], [Picking],
  [Files], [`/`], [opens the file (the query may name folders: `/chap/intro`)],
  [Headings], [`#`], [jumps to the heading],
  [Labels], [`@`], [jumps to the label],
  [Figures], [`@`], [jumps to the figure, table or listing, found by caption or label],
  [Commands], [`>`], [runs it: Add comment, New file…, Number headings on / off, …],
  [Styles], [`*`], [applies the custom style to the selection],
  [Comments], [`!`], [opens the note, found by its text or an author],
  [Settings], [`:`], [switches it on / off, or asks for the value],
  [Text], [`%`], [lines of every Typst and text file holding the text; jumps there, the text selected],
)
