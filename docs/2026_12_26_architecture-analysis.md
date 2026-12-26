# Zwiebelfisch: Architekturanalyse

Stand: 2026-12-26, Commit `96b39470` (`main`). Frage: Wo liegen die großen Architekturprobleme, wo sitzt die Komplexität, und wie lässt sie sich vereinfachen?

## Kurzfassung

Die Schichtung (`core` → `hosts` → `extensions`) ist sauber und per Lint erzwungen. Die großen Probleme liegen dort, wo die Lint-Regeln nicht hinsehen. Es sind sechs:

1. **Die Projektion Typst-Text ↔ ProseMirror arbeitet bei jedem Tastendruck über das ganze Dokument**, prüft ihr eigenes Ergebnis nie und ist nur an Beispielen getestet. Das ist das Herz des Produkts und zugleich sein am dünnsten abgesicherter Teil.
2. **„Extensions hängen nie voneinander ab“ gilt nur für Importe.** Tatsächlich koppeln sich Extensions über Zeichenketten: Lezer-Knotennamen einer Fremdbibliothek und Schema-Namen anderer Extensions. Dieselbe Regel bläht die Host-API auf, weil jede Beziehung zwischen zwei Features ein eigener Erweiterungspunkt im Host wird.
   - **Entschieden (SK, 2026-12-26):** Extensions dürfen voneinander abhängen, wenn klar ist, wie (Vorbild: SKs Rewrite von Schild Gateway). Umsetzung: V9 unter 2.2, V10 unter 2.3.
3. **Der Compiler gehört einer Ansicht (dem Preview-Host).** Diagnosen, PDF-Export, Box-Bilder und sogar das Nachladen fehlender Dateien in GitLab-Räumen laufen über `context.preview`. Jeder Compile schickt das ganze Projekt und rendert alle Seiten.
4. **Es gibt keinen einheitlichen Schreibweg.** Keine Transaktion über mehrere Dateien, zwei Schreibwege (einer davon umgeht die Readonly-Prüfung), kein Speicher-Konzept, keine Fehlerisolation.
5. **Collaboration ist vier Produkte in einer Extension mit zwei Wahrheiten** (Projekt und Y.Doc), die nur durch Beobachter gleich gehalten werden. Dabei gehen nach Lektüre des Codes Änderungen an Nicht-Typst-Dateien im Raum verloren.
6. **Der Server ist auf einen Prozess festgelegt** und speichert jeden Raum als ganzen Blob, der Basistexte und Binärdateien des Repositorys mitträgt. Mehrere Arbeiten laufen pro Tastendruck über das ganze Projekt.

Querliegend dazu: Die Absicherung ist schwächer, als die Testmenge vermuten lässt. E2E-Tests lassen weder CI noch Release fehlschlagen, und mehrere Go-Tests überspringen sich stillschweigend.

Die drei Vereinfachungen mit der größten Wirkung:

- **Ein Parse pro Änderung, geteilt von allen** (`TypstDocument.syntaxTree`), statt rund 25 eigener `typstParser.parse`-Aufrufe.
- **Ein Compile-Dienst ohne DOM**, den Preview, Diagnosen, Export und Box-Bilder nutzen.
- **Die Extension-Regel lockern**: erklärte Abhängigkeiten zwischen Extensions erlauben und dafür die Punkte, die nur zwei Extensions koppeln, aus den Hosts entfernen (Maßstab und Liste unter 2.3).

## Todo-Liste: wo die Haken stehen

Jede Umsetzungsidee steht direkt bei dem Problem, das sie löst: als Abschnitt „Umsetzung V…“ unter dem Befund, mit Checkboxen, Vorher und Nachher. Eine Nummer findet man über die Tabelle „Alle Vereinfachungen: Übersicht“ am Ende (Spalte „steht bei“).

- **V1–V37** bei den Befunden 1 bis 8 und unter „Was sich streichen lässt“
- **M2–M8** im Abschnitt „Messplan“
- **2.4, 3.2** haben zusätzlich eigene Haken für das, was keine eigene Vereinfachung hat

Einträge, die mit „Entscheidung“ beginnen, brauchen zuerst ein Ja oder Nein. „Voraussetzung“ nennt, was vorher erledigt sein muss.

Reihenfolge zum Durchgehen:

| Schritt | Punkte |
|---|---|
| 0. Messen | M3, M4, M5, M6, M2, M7, M8 |
| 1. Sicherheitsnetz | V5, V16, V31 |
| 2. Möglichen Datenverlust schließen | V19 (die ersten beiden Einträge), V20 |
| 3. Tastendruck-Pfad, Parse, Schreibweg | V1, V33, V3, V35, V2, V34, V36, V4, V6, V15 |
| 4. Compiler und Preview | V11, V12, V13, V14, 3.2 |
| 5. Extension-Grenze | V37, V9, V10, V7, V8, 2.4 |
| 6. Collaboration und Protokoll | V18, V19 (Rest), V21, V22 |
| 7. Server | V27, V23, V24, V25, V26, V28 |
| 8. UI und Aufräumen | V29, V17, V30, V32 |

## Wie diese Analyse entstand

- **Nur gelesen.** Es wurden keine Tests, Builds oder Skripte ausgeführt. Einzige Ausnahme: Ein Analyse-Agent rief einmal `go list ./server/...` auf, bevor die Vorgabe „nichts ausführen“ bei ihm ankam; dabei wurden Go-Module aufgelöst.
- **Alle Kosten- und Verhaltensaussagen stammen aus dem Code, nicht aus Messungen.** Wo ein Verhalten nur abgeleitet ist, steht „vermutet“.
- **Vier Agenten haben parallel gelesen** (Server, Collaboration, Visual-Editor-Konvertierung, Hosts/Core). Die tragenden Belege jedes Abschnitts habe ich selbst am Code nachgelesen; Zählungen (z. B. Zahl der Aufrufstellen) stammen aus `grep`.
- **Nicht untersucht:** siehe letzter Abschnitt.

## Was gut ist und bleiben sollte

- **Ein Textmodell als einzige Wahrheit.** `TypstDocument` mit `change(changes, origin)`, minimalem `setText` und geordneter Zustellung (`src/core/typst-document/typst-document.ts:44-74`). Collaboration bindet nur ein `Y.Text` daran, ohne eigene CRDT-Bindungen für ProseMirror oder CodeMirror.
- **Raw-Box als Rückfall.** Unbekanntes Typst wird nie umgeschrieben; Regeln geben `null` zurück, statt zu raten.
- **Host-Graph ohne Zyklen und ohne Drehkreuz.** Die Verdrahtung liegt in `src/editor/widget/widget.ts`.
- **Entsorgung und Modulzustand** sind durchgehend konsistent (`Disposable`, umgekehrte Reihenfolge).
- **Server:** Aktor pro Raum mit begrenzten Warteschlangen, Push als Compare-and-Swap (`server/lib/gitlab/git.go:160`), Tokens nie auf Platte, `ydoc` als einziger Importeur der Yjs-Bibliothek.
- **Lazy Loading:** IronCalc/React und das Collaboration-Modell werden dynamisch geladen.

## Wo die Komplexität sitzt

Zeilen ohne Tests, aus `wc -l` über die versionierten Dateien:

| Modul | Zeilen | Was es teuer macht |
|---|---|---|
| `hosts/visual-editor` | 3847 | Konvertierung, Raw-Boxen, Toolbar, Node-Views; die breiteste Erweiterungsfläche |
| `hosts/window` | 3309 | Quick Input, Editoren mit Dateimuster-Compiler, Menüs, Seitenleiste, Meldungen |
| `extensions/collaboration` | 3059 | vier Produkte unter einer Id |
| `server/lib/gitlab` | ca. 3000 | Git, Raum-Zustandsmaschine, HTTP, Merge, Gast-Schutz in einem Paket |
| `extensions/comments` | 2047 | eigenes Thread-Format, Seitenrand-Umschreibung als Workaround für `drafting` 0.2.2 |
| `hosts/preview` | 1748 | Ansicht und Compiler in einem |
| `extensions/search` | 1436 | eigenes Panel, Ersetzen mit Undo |
| `extensions/devtools` | 1298 | umhüllt den Kontext jeder Extension, kennt jeden Erweiterungspunkt |
| `extensions/changes` | 1264 | History-Panel, Vergleiche |

Insgesamt rund 39 000 Zeilen TypeScript ohne Tests, 37 000 Zeilen Tests, 19 000 Zeilen Go (mit Tests).

---

## 1. Projektion Typst ↔ ProseMirror

### 1.1 Jeder Tastendruck kostet das ganze Dokument

- **Tippen im Visual Editor:** `typstChanges` ruft `serializeToTypst(tr.doc)` auf (`src/hosts/visual-editor/typst-conversion/typst-conversion-impl.ts:167`). Der Cache hängt an der Dokument-Identität (`serializer.ts:15-26`), also verfehlt ihn jede Transaktion.
- **Danach verwirft `TypstDocument.change` den Baum** (`typst-document.ts:50`); der nächste Leser parst komplett neu (`:36`). Inkrementelles Parsen (`TreeFragment`) kommt in `src` nicht vor.
- **Tastendruck von außen** (Source Editor, anderer Nutzer), ohne Entprellung (`visual-editor-impl.ts:206-210`):
  - ein voller `parseTypst` mit eigenem `typstParser.parse(source)` (`parser.ts:35`), am `document.syntaxTree` vorbei
  - zwei tiefe Kopien beider Dokumente (`withoutAnchors`, `typst-conversion-impl.ts:139-140`)
  - ein Diff, dann `copyAttrs` und `markUnchanged` über alle Knoten
- **Versteckte Editoren zahlen mit:** Sie bleiben am Leben (`src/editor/widget/document-editors.ts:15-16`), der Visual Editor rechnet also bei jedem Tastendruck im Source Editor.
- **Indexe:** Labels, Styles, Überschriften-Nummern und Notizkarten laufen je Änderung über das ganze Dokument. In `src` gibt es 25 Aufrufstellen von `typstParser.parse(` außerhalb der Tests.

**Folge:** Die Kosten wachsen mit der Dokumentgröße, nicht mit der Änderung. Die Doku nennt davon nur den doppelten Parse von Labels und Styles (`docs/40_architecture/05_development.typ`, „Typing speed“).

**Vereinfachung:**
- Alle Leser nehmen `document.syntaxTree`. `parseTypst(document, schema)` statt `parseTypst(text, schema)`. Das entfernt Parses, ohne ein neues Konzept einzuführen.
- `TypstDocument` reicht dem Lezer-Parser die alten Fragmente mit (`TreeFragment.applyChanges`); die Änderungen liegen als `TextChange[]` schon vor.
- Ein versteckter Visual Editor synchronisiert erst, wenn er wieder sichtbar wird.
- Erst messen (`perf:typing`), dann entscheiden, ob der Serializer blockweise zwischenspeichern muss.

#### Umsetzung V1: Ein Parse pro Änderung

- [ ] `parseTypst` nimmt den Baum von `document.syntaxTree`
- [ ] Label-, Style- und Import-Index lesen `document.syntaxTree`
- [ ] übrige `typstParser.parse`-Stellen in Extensions durchgehen (25 insgesamt)

Vorher: jeder Leser parst den Text selbst.

```ts
// hosts/visual-editor/typst-conversion/parser.ts:35
const segments = this.segment(children(typstParser.parse(source).topNode));

// hosts/visual-editor/visual-editor-impl.ts:208
const tr = applyTypstChanges(state.tr, parseTypst(this.document.text, state.schema));

// extensions/styles/model/discover.ts:13
export function scanStyles(text: string): FoundStyle[] {
  if (!text.includes('@style')) return [];
  for (let node = typstParser.parse(text).topNode.firstChild; node; node = node.nextSibling) { … }
}
```

Nachher: der Baum kommt vom Dokument, das ihn bis zur nächsten Änderung behält.

```ts
// parser.ts
const segments = this.segment(children(tree.topNode));

// visual-editor-impl.ts
const { text, syntaxTree } = this.document;
const tr = applyTypstChanges(state.tr, parseTypst(text, syntaxTree, state.schema));

// discover.ts
export function scanStyles(text: string, tree: Tree): FoundStyle[] {
  if (!text.includes('@style')) return [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) { … }
}
```

Für reine Funktionen in `model/`, die nur einen Text bekommen, bleibt ein `parse(text)` als Bequemlichkeit, aber über eine Stelle in `core/typst-syntax`, die pro Text-String merkt (`WeakMap` geht nicht für Strings, also „letzter Text, letzter Baum“ pro Dokument).

#### Umsetzung V2: Inkrementell parsen
 DAS WILL ICH MACHEN
- [ ] vorher messen (`document.parse` im großen Dokument)
- [ ] `TreeFragment` in `TypstDocument` einbauen
- [ ] nachher messen

Vorher:

```ts
// core/typst-document/typst-document.ts
get syntaxTree(): Tree {
  this.tree ??= typstParser.parse(this.current);
  return this.tree;
}
change(changes, origin) {
  …
  this.tree = null;
  this.tell({ contentChanges: effective, origin });
}
```

Nachher: die alten Fragmente werden über die Änderungen verschoben und wiederverwendet.

```ts
private fragments: readonly TreeFragment[] = [];

get syntaxTree(): Tree {
  if (!this.tree) {
    this.tree = typstParser.parse(this.current, this.fragments);
    this.fragments = TreeFragment.addTree(this.tree);
  }
  return this.tree;
}
change(changes, origin) {
  …
  this.fragments = TreeFragment.applyChanges(this.fragments, toChangedRanges(effective));
  this.tree = null;
  this.tell({ contentChanges: effective, origin });
}
// toChangedRanges: { fromA: from, toA: to, fromB: from + verschiebung, toB: fromB + insert.length }
```

Offen: ob die Grammatik von `codemirror-lang-typst` mit Fragmenten gut wiederverwendet (externe Tokenizer können das einschränken). Erst mit `perf:typing` messen.

#### Umsetzung V3: Versteckter Visual Editor synchronisiert erst beim Zeigen

- [ ] versteckter Visual Editor merkt sich „veraltet“ und synchronisiert beim Einblenden
- [ ] Test: Tippen im Source Editor, dann Wechsel zum Visual Editor

Vorher:

```ts
document.onDidChange(({ origin }) => {
  if (origin !== this) this.syncFromDocument();
}),
```

Nachher:

```ts
document.onDidChange(({ origin }) => {
  if (origin === this) return;
  if (this.visible) this.syncFromDocument();
  else this.stale = true;
}),
// beim Einblenden
show(): void {
  if (this.stale) this.syncFromDocument();
  this.stale = false;
}
```

#### Umsetzung V33: Abgeleitetes hinter das Bild

- [ ] `afterPaint`-Planer (einmal je Bild, nach dem Zeichnen)
- [ ] Label-, Style- und Import-Index umstellen
- [ ] Überschriften-Nummern und Notizkarten umstellen
- [ ] Compile-Anstoß und `project.files()` umstellen
- [ ] `type.visual` vorher und nachher messen

```ts
// vorher: jeder hört synchron
document.onDidChange(() => labelIndex.rescan(path));

// nachher: gesammelt, einmal je Bild, nach dem Zeichnen
document.onDidChange(() => afterPaint.schedule(labelIndex));
```

| Bleibt synchron | Wandert hinter das Bild |
|---|---|
| ProseMirror-Transaktion | Label-, Style-, Import-Index |
| Textänderung des berührten Blocks | Überschriften-Nummern, Notizkarten |
| `document.change` | versteckte Editoren (V3) |
| Yjs-Bindung | Compile anstoßen, `project.files()` |

Preis: Was hinter das Bild wandert, ist ein Bild lang veraltet.

#### Umsetzung V34: Nur den berührten Block drucken

- [ ] Voraussetzung: V5 ist grün und `convert.serialize` steht in der Messung oben
- [ ] nur berührte Blöcke drucken, Positionskarte verschieben statt neu bauen
- [ ] `convert.serialize` vorher und nachher messen

```ts
// vorher
const target = serializeToTypst(tr.doc);                       // das ganze Dokument

// nachher
for (const block of touchedBlocks(tr)) {
  const range = previousPrint.rangeOf(block.before);
  changes.push(minimalChange(range, printBlock(block.after)));
}
previousPrint = previousPrint.shiftedBy(changes);              // Positionskarte verschieben statt neu bauen
```

Der riskanteste Umbau an der Konvertierung; erst nach dem Property-Test (V5) und erst, wenn `convert.serialize` in der Messung tatsächlich oben steht.

### 1.2 Der Editor prüft nie, ob er zeigt, was sein Text bedeutet

- Nach eigenen Änderungen schreibt der Visual Editor Text, liest ihn aber nicht zurück: `if (origin !== this) this.syncFromDocument()` (`visual-editor-impl.ts:96-98`).
- Liest sich die Ausgabe eines `toTypst` anders zurück, als sie gemeint war, laufen Editor und Text still auseinander, bis eine fremde Änderung den Editor zurechtrückt.
- „Unverändert“ ist JavaScript-Objektidentität in einer `WeakMap` (`unchanged-nodes.ts:14`). Jede Transaktion, die einen Knoten neu erzeugt, druckt den ganzen Block über `toTypst`. Die Treue gilt also pro Block, nicht „nur was berührt wurde“.
- Vermutet: Tippen und Rückgängig stellt die ursprünglichen Bytes nicht wieder her, weil der zurückgeholte Block ein neuer Knoten ist.

**Wie man das behebt (drei Schritte, in dieser Reihenfolge):**

1. **Finden:** Der Property-Test (V5 unter 1.3) zeigt jede Stelle, an der gedruckter Text sich anders zurückliest. Jeder Fund ist ein Fehler in genau einem Node- oder Mark-Spec.
2. **Je Fund beheben, nach einer festen Regel:** Entweder `toTypst` so ändern, dass seine Ausgabe wieder zu demselben Knoten geparst wird, oder die Parse-Regel gibt für diesen Fall `null` zurück, dann bleibt das Konstrukt eine Raw-Box und wird nie umgeschrieben. Ein Spec, das etwas liest, was es nicht genauso zurückschreiben kann, ist nicht erlaubt.
3. **Zur Laufzeit absichern (V35):** Der Editor behandelt seine eigenen Änderungen verzögert wie fremde. Druckt er treu, ist das Ergebnis leer; druckt er nicht treu, rückt er sich selbst zurecht, statt bis zur nächsten fremden Änderung falsch zu stehen.

Der Punkt „unverändert ist Objektidentität“ ist ein eigener kleiner Umbau (V36).

#### Umsetzung V35: Der Editor prüft sich nach eigenen Änderungen selbst

- [ ] nach eigener Änderung: `syncFromDocument()` verzögert (nach dem Bild, entprellt), nicht im Tastendruck-Pfad
- [ ] Abweichung zählen und melden (Messung `convert.mismatch`, in den Devtools sichtbar)
- [ ] Test: ein absichtlich untreues Spec wird nach dem Tippen korrigiert, die Selektion bleibt

Vorher:

```ts
document.onDidChange(({ origin }) => {
  if (origin !== this) this.syncFromDocument();     // eigene Änderungen werden nie zurückgelesen
}),
```

Nachher:

```ts
document.onDidChange(({ origin }) => {
  if (origin !== this) this.syncFromDocument();
  else afterPaint.schedule(this.selfCheck);          // einmal je Bild, nach dem Zeichnen
}),

private selfCheck = () => {
  const tr = applyTypstChanges(state.tr, parseTypst(text, syntaxTree, schema));
  if (!tr.docChanged) return;                        // Normalfall: Editor und Text stimmen überein
  record({ name: 'convert.mismatch', … });           // ein Spec druckt untreu: sichtbar machen
  this.tiptap.view.dispatch(tr.setMeta(FROM_DOCUMENT, true).setMeta('addToHistory', false));
};
```

Der Text bleibt die Wahrheit; der Editor folgt ihm. Die Kosten liegen außerhalb des Tastendrucks und sinken mit V1 (ein Parse) und V4. Jede gemeldete Abweichung ist ein Fall für Schritt 2.

#### Umsetzung V36: „Unverändert“ am Inhalt festmachen, nicht an der Objektidentität

- [ ] prüfen: stellt Tippen und Rückgängig heute die ursprünglichen Bytes wieder her? (Test schreiben)
- [ ] Parser merkt je Block einen Fingerabdruck des Inhalts ohne die Anker-Attribute
- [ ] Drucker: `src` gilt, wenn der Fingerabdruck stimmt; die `WeakMap` bleibt als schneller Weg davor
- [ ] Test: Tippen, Rückgängig, Text ist bytegleich

Vorher:

```ts
// unchanged-nodes.ts: gilt nur für genau dieses Objekt
private readonly layouts = new WeakMap<Node, InlineLayout | null>();
// Rückgängig, Einfügen, setNodeMarkup erzeugen neue Objekte → der Block wird über toTypst neu gedruckt
```

Nachher:

```ts
// beim Parsen: attrs.srcPrint = fingerprint(inhaltOhneAnker(node))
isUnchanged(node: Node): boolean {
  if (this.layouts.has(node)) return true;                               // schneller Weg wie heute
  return node.attrs.srcPrint === fingerprint(inhaltOhneAnker(node));     // gleicher Inhalt → src gilt wieder
}
```

Offen: Das Layout eines Textblocks (`InlineLayout`) hängt heute am Objekt und müsste für den zweiten Weg aus `src` neu gewonnen werden. Erst angehen, wenn der Test aus dem ersten Haken das Problem bestätigt.

### 1.3 Die zentrale Zusage ist nur an Beispielen getestet

- Der Vertrag verspricht `serializeToTypst(parseTypst(text)) === text` „für jeden Text“ (`typst-conversion.ts:20`).
- Dagegen stehen 130 Testzeilen im Ordner selbst (bei 1638 Zeilen Code) und 25 handgeschriebene Fixtures in `src/editor/editor.typst-conversion.test.ts`.
- Kein Property-Test, kein Fuzzing. Die Doku führt „eigene Tests für `typst-conversion`“ als offen.

**Wie man das behebt:** ein Property-Test über einen Korpus echter `.typ`-Dateien (die eigenen `docs/` und `demo/examples/` genügen für den Anfang) mit drei Invarianten:
1. `serialize(parse(text)) === text`
2. nach einer zufälligen Editor-Transaktion: `parse(serialize(doc))` ist strukturgleich zu `doc`
3. die erzeugten `TextChange`s berühren nur den bearbeiteten Block

So läuft es praktisch ab:

- Der erste Lauf wird Fehlschläge zeigen. Jeder kommt mit dem kleinsten Text und der kleinsten Änderung, die ihn auslöst (der Test verkleinert das Beispiel).
- Jeder Fehlschlag wird ein eigener, benannter Testfall und wird nach der Regel aus 1.2 behoben: `toTypst` reparieren, oder die Parse-Regel gibt `null` zurück.
- Bis alle behoben sind, steht der bekannte Rest in einer Liste erwarteter Fehlschläge; neue Fehlschläge lassen CI scheitern. Die Liste darf nur schrumpfen.
- Jede neue Extension mit einem Node oder Mark läuft automatisch mit, weil das Schema alle eingebauten Nodes enthält.

Das macht jede weitere Vereinfachung an der Konvertierung (V4, V34) erst sicher.

#### Umsetzung V5: Property-Test für die Konvertierung

- [ ] Korpus und Schema mit allen eingebauten Nodes
- [ ] Invariante 1: `serialize(parse(text)) === text`
- [ ] Invariante 2: nach zufälligen Edits ist `parse(serialize(doc))` strukturgleich zu `doc`
- [ ] Invariante 3: Änderungen berühren nur den bearbeiteten Block
- [ ] gefundene Abweichungen als Einzelfälle festhalten und beheben

Vorher: sechs Quelltexte in `typst-conversion.test.ts`, 25 Fixtures in `editor.typst-conversion.test.ts`.

Nachher:

```ts
const corpus = allTypFiles('docs', 'demo/examples');          // echte Dateien
const schema = schemaWithAllBuiltinNodes();

test.each(corpus)('%s druckt sich unverändert', (text) => {
  expect(serializeToTypst(parseTypst(text, schema))).toBe(text);
});

test.each(corpus)('%s: nach zufälligen Edits stimmen Editor und Text überein', (text) => {
  let doc = parseTypst(text, schema);
  for (const seed of seeds(200)) {
    const tr = randomEdit(doc, seed);            // tippen, löschen, Mark setzen, Block teilen
    const printed = serializeToTypst(tr.doc);
    expect(sameStructure(parseTypst(printed, schema), tr.doc)).toBe(true);     // Invariante 2
    expect(changedBlocks(text, printed)).toBeWithin(touchedBlocks(tr));        // Invariante 3
    doc = tr.doc;
  }
});
```

Invariante 2 ist die Prüfung, die der Editor zur Laufzeit nicht macht. Jeder Fehlschlag ist ein Fall, in dem Editor und Text heute still auseinanderlaufen.

### 1.4 Fremde Änderungen werden als ein zusammenhängender Ersatz angewandt

- `findDiffStart`/`findDiffEnd` liefern genau einen Bereich (`typst-conversion-impl.ts:141-150`).
- Eine Änderung an zwei entfernten Stellen (Label umbenennen, „Alle ersetzen“, zwei entfernte Nutzer) ersetzt alles dazwischen, baut dort die Node-Views neu und verliert Selektionen.

**Vereinfachung:** Die Änderung kommt bereits als `contentChanges` an. Über die Positionskarte lassen sich daraus die betroffenen Blöcke bestimmen und nur diese ersetzen; der Voll-Diff bleibt als Rückfall.

SK: BRAUCHEN WIR DANN VOLL DIFF ÜBERUHAUPT?

**Antwort: Ja, aber nicht mehr im Normalfall.** Er bleibt für die Fälle, in denen es keine verwertbare Änderungsliste gibt:

| Fall | Warum die Änderungsliste nicht reicht |
|---|---|
| Die Grammatik ändert sich (`onDidChangeGrammar`: ein Stil wird deklariert oder entfernt) | Der Text ist gleich, aber andere Stellen werden jetzt anders gelesen. Es gibt keine `contentChanges`. |
| Eine Änderung verschiebt Blockgrenzen (Leerzeile eingefügt oder entfernt, Block geteilt oder verbunden) | Alter und neuer Block lassen sich nicht eins zu eins zuordnen. |
| Die Selbstprüfung aus V35 | Sie fragt gerade „stimmt das Ganze?“, nicht „was hat sich geändert?“. |
| Der Editor ist veraltet (V3: war versteckt, mehrere Änderungen aufgelaufen) | Die einzelnen Änderungen wurden nicht mitgeführt. |

Folgen für die Umsetzung:

- Es entsteht kein neuer Code für den Voll-Diff. Der heutige bleibt, wie er ist, und wird der seltene Weg.
- Er muss dann nicht schnell sein. Die zwei tiefen Kopien (`withoutAnchors`) stören außerhalb des Tastendrucks nicht.
- Weglassen ginge nur, wenn der Editor in diesen vier Fällen das ganze Dokument ersetzt. Dann springen Cursor und Scrollposition; das ist der Zustand, den der Diff verhindert.
- Ob V4 überhaupt nötig ist, entscheidet die Messung: Nach V1 und V3 kann `convert.diff` schon billig genug sein. Dann bliebe von 1.4 nur das Problem „zwei entfernte Stellen“, und das ließe sich auch im Voll-Diff selbst lösen (Blöcke einzeln vergleichen statt ein Bereich).

#### Umsetzung V4: Fremde Änderungen blockweise anwenden

- [ ] Voraussetzung: V5 ist grün
- [ ] Entscheidung nach der Messung von `convert.diff`: blockweise über `contentChanges`, oder nur den Voll-Diff auf mehrere Bereiche erweitern
- [ ] `applyTypstChanges` wendet je `contentChange` den betroffenen Block an, Voll-Diff als Rückfall
- [ ] Test: Änderung an zwei entfernten Stellen lässt Selektion und Node-Views dazwischen stehen

Vorher: ein Diff über das ganze Dokument, ein zusammenhängender Ersatz.

```ts
const current = withoutAnchors(tr.doc, conversions.anchors).content;   // tiefe Kopie
const wanted = withoutAnchors(target, conversions.anchors).content;    // tiefe Kopie
const start = current.findDiffStart(wanted);
if (start !== null) {
  let { a: endA, b: endB } = current.findDiffEnd(wanted)!;
  …
  tr.replace(start, endA, target.slice(start, endB));
}
```

Nachher: die Änderung sagt bereits, wo sie liegt.

```ts
function applyTypstChanges(tr, target, contentChanges) {
  for (const change of contentChanges.sortedDescending()) {
    const old = blockRangeAt(tr.doc, sourceToPos(change.from), sourceToPos(change.to));
    const neu = blockRangeAt(target, sourceToPosAfter(change));
    if (!old || !neu) return applyByFullDiff(tr, target);   // Rückfall: der heutige Weg
    replaceIfDifferent(tr, old, target.slice(neu.from, neu.to));
  }
  copyAnchors(tr, target);   // src, sep, label nur in den berührten Blöcken
}
```

Erst nach V5 angehen; ohne Property-Test ist dieser Umbau riskant.

### 1.5 Zwei Undo-Historien, asymmetrisch

- Der Visual Editor hält fremde Änderungen aus seiner Historie (`visual-editor-impl.ts:209`). Der Source Editor zeichnet jede fremde Herkunft außer „remote“ auf.
- Folge: ⌘Z im Source Editor nimmt auch Visual-Änderungen und „Alle ersetzen“ zurück. Die Doku führt das als offene Frage. Einen Test für Undo über beide Editoren hinweg gibt es nicht.

**Vereinfachung:** eine Regel für beide Editoren festlegen (jeder Editor macht nur rückgängig, was in ihm getippt wurde) und mit einem Test festhalten.

#### Umsetzung V6: Eine Undo-Regel für beide Editoren

- [ ] Entscheidung: jeder Editor macht nur rückgängig, was in ihm getippt wurde
- [ ] Source Editor: fremde Änderungen nicht in die Historie
- [ ] Sonderfall in `collaboration/source-editor` entfernen
- [ ] Test: Visual tippen, Source tippen, in beiden rückgängig

Vorher: der Source Editor zeichnet jede fremde Änderung auf, außer „remote“ (nur wenn Collaboration aktiv ist).

Nachher: beim Anwenden einer fremden Änderung im Source Editor, wie es der Visual Editor schon tut.

```ts
// Source Editor, Änderung mit origin !== this
view.dispatch({ changes, annotations: Transaction.addToHistory.of(false) });
```

Damit entfällt die Sonderbehandlung in `collaboration/source-editor/source-editor.ts`. Zu entscheiden: „Alle ersetzen“ verliert dann sein ⌘Z im Source Editor und braucht sein eigenes Undo (hat es bereits, `search/model/replace.ts:70`).

---

## 2. Die Extension-Grenze

### 2.1 Das Lezer-Vokabular einer Fremdbibliothek ist faktisch die Extension-API

- Parse-Regeln sind über rohe Zeichenketten adressiert: `syntaxNodes?: Record<string, …>` (`typst-conversion.ts:82`), gespeichert ohne Prüfung (`typst-conversions.ts:42-46`).
- 234 Knotennamen-Literale (`name === 'FuncCall'`, `getChild('Markup')`) in 32 Dateien, 13 Extensions.
- Ein umbenannter Grammatikknoten in `codemirror-lang-typst` lässt eine Regel nie mehr greifen; das Konstrukt wird still zur Raw-Box. Schutz bieten nur die exakte Versionsfestlegung `0.6.0` und die Fixtures.

**Vereinfachung:** Die Knotennamen als typisierte Konstante einmal in `core/typst-syntax` (das Modul existiert bereits, 382 Zeilen), und `addRules` prüft beim Registrieren, dass der Name in der Grammatik vorkommt. Das ist ein Umbenennen und eine Prüfung, kein neues Konzept.

#### Umsetzung V7: Lezer-Knotennamen typisiert und geprüft

- [ ] Konstante `TypstNode` in `core/typst-syntax`, Prüfung gegen die Grammatik beim Laden
- [ ] `syntaxNodes` auf den Typ umstellen
- [ ] Literale in den Extensions ersetzen (234 Stellen)

Vorher:

```ts
// typst-conversion.ts
syntaxNodes?: Record<string, …>;

// typst-conversions.ts
for (const [name, rule] of Object.entries(rules.syntaxNodes ?? {})) add(this.syntaxNodes, name, rule);

// irgendwo in 13 Extensions
if (node.name === 'FuncCall' && …)
```

Nachher:

```ts
// core/typst-syntax/typst-syntax.ts
export const TypstNode = { FuncCall: 'FuncCall', Heading: 'Heading', Named: 'Named', … } as const;
export type TypstNodeName = keyof typeof TypstNode;
const known = new Set(typstParser.nodeSet.types.map((type) => type.name));
for (const name of Object.keys(TypstNode)) if (!known.has(name)) throw new Error(`Grammatik kennt ${name} nicht`);

// typst-conversion.ts
syntaxNodes?: Partial<Record<TypstNodeName, …>>;

// Extensions
if (node.name === TypstNode.FuncCall && …)
```

Ein Grammatik-Update, das einen Knoten umbenennt, scheitert dann beim Laden und beim Typecheck statt still.

### 2.2 Versteckte Kopplung über Schema-Namen

- Rund 100 Zugriffe der Form `schema.nodes.x`, `type.name === '…'`, `isActive('…')` in 18 Extensions.
- Schärfster Fall: `labels` kennt `figure`, `figureCaption`, `table` samt der Annahme „die Bildunterschrift ist Kind 1“ (`src/extensions/labels/visual-editor/caption-labels.ts:34,54,67`, `label-tags.ts:251,262-263`).
- Weitere: `math` und `lists` erzeugen `rawBlock`/`rawInline` des Hosts; `tables` prüft `rawInline`; `headings` liest Regeln aus `rawBlock`.
- Die Lint-Regel prüft nur Importe (`eslint.config.js:47-50`). Aufrufe fremder Kommando-Ids gibt es dagegen nicht.

**Vereinfachung:** Die Regel „nie voneinander abhängen“ ersetzen durch „Abhängigkeiten sind erklärt und gerichtet“. Dann exportiert `figures` eine Funktion „Bildunterschrift dieses Knotens“, und `labels` ruft sie auf, statt Schema-Namen zu raten. Das ist VS Codes eigenes Modell (`extensionDependencies` und exportierte API).

#### Umsetzung V9: Erklärte Abhängigkeiten zwischen Extensions

- [x] Entscheidung (SK, 2026-12-26): Extensions dürfen voneinander abhängen, wenn klar ist, wie
- [ ] die Form festlegen („klar, wie“): Vorschlag unten; SK nennt als Vorbild den eigenen Rewrite von Schild Gateway, der hier nicht vorliegt und noch abzugleichen ist
- [ ] Lint-Regel `extensionDependencies`, Zyklen verboten
- [ ] `context.extension(id)` für die exportierte API einer Extension
- [ ] `labels` nutzt Funktionen von `figures` statt Schema-Namen
- [ ] übrige Zugriffe auf fremde Nodes durchgehen (`math`, `lists`, `tables`, `headings`, `invisibles`)
- [ ] Konventionen und Extension-Kapitel der Doku anpassen

Vorher: `labels` rät die Struktur von `figures`.

```ts
// extensions/labels/visual-editor/caption-labels.ts
const caption = figure?.type.name === 'figure' && !figure.attrs.label ? figure.maybeChild(1) : null;
…
if (node.type.name === 'figureCaption' && parent?.type.name === 'figure' && !parent.attrs.label && index === 1) {

// extensions/labels/visual-editor/label-tags.ts
if (node.type.name !== 'figure') return '';
return node.firstChild?.type.name === 'table' ? 'tab:' : 'fig:';
```

Nachher: `figures` sagt es selbst.

```ts
// extensions/figures/figures.ts (Eintrittsdatei)
export function captionOf(node: Node): Node | null { … }       // kennt „Kind 1“
export function figureKind(node: Node): 'table' | 'figure' | null { … }

// extensions/labels/visual-editor/caption-labels.ts
import { captionOf, figureKind } from '../../figures/figures';
const caption = !figure.attrs.label ? captionOf(figure) : null;

// eslint.config.js
export const extensionDependencies = { labels: ['figures'], gitlab: ['collaboration'], guests: ['collaboration'] };
// Regel: extensions/<a>/ darf extensions/<b>/<b>.ts importieren, wenn b in extensionDependencies[a]; keine Zyklen
```

Preis: `labels` ohne `figures` zu laden geht dann nicht mehr. Heute geht es nur scheinbar.

Vorschlag, was „klar, wie“ heißt (vier Regeln, alle per Lint oder beim Start prüfbar):

1. **Erklärt:** Jede Abhängigkeit steht in einer Liste (`extensionDependencies`). Ein Import ohne Eintrag ist ein Lint-Fehler.
2. **Gerichtet:** keine Zyklen; die Liste ergibt die Reihenfolge der Aktivierung.
3. **Nur über die Eintrittsdatei:** Importiert wird `extensions/<b>/<b>.ts`, nie eine Datei darunter. Was dort exportiert ist, ist die API der Extension.
4. **Beim Start geprüft:** Fehlt eine benötigte Extension in der Liste von `createEditor`, bricht der Start mit einer Meldung ab, die beide Namen nennt.

### 2.3 Die Regel treibt die Host-API in die Breite

- `WindowApi` hat 34 Mitglieder; über alle Hosts gibt es rund 32 `register…`/`create…`-Punkte.
- Sechs davon haben genau einen Nutzer in `src/extensions` (per `grep` nachgezählt):

| Erweiterungspunkt | einziger Nutzer |
|---|---|
| `registerEditorHeaderFooter` | file-navigation |
| `registerImportSource` | mermaid |
| `registerPdfExportOption` | comments |
| `registerRenderer` | preview-html |
| `registerSourceControl` | collaboration |
| `createPageOverlay` | preview-sync |

- Dazu kommen „Briefkasten“-Paare, bei denen der Host nur ablegt und genau eine Extension liest: `getSearchProviders` (search-everywhere), `pdfExportOptions()` (pdf-export), `getHelpSheets` (help), `getFileIcon` (files), `setZoom`/`setActiveRenderer` (preview-controls), `engineMemory` (devtools).
- Nur für Collaboration existieren: `window.setUser`, `ProgressLocation.EditingArea`, `data-background` an der Titelleiste, `setRawBoxDecorations`, `FileStat.warning`.

**Folge:** Feature-Vokabular (`SearchProvider`, `HelpSheet`, `PdfExportOption`, `ImportSource`) wird Host-Vertrag. Das widerspricht den eigenen Regeln „Hosts halten nur Mechanismus“ und „eine Host-Funktion mit einem Nutzer wandert in die Extension“ (`docs/40_architecture/04_conventions.typ`).

**Maßstab (SK):** Ein Erweiterungspunkt bleibt im Host, wenn er als Teil eines „Editor-Hosts“ allgemein sinnvoll ist. Dient er nur dazu, zwei Extensions zu koppeln, kommt er raus.

Als Prüffrage je Punkt: Bietet der Host hier einen Ort, eine Fähigkeit oder einen Zustand, den er selbst besitzt (ein Platz in der Oberfläche, der Text, die Dateien, der Compiler)? Dann bleibt er, auch mit nur einem Nutzer. Oder legt der Host nur etwas ab, das eine bestimmte Extension später abholt, und kennt dafür deren Begriffe? Dann raus.

**Vorschlag: bleibt im Host**

| Punkt | Warum allgemein | Nutzer heute |
|---|---|---|
| `commands.registerCommand`, `window.registerMenuItem`, `showContextMenu`, `getMenuItems` | Kommandos und Menüs sind der Kern jedes Editor-Hosts | fast alle |
| `window.registerSidePanel`, `registerTitleBarItem`, `registerStatusBarItem`, `registerEditorProvider`, `registerStyleSheet` | Plätze in der Oberfläche, die der Host besitzt | je 2–5 |
| `window.show…Message`, `showQuickPick`, `showInputBox`, `withProgress` (auch `ProgressLocation.EditingArea`) | Dialoge und Fortschritt des Fensters | viele; `EditingArea` nur collaboration, aber ein Ort des Hosts |
| `window.registerFileDecorationProvider`, `workspace.registerFileSystemProvider`, `FileStat.warning` | Dateien und ihr Zustand gehören dem Host | 2–3 |
| `window.setUser` / `window.user` | „wer sitzt davor“ ist Zustand des Fensters | collaboration, spreadsheets; comments liest |
| `languages.registerDocumentLinkProvider`, `…DropEditProvider`, `…PasteEditProvider` | Sprachdienste nach VS-Code-Muster | je 5–7 |
| `scm.registerSourceControl` | ein Anbieter, aber mehrere Abnehmer (`source-control`, `changes`) und ein allgemeines Konzept | collaboration |
| `visualEditor.registerNode`, `registerMark`, `registerTiptapExtension`, `registerSubmenu`, `registerFloatingBar`, `registerCompletionItemProvider`, `registerHighlightProvider`, `registerRawBoxRenderer`, `registerRawBoxBehavior` | was der Visual Editor zeigt und wie er sich verhält | je 2–4 und mehr |
| `sourceEditor.registerCodeMirrorExtension` | dasselbe für den Source Editor | viele |
| `preview.registerRenderer` | was die Vorschau zeigt, ist Sache der Vorschau | preview-html |
| `preview.registerViewOption`, `registerPaneOverlay`, `createPageOverlay` | Plätze und Optionen der Vorschau | 1–4 |
| `window.registerEditorHeaderFooter` | ein Platz über und unter dem Editor | file-navigation |
| `onDidLoad`, `onDidCrash`, Diagnosen | Ereignisse des Compilers; wandern mit V11 vom Preview-Host zum `Compiler` | preview-progress, diagnostics |

**Vorschlag: raus aus dem Host (koppelt nur Extensions)**

| Punkt | Wer legt ab, wer holt ab | Wohin |
|---|---|---|
| `window.registerSearchProvider` / `getSearchProviders`, samt `SearchProvider` und `SearchItem` | 9 Extensions legen ab, nur `search-everywhere` liest | `search-everywhere` exportiert `registerProvider` |
| `languages.registerHelpSheet` / `getHelpSheets`, samt `HelpSheet` | 4 legen ab, nur `help` liest | `help` exportiert `registerSheet` |
| `preview.registerPdfExportOption` / `pdfExportOptions()` | `comments` legt ab, nur `pdf-export` liest | `pdf-export` exportiert `registerOption` |
| `languages.registerImportSource` | `mermaid` legt ab, nur `imports` liest | `imports` exportiert `registerSource` |
| `window.getFileIcon` | liest nur `files` | prüfen, wer die Icons liefert; wenn nur `files` sie zeichnet, dorthin |
| `preview.engineMemory` | liest nur `devtools` | entfällt mit V32, oder wird ein Feld des `Compiler` (V11) |

**Vorschlag: weder noch, sondern anders lösen**

| Punkt | Vorschlag |
|---|---|
| `preview.setZoom`, `setActiveRenderer`, `setViewOptionValues` (nur `preview-controls`) | `preview-controls` ist die Toolbar der Vorschau, also Teil des Preview-Hosts. Extension in den Host zurückführen; die drei Setter werden privat. |
| `setRawBoxDecorations` (nur collaboration, für fremde Cursor in Raw-Boxen) | Die Raw-Box ist bereits ein CodeMirror-Kontext (`editor: 'rawBox'` in `source-editor.ts:39`). Prüfen, ob die Cursor über `registerCodeMirrorExtension` für diesen Kontext gehen; dann entfällt der Sonderweg. |
| `data-background` an Titelleisten-Elementen (nur Gast-Modus) | Die Fähigkeit ist allgemein (VS Codes `StatusBarItem.backgroundColor`), die Form nicht: als Feld der Registrierung statt als DOM-Attribut, das der Host heimlich liest. |

Unsicher bin ich bei `registerEditorHeaderFooter` und `createPageOverlay`: je ein Nutzer, aber beides sind Plätze des Hosts. Ich habe sie unter „bleibt“ einsortiert.

**Was dafür nötig ist:** Extensions müssen einander erklärt benutzen dürfen (V9 unter 2.2; von SK grundsätzlich bejaht, „wenn klar ist wie“). Die Punkte aus der zweiten Tabelle wandern dann in die Extension, die sie liest (V10).

#### Umsetzung V10: Kopplungs-Punkte aus dem Host in die lesende Extension

- [ ] Voraussetzung: V9 (die Form der Abhängigkeit steht fest)
- [ ] Entscheidung: die drei Tabellen oben durchgehen und je Punkt bestätigen oder umsortieren
- [ ] `SearchProvider` nach `search-everywhere`
- [ ] `HelpSheet` nach `help`
- [ ] `PdfExportOption` nach `pdf-export`
- [ ] `ImportSource` nach `imports`
- [ ] `getFileIcon` klären, ggf. nach `files`
- [ ] `preview-controls` in den Preview-Host zurückführen, Setter privat
- [ ] `setRawBoxDecorations` durch `registerCodeMirrorExtension` für `rawBox` ersetzen, falls möglich
- [ ] Titelleisten-Tönung als Feld der Registrierung
- [ ] `engineMemory` entfällt mit V32 (Devtools) oder geht an den `Compiler`

Vorher: der Host trägt Vokabular, das nur eine Extension liest.

```ts
// hosts/window/window.ts (rund 40 Zeilen Vertrag)
export interface SearchProvider { id; label; prefix?; order?; provideItems(query, token) }
export interface SearchItem extends QuickPickItem { accept() }
interface WindowApi {
  registerSearchProvider(provider: SearchProvider): Disposable;
  getSearchProviders(): readonly SearchProvider[];      // liest nur search-everywhere
}

// extensions/headings
window.registerSearchProvider(headingSearch(...));
```

Nachher:

```ts
// extensions/search-everywhere/search-everywhere.ts
export interface SearchProvider { … }
export function searchEverywhere(): Extension & { registerProvider(provider: SearchProvider): Disposable }

// extensions/headings (hängt erklärt von search-everywhere ab)
context.extension('searchEverywhere').registerProvider(headingSearch(...));
```

Dasselbe Muster für:

| Heute im Host | Nachher in |
|---|---|
| `languages.registerHelpSheet` / `getHelpSheets` | `help` |
| `preview.registerPdfExportOption` / `pdfExportOptions()` | `pdf-export` |
| `languages.registerImportSource` | `imports` |
| `window.getFileIcon` | `files` |
| `preview.engineMemory` | entfällt mit Devtools außerhalb des Bundles (V32) |

`context.extension(id)` ist VS Codes `extensions.getExtension(id).exports`.

### 2.4 Die Reihenfolge der Liste ist ein versteckter Eingang

- [ ] Umsetzung: V8
- [ ] Entscheidung: Beiträge zum Visual Editor live wie beim Source Editor, oder den Unterschied dokumentieren

- `src/editor/editor.ts:236` sagt „the order carries no meaning“; neun Zeilen später steht `// first: its basic setup's keymaps go before the other extensions' CodeMirror keymaps`.
- Zwei gleichnamige Node-Specs werden still zusammengeführt, das spätere `toTypst` gewinnt (`typst-conversions.ts:35-38`).
- Beiträge zum Visual Editor sind ein Schnappschuss bei der Erzeugung (`visual-editor-impl.ts:286`), die zum Source Editor wirken live. Ein zurückgegebenes `Disposable` bedeutet also je Host etwas anderes.

**Vereinfachung:** Doppelte Namen beim Registrieren ablehnen; die Keymap-Reihenfolge über eine Priorität ausdrücken, wie überall sonst.

#### Umsetzung V8: Doppelte Specs ablehnen, Priorität statt Listenreihenfolge

- [ ] prüfen, ob das Zusammenführen gleichnamiger Specs heute genutzt wird
- [ ] doppelte Node-Specs beim Registrieren ablehnen
- [ ] Keymap-Reihenfolge von `code-editing` über Priorität statt Listenposition
- [ ] Kommentar in `editor.ts` („order carries no meaning“) stimmt wieder

Vorher:

```ts
private addNode(spec: DocumentNodeSpec): void {
  const merged = this.nodes.get(spec.name);
  this.nodes.set(spec.name, { ...merged, ...spec, typst: { ...merged?.typst, ...spec.typst } });
}

// editor.ts
return [
  // first: its basic setup's keymaps go before the other extensions' CodeMirror keymaps
  codeEditing(),
  …
```

Nachher:

```ts
private addNode(spec: DocumentNodeSpec): void {
  if (this.nodes.has(spec.name)) throw new Error(`Node ${spec.name} ist zweimal registriert`);
  this.nodes.set(spec.name, spec);
}

// code-editing: die Reihenfolge steht am Beitrag, nicht in der Liste
sourceEditor.registerCodeMirrorExtension({}, Prec.high(keymap.of(basicKeymaps)));
```

Falls das Zusammenführen heute gewollt genutzt wird (eine Extension ergänzt den Node einer anderen), ist das genau ein Fall für V9.

### 2.5 Die öffentliche Extension-API ist nur aus dem Quelltext benutzbar

- `vite.lib.config.ts` hat keine `external`-Einträge; alle Abhängigkeiten werden gebündelt.
- `src/index.ts` exportiert Verträge mit Typen aus `@tiptap/core`, `@tiptap/pm`, `@codemirror/state`, `@lezer/common` und `yjs`.
- Eine fremde Extension, die `registerTiptapExtension` aufruft, bringt eine zweite Tiptap-Instanz mit. Für Yjs räumt die Doku das ein.

**Entscheidung (SK, 2026-12-26): Die Extension-API ist vorerst nur intern und von außen nicht nutzbar.**

Was daraus folgt:

- Öffentlich bleiben `createEditor`, das Custom Element, die Optionen, die Ereignisse am Handle und die fertigen Extension-Fabriken, die ein Einbetter nur hinzufügt (`collaboration(...)`).
- Die Verträge der Hosts (`ExtensionContext`, `WindowApi`, `VisualEditorContributions`, …) werden nicht mehr exportiert. Damit verlassen auch die Typen von Tiptap, ProseMirror, CodeMirror und Lezer die öffentliche Fläche, und das Bündeln ohne `external` ist kein Problem mehr.
- Die API darf sich frei ändern. Das macht V9 und V10 billig: niemand außerhalb des Repos hängt daran.
- Offen bleibt `collaboration({ doc })`: Diese Option reicht ein `Y.Doc` des Einbetters herein und braucht dessen Yjs-Instanz. Entweder Yjs als einzige Peer-Abhängigkeit, oder die Option entfällt vorerst.

#### Umsetzung V37: Extension-API intern

- [x] Entscheidung (SK): intern
- [ ] `src/index.ts`: Export der Host-Verträge und des Typs `Extension` entfernen
- [ ] Option `extensions` von `createEditor`: auf Auswahl und Reihenfolge der eingebauten Extensions beschränken, oder entfernen
- [ ] Entscheidung: `collaboration({ doc })` behalten (Yjs als Peer-Abhängigkeit) oder streichen
- [ ] README („Every feature is an extension“) und `03_extensions.typ` als interne Entwicklerdoku kennzeichnen; das Beispiel „eigene Extension von der Host-Seite“ entfernen
- [ ] `30_configuration/02_embedding.typ` auf die verbleibende öffentliche Fläche prüfen

Vorher:

```ts
// src/index.ts (116 Zeilen), gekürzt
export { createEditor, type Editor, type EditorOptions } from './editor/editor';
export { EditorElement, defineEditorElement, type EditorChangeDetail } from './editor-element/editor-element';
export type { ExtensionContext, ExtensionContributions, Memento, Extension } from './hosts/extension-host/extension-host';
export type { Command, Commands, MenuContext, MenuItem } from './hosts/commands/commands';
export { SOURCE_EDITOR, type CodeMirrorContext, type CodeMirrorSelector, type SourceEditorContributions } from './hosts/source-editor/source-editor';
export { VISUAL_EDITOR, chainCommand, insertTypst, registerChainButton, setRawBoxDecorations } from './hosts/visual-editor/visual-editor';
…                                                     // window, scm, workspace, languages, preview
export { collaboration, type CollaborationOptions } from './extensions/collaboration/collaboration';

// Einbetter
createEditor(host, { extensions: (builtins) => [...builtins, myExtension()] });
```

Nachher:

```ts
// src/index.ts
export { createEditor, type Editor, type EditorOptions } from './editor/editor';
export { EditorElement, defineEditorElement, type EditorChangeDetail } from './editor-element/editor-element';
export { type FileChange, FileContent, type ProjectFiles } from './core/project/project';
export { ProjectPath } from './core/paths/paths';
export type { User } from './core/user/user';
export { collaboration, type CollaborationOptions } from './extensions/collaboration/collaboration';
// alles aus ./hosts/… entfällt; was die Optionen und Ereignisse an Typen brauchen, bleibt
```

Welche `core`-Typen bleiben müssen, ergibt sich aus `EditorOptions` und den Ereignissen; das habe ich nicht einzeln abgeglichen. Ob der Einbetter weiter eingebaute Extensions abwählen kann und in welcher Form, ist der zweite Haken oben.

---

## 3. Compiler und Preview

### 3.1 Der Compiler gehört einer DOM-Ansicht

- `Preview` erzeugt den `EngineWorker` in seinem Konstruktor (`src/hosts/preview/preview-impl.ts:131`), der ein Container-Element verlangt.
- Alles, was ein Compile-Ergebnis braucht, geht über `context.preview`: Diagnosen, `preview.exportPdf`, `preview.snippet` für Box-Bilder, Preview-Sync, und `collaboration.ts:86` liest Preview-Diagnosen, um fehlende Dateien vom Server zu holen.
- Eine zustandsbehaftete Engine bedient Seiten, HTML und PDF. Für ein PDF werden Quellen überschrieben und danach zurückgesetzt (`files.worker.ts:28-44`); im HTML-Modus wird ein zweites Mal kompiliert, nur damit Box-Bilder funktionieren (`preview-impl.ts:413-419`).

**Folge:** `PreviewContributions` mischt Ansicht (Zoom, Overlays) mit Compiler (Diagnosen, PDF, Boxen). Jede weitere Ausgabeart vervielfacht die Sonderfälle.

**Vereinfachung:** Den Compiler als Modul ohne DOM herauslösen (`core/typst-engine` existiert bereits und ist der natürliche Ort): `compile(files, main)` liefert Diagnosen und Seiten, dazu `exportPdf`, `html`, `boxes`. Der Preview-Host wird ein Abnehmer unter mehreren. Das entfernt die Briefkasten-Mitglieder aus 2.3 gleich mit.

#### Umsetzung V11: Compile-Dienst ohne DOM

- [ ] `Compiler` in `core/typst-engine`, besitzt den Worker, hört auf das Projekt
- [ ] `context.compiler` im `ExtensionContext`
- [ ] Diagnosen umstellen
- [ ] PDF-Export als eigener Auftrag, ohne Quellen zu überschreiben
- [ ] Box-Bilder umstellen
- [ ] Collaboration (fehlende Dateien nachladen) umstellen
- [ ] Compiler-Mitglieder aus `PreviewContributions` entfernen, `#compile()` aus `widget.ts`

Vorher:

```ts
// hosts/preview/preview-impl.ts
class Preview {
  constructor(container: HTMLElement, …) {
    this.engine = new EngineWorker({ onDidLoad, onDidCrash });
    …
  }
  update(files, main) { … }          // kompiliert
  exportPdf(options) { … }           // überschreibt Quellen, setzt sie zurück
  snippet(range, text) { … }         // Box-Bilder
  onDidChangeDiagnostics            // Diagnosen
}

// extensions/diagnostics, pdf-export, rendered-boxes, collaboration
context.preview.onDidChangeDiagnostics(…)
context.preview.exportPdf(…)
context.preview.snippet(…)
```

Nachher:

```ts
// core/typst-engine/typst-engine.ts (ohne DOM, besitzt den Worker)
class Compiler {
  constructor(project: Project) { … }             // hört selbst auf onDidChangeFile
  readonly onDidCompile: Event<Compilation>;      // { pages, diagnostics, version }
  exportPdf(options): Promise<Uint8Array>;        // eigener Auftrag, kein Überschreiben und Zurücksetzen
  html(): Promise<HtmlResult>;
  boxes(range): Promise<Box[]>;
}

// ExtensionContext
context.compiler.onDidCompile(({ diagnostics }) => …)     // diagnostics, collaboration
context.compiler.exportPdf(…)                             // pdf-export

// hosts/preview: nur noch Ansicht
class Preview { constructor(container, compiler: Compiler) { compiler.onDidCompile((c) => this.show(c.pages)); } }
```

`widget.ts` verliert `#compile()`; `PreviewContributions` verliert die Compiler-Mitglieder.

### 3.2 Jeder Compile ist projektweit und nicht abbrechbar

- [ ] Umsetzung: V12, V13, V14
- [ ] Entscheidung: Abbruch-Nachricht im Worker-Protokoll nötig? (nach der Messung von `compile.queued`)

- `widget.ts:179`: `this.#preview.update(this.project.files(), this.project.main)` bei jeder Dateiänderung.
- Nur Binärdateien werden dedupliziert; jede Textdatei geht bei jedem Compile als ganzer String an den Worker (`worker.ts:113-127`).
- Die Engine rendert alle Seiten als SVG in einen JSON-String (`crates/typst-engine/src/lib.rs:290-312`); der Worker filtert bekannte Seiten erst danach. Die Doku nennt 28 MB JSON pro Compile für die eigenen Docs.
- Das Protokoll kennt keine Abbruch-Nachricht (`protocol.ts:21-31`).
- Ein Box-Bild ist das SVG der ganzen Seite mit zugeschnittenem `viewBox`, pro Box und Compile neu kodiert und dekodiert (`pages/snippet.ts:28-34`).

**Vereinfachung:**
- Texte wie Binärdateien nur bei Änderung senden; die Information liegt als `onDidChangeFile` vor.
- Seiten-Hashes in Rust bilden und nur geänderte Seiten zurückgeben, statt erst alles zu rendern.
- Box-Bilder aus dem Seiten-SVG im DOM ausschneiden, statt sie über `data:`-URLs zu schicken.

#### Umsetzung V12: Texte nur bei Änderung an den Worker

- [ ] `FileSender` vergleicht auch Texte
- [ ] Worker behält unveränderte Texte
- [ ] `compile.bytesIn` vorher und nachher messen

Vorher:

```ts
for (const [path, content] of Object.entries(files)) {
  if (typeof content === 'string') {
    encoded[path] = content;                // jede Textdatei, jeder Compile
    continue;
  }
  encoded[path] = this.sent.get(path) === content ? null : content;
  sent.set(path, content);
}
```

Nachher: Strings sind unveränderlich, derselbe Vergleich genügt.

```ts
for (const [path, content] of Object.entries(files)) {
  encoded[path] = this.sent.get(path) === content ? null : content;
  sent.set(path, content);
}
```

Der Typ von `sent` wird `Map<string, FileContent>`. Noch besser mit V11: der `Compiler` hört auf `onDidChangeFile` und sendet nur die geänderte Datei, statt `project.files()` bei jeder Änderung neu aufzubauen und zu sortieren.

#### Umsetzung V13: Seiten-Hashes in Rust

- [ ] Hash je Seite in der Engine
- [ ] nur geänderte Seiten als SVG rendern und zurückgeben
- [ ] Filter im Worker (`hashed.ts`) entfernen
- [ ] `compile.svg` und `compile.bytesOut` vorher und nachher messen

Vorher:

```rust
// crates/typst-engine/src/lib.rs, sinngemäß
let pages: Vec<String> = document.pages.iter().map(svg).collect();   // alle Seiten
serde_json::to_string(&CompileResult { pages, … })                   // ein JSON-String
```

```ts
// Worker: wirft danach die bekannten Seiten wieder weg (hashed.ts)
```

Nachher:

```rust
let hashes: Vec<u128> = document.pages.iter().map(hash_frame).collect();
let changed = hashes.iter().enumerate().filter(|(i, h)| known.get(*i) != Some(h));
let pages = changed.map(|(i, _)| (i, svg(&document.pages[i]))).collect();   // nur geänderte rendern
CompileResult { hashes, pages, … }
```

Der Worker merkt sich `known` pro Sitzung und gibt es beim Compile mit. Das entfernt laut Doku 28 MB JSON pro Compile bei den eigenen Docs.

#### Umsetzung V14: Box-Bilder ohne `data:`-URL

- [ ] `#svgView` in `<img>` in Chrome, Firefox und Safari prüfen
- [ ] eine Blob-URL je Seite und Compile
- [ ] Box-Abfragen je Compile zu einer Anfrage zusammenlegen

Vorher, pro Box und Compile:

```ts
// hosts/preview/pages/snippet.ts
const cropped = pageSvg.replace(/viewBox="[^"]*"/, `viewBox="${x} ${y} ${w} ${h}"`);   // ganze Seite
// extensions/rendered-boxes
img.src = 'data:image/svg+xml,' + encodeURIComponent(cropped);                         // ganze Seite kodiert
```

Nachher: eine Blob-URL pro Seite und Compile, viele Boxen teilen sie sich.

```ts
const url = pageUrl(page);                       // URL.createObjectURL einmal pro geänderter Seite
img.src = `${url}#svgView(viewBox(${x},${y},${w},${h}))`;
```

Zu prüfen: `#svgView` in `<img>` in allen drei Browsern. Alternative ohne dieses Risiko: `<svg><use href="#seite-3"/></svg>` mit `viewBox`, wenn die Seite ohnehin im DOM liegt.

---

## 4. Schreiben, Speichern, Fehler

### 4.1 Keine Transaktion, zwei Schreibwege, kein Speicher-Konzept

- `Project.apply` nimmt genau eine `FileChange`; `workspace.applyEdit` ebenso, mit asynchronem Veto des Hosts (`workspace-impl.ts:58-68`).
- Ein Ordner-Verschieben läuft in einer Schleife und bricht bei der ersten Ablehnung ab, ohne zurückzurollen (`src/extensions/files/window/file-panel.ts:257-265`).
- Extensions schreiben auch direkt in Dokumente und umgehen damit Readonly-Prüfung und Veto: `labels/model/label-index.ts:43`, `search/model/replace.ts:70,154`, `styles/window/style-search.ts:44`, `images/images.ts:83`, `headings/headings.ts:26`.
- Ein Konzept für „ungespeichert“ gibt es nicht. Der Einbetter bekommt `onDidChangeFiles` mit dem vollen Text bei jedem Tastendruck und entprellt selbst.

**Folge (abgeleitet, nicht nachgestellt):** Ein Gast-Client zeigt Dateien als schreibgeschützt, aber „Alle ersetzen“ oder das Umbenennen eines Labels kann trotzdem hineinschreiben; erst der Server lehnt ab.

**Vereinfachung:** `workspace.applyEdit` nimmt eine Liste von Änderungen (Datei- und Textänderungen), prüft alle vorab und wendet sie dann an, wie VS Codes `WorkspaceEdit`. Das ist der einzige Schreibweg für Extensions; `document.change` bleibt den Editoren und der Textbindung vorbehalten. Damit sind halbe Ordner-Operationen und der umgehbare Schreibschutz in einem Schritt erledigt.

#### Umsetzung V15: Ein Schreibweg: `applyEdit` mit Liste

- [ ] `workspace.applyEdit` nimmt eine Liste aus Datei- und Textänderungen, alles oder nichts
- [ ] Ordner-Verschieben, -Umbenennen und -Löschen als eine Änderung
- [ ] `labels` (Referenzen umbenennen) umstellen
- [ ] `search` (Ersetzen und dessen Undo) umstellen
- [ ] `styles`, `images`, `headings` umstellen
- [ ] Lint-Regel gegen `document.change` außerhalb der Editoren und der Textbindung

Vorher:

```ts
// workspace-impl.ts: eine Änderung
async applyEdit(change: FileChange): Promise<string | null> { … }

// files/window/file-panel.ts: Ordner verschieben
for (const change of changes) {
  const error = await this.options.onChange(change);
  if (!error) continue;
  return error;                       // die vorherigen sind schon angewandt
}

// labels/model/label-index.ts: am Schreibschutz vorbei
document.change(calculateReferenceRenames(document, from, to), RENAME_ORIGIN);
```

Nachher:

```ts
type Edit = FileChange | { kind: 'text'; path: ProjectPath; changes: TextChange[] };

async applyEdit(edits: readonly Edit[], origin?: unknown): Promise<string | null> {
  const problem = first(edits, (edit) => this.#check(edit) ?? this.#readonly(edit));
  if (problem) return problem;
  if (!((await this.options.allowEdit?.(edits)) ?? true)) return 'This change is not allowed here.';
  const late = first(edits, (edit) => this.#check(edit));
  if (late) return late;
  for (const edit of edits) this.#apply(edit, origin);     // synchron, alles oder nichts
  return null;
}

// file-panel.ts
const error = await this.options.onChange(changes);

// label-index.ts
await workspace.applyEdit(renames.map(({ path, changes }) => ({ kind: 'text', path, changes })), RENAME_ORIGIN);
```

Dazu eine Lint-Regel: `document.change(` in `extensions/` nur in `visual-editor/`, `source-editor/` und der Textbindung.

### 4.2 Keine Fehlerisolation

- `ExtensionHost.activate` ruft `extension.activate(...)` ohne `try/catch` (`src/hosts/extension-host/extension-host-impl.ts:28-32`). Eine werfende Extension bricht den Aufbau ab und lässt Worker und DOM zurück.
- `EventEmitter.fire` fängt nichts (`src/core/event-emitter/event-emitter.ts:17`); ein werfender Listener lässt alle späteren leer ausgehen.
- `TypstDocument.tell` leert die Warteschlange im `finally` (`typst-document.ts:66-72`). Eine Ausnahme verwirft also still die noch wartenden Änderungsereignisse, und Editoren weichen vom Text ab.

**Vereinfachung:** in `fire` pro Listener fangen und melden; in `activate` pro Extension fangen, die Extension abschalten und eine Meldung zeigen. Zwei kleine Stellen mit großer Wirkung.

#### Umsetzung V16: Fehlerisolation

- [ ] `try/catch` je Listener in `EventEmitter.fire`
- [ ] `try/catch` je Extension in `ExtensionHost.activate`, mit Meldung und Aufräumen
- [ ] `queued.length = 0` in `TypstDocument.tell` entfernen
- [ ] Test: werfende Extension, werfender Listener

Vorher:

```ts
// core/event-emitter
fire(value: T): void {
  for (const listener of [...this.#listeners]) if (this.#listeners.has(listener)) listener(value);
}

// hosts/extension-host
for (const extension of extensions) {
  …
  extension.activate(this.#context(extension.id, subscriptions));
}

// core/typst-document
try {
  for (let next = this.queued.shift(); next; next = this.queued.shift()) this.changed.fire(next);
} finally {
  this.telling = false;
  this.queued.length = 0;             // verwirft wartende Ereignisse nach einer Ausnahme
}
```

Nachher:

```ts
fire(value: T): void {
  for (const listener of [...this.#listeners]) {
    if (!this.#listeners.has(listener)) continue;
    try { listener(value); } catch (error) { reportError(error); }
  }
}

for (const extension of extensions) {
  try {
    extension.activate(this.#context(extension.id, subscriptions));
  } catch (error) {
    Disposable.from(...subscriptions).dispose();
    this.options.window.showErrorMessage(`${extension.id} konnte nicht starten`);
    reportError(error);
  }
}
```

Mit dem `try/catch` in `fire` wirft die Schleife in `tell` nicht mehr; das `queued.length = 0` wird überflüssig.

### 4.3 Speicherschlüssel hängen am Pfad der Hauptdatei

- `zwf:${project.main}:…` (`widget.ts:58`, `extension-host-impl.ts:50`), Vorgabe `/main.typ`. Zwei Projekte im selben Browser teilen sich Layout und Arbeitsbereichszustand.

**Vereinfachung:** eine Projekt-Id als Option von `createEditor`.

#### Umsetzung V17: Projekt-Id für Speicherschlüssel

- [ ] Option `projectId` in `createEditor`
- [ ] Speicherschlüssel in `widget.ts` und `extension-host-impl.ts` umstellen
- [ ] `app/` und Demo übergeben eine Id

Vorher:

```ts
StorageMemento.of(doc, 'sessionStorage', `zwf:${project.main}:workbench:`)
StorageMemento.of(doc, 'sessionStorage', `zwf:${project.main}:${id}:`)
```

Nachher:

```ts
createEditor(element, { projectId: 'gitlab:demo/report@main', … })     // Vorgabe: Pfad der Hauptdatei wie bisher
StorageMemento.of(doc, 'sessionStorage', `zwf:${options.projectId}:workbench:`)
```

---

## 5. Collaboration (Client)

### 5.1 Vier Produkte unter einer Id

Rund 3100 Zeilen ohne Tests: Yjs-Bindung und Verbindung (ca. 665), Präsenz und Cursor (ca. 630), GitLab-Quellcodeverwaltung (ca. 530), Gäste und Teilen (ca. 510), Konto und Anmeldung (ca. 250), Protokoll (249).

- Zwischen diesen Teilen gilt die Extension-Regel nicht, weil sie dieselbe Id tragen.
- Die Konvention „`model/` ohne Yjs“ wird gebrochen: `collaboration/model/model.ts:1-3` importiert Hocuspocus und Yjs. Der Lint verbietet Yjs nur in `core`.
- Weil `model/` keine Hosts importieren darf, bildet `GitLabSourceControl` die Formen des `scm`-Hosts von Hand nach (`gitlab-source-control.ts:205-216`).

**Vereinfachung:** in drei Extensions teilen: `collaboration` (Sync und Präsenz), `gitlab` (Quellcodeverwaltung, Ordner-Räume), `guests`. Mit der gelockerten Regel aus 2.3 dürfen die letzten beiden von der ersten abhängen.

#### Umsetzung V18: Collaboration in drei Extensions

- [ ] Voraussetzung: V9 ist entschieden
- [ ] `CollaborationApi` als exportierte Schnittstelle
- [ ] `gitlab` herauslösen (Quellcodeverwaltung, History, Ordner-Räume, Asset-Sync)
- [ ] `guests` herauslösen
- [ ] nachgebildete `scm`-Formen in `GitLabSourceControl` durch die des Hosts ersetzen

Vorher:

```
extensions/collaboration/        3059 Zeilen
  model/      Yjs, Hocuspocus, GitLab-Quellcodeverwaltung, Ordner-Räume
  guests/     Teilen, Gast-Modus
  window/     Konto, Titelleiste, Ordner-Warnungen
  account.ts, gitlab-history.ts, room-protocol.ts, …
```

Nachher:

```
extensions/collaboration/        Verbindung, Textbindung, Präsenz, Cursor, Konto
extensions/gitlab/               Quellcodeverwaltung, History, Ordner-Räume, Asset-Sync   (hängt von collaboration ab)
extensions/guests/               Teilen, Gast-Modus, Schreibschutz                        (hängt von collaboration ab)
```

```ts
// extensions/collaboration/collaboration.ts
export interface CollaborationApi { readonly ydoc: Y.Doc; readonly room: string; readonly onDidEnd: Event<Reason> }

// extensions/gitlab/gitlab.ts
activate(context) {
  const { ydoc, room } = context.extension('collaboration');
  context.scm.registerSourceControl(new GitLabSourceControl(ydoc.getMap('meta'), …));
}
```

`GitLabSourceControl` liegt dann nicht mehr in einem `model/`, darf den `scm`-Host importieren und muss dessen Formen nicht mehr von Hand nachbilden.

### 5.2 Zwei Wahrheiten ohne Abgleich

- Projekt und Y.Doc werden nur durch Beobachter gleich gehalten. Eine abgelehnte Änderung fällt still weg (`shared-project.ts:113-117`, `shared-assets.ts:117-118`).
- **Änderungen an bestehenden Nicht-Typst-Dateien erreichen den Raum nicht:** `if (change.kind === 'update' || ProjectPath.isTypst(change.path)) return;` (`src/extensions/collaboration/model/shared-assets.ts:61`). Genau so speichern aber `spreadsheets.ts:82`, `text-files.ts:51` und `diagrams.ts:75`. Nach Lektüre bleiben in einem GitLab-Raum Änderungen an Tabellen, Diagrammen und Textdateien lokal und werden weder geteilt noch committet. Im Browser nachgestellt wurde das nicht.
- **Umbenennen ist Löschen plus neues `Y.Text`** (`shared-project.ts:69-74`); was andere gleichzeitig in die alte Datei tippen, geht verloren. Die Erkennung ist eine Heuristik („genau eine gelöscht, genau eine hinzugefügt“).
- **Beitreten ist eine Vereinigung:** Lokale Dateien jedes Beitretenden werden in den bestehenden Raum geschrieben.
- Echo-Unterdrückung auf drei Arten: Transaktions-Herkunft, Symbol `REMOTE_ORIGIN`, boolesches Flag.

**Vereinfachung:** Im Raum ist das Y.Doc die Wahrheit, das Projekt eine Projektion davon. Lokale Dateiänderungen gehen erst ins Y.Doc und kommen von dort ins Projekt zurück; damit gibt es eine Richtung und eine Echo-Regel. Dateien bekommen im Y.Doc eine stabile Id, der Pfad ist ein Attribut; dann ist Umbenennen eine Attributänderung und die Heuristik entfällt.

#### Umsetzung V19: Y.Doc als Wahrheit im Raum

- [ ] im Browser bestätigen: Änderungen an Nicht-Typst-Dateien werden im GitLab-Raum nicht geteilt
- [ ] Sofortmaßnahme: `update` in `shared-assets.ts` behandeln, mit Test
- [ ] Dateien im Y.Doc mit stabiler Id, Pfad als Feld (Server und Client)
- [ ] eine Klasse, eine Richtung (lokal → Y.Doc → Projekt), eine Echo-Regel
- [ ] Regel für das Beitreten festlegen (lokale Dateien in bestehenden Raum: ja oder nein)
- [ ] Tests: gleichzeitiges Umbenennen und Tippen, gleicher Pfad zweimal angelegt, Ordner löschen

Vorher: zwei Richtungen, zwei Klassen, drei Echo-Regeln.

```ts
// shared-assets.ts
private push(change: FileChange): void {
  if (change.kind === 'update' || ProjectPath.isTypst(change.path)) return;   // Inhaltsänderung fällt weg
  …
}
// shared-project.ts
private pull(added, deleted): void {
  if (added.length === 1 && deleted.length === 1 && this.tryApply({ kind: 'rename', … })) { … }   // Heuristik
  …
}
private bind(path, document): void {
  if (!text) { text = new Y.Text(); this.files.set(path, text); text.insert(0, document.text); }  // Umbenennen = neues Y.Text
}
```

Nachher: Dateien haben eine Id, der Pfad ist ein Feld. Eine Klasse, eine Richtung.

```ts
// Y.Doc:  files: Y.Map<id, Y.Map{ path: string, text?: Y.Text, blob?: sha }>

class SharedFiles {
  // lokal → Raum: nur ins Y.Doc schreiben
  onLocal(change: FileChange) {
    ydoc.transact(() => {
      if (change.kind === 'create') files.set(newId(), entry(change));
      if (change.kind === 'rename') entryAt(change.from).set('path', change.path);   // Y.Text bleibt, niemand verliert Text
      if (change.kind === 'delete') files.delete(idAt(change.path));
      if (change.kind === 'update') entryAt(change.path).set('blob', store(change.content));
    }, LOCAL);
  }
  // Raum → Projekt: die einzige Stelle, die project.apply ruft, für lokale und entfernte Transaktionen
  onYDoc(event) { project.reconcile(readEntries(files)); }
}
```

Als Sofortmaßnahme, unabhängig vom Umbau: `update` in `shared-assets.ts` behandeln.

```ts
if (ProjectPath.isTypst(change.path)) return;
…
if (change.kind === 'create' || change.kind === 'update') this.assets.set(change.path, FileContent.bytes(change.content));
```

### 5.3 Kein Verbindungszustand

- Nach dem ersten Sync gibt es kein Modell für „getrennt“ oder „ungesendete Änderungen“; nur `close` löst eine Sitzungsprüfung aus (`model.ts:207-221`).
- Folge: Eine abgerissene Verbindung ist unsichtbar; man tippt in ein lokales Y.Doc und kann den Tab mit ungesendeten Änderungen schließen. Die Doku führt „Server nicht erreichbar“ als offen.

#### Umsetzung V20: Verbindungszustand

- [ ] Ereignisnamen von `@hocuspocus/provider` 4.7 prüfen
- [ ] Zustand `connected`/`connecting`/`offline` in der Titelleiste
- [ ] Warnung beim Verlassen mit ungesendeten Änderungen
- [ ] Meldung, wenn der Server beim ersten Verbinden nicht erreichbar ist

Vorher: nur `close` löst eine Sitzungsprüfung aus; getrennt und verbunden sehen gleich aus.

Nachher:

```ts
type ConnectionState = 'connected' | 'connecting' | 'offline';
provider.on('status', ({ status }) => this.state.fire(status));
provider.on('unsyncedChanges', (count) => this.unsynced = count);

// Titelleiste
state === 'offline' ? 'Offline: Änderungen werden gesendet, sobald die Verbindung zurück ist' : …
// leaveWarning
if (this.unsynced > 0) return 'Es gibt Änderungen, die den Server noch nicht erreicht haben.';
```

Die Ereignisnamen von `@hocuspocus/provider` 4.7 sind vor dem Umsetzen zu prüfen.

### 5.4 Protokoll von Hand doppelt, ohne Version

- `room-protocol.ts` und `server/lib/gitlab/protocol.go` spiegeln einander; verbunden nur durch den Kommentar „a change here is a change there“.
- Der Client steuert seinen Ablauf über englische Sätze des Servers: `reason === SIGNED_OUT` gegen `"You signed out."` in `server/lib/app/app.go:267`.
- Kein Versionsfeld. Fehlende Meta-Daten liest der Client als „kein GitLab-Raum“ und schaltet dabei auch den Asset-Sync ab.
- Die Raum-Syntax wird dreimal geparst: `room-protocol.ts`, `app/gitlab-location.ts`, Go. `/api/me` ist zweimal mit verschiedenen Typen umgesetzt (`account.ts`, `app/api.ts`).

**Vereinfachung:** Eine Protokoll-Datei als Quelle (JSON-Schema oder eine Go-Datei, aus der die TypeScript-Typen erzeugt werden), Fehlercodes statt Sätze, ein Versionsfeld im Handshake. `app/` importiert Raum-Syntax und API-Client aus `src`, statt sie nachzubauen.

#### Umsetzung V21: Protokoll: eine Quelle, Codes, Version

- [ ] Entscheidung: Generator aus einem Schema, oder gemeinsame Datei mit Tests auf beiden Seiten
- [ ] Schlüssel und Nachrichtentypen aus der einen Quelle (TypeScript und Go)
- [ ] Fehlercodes statt englischer Sätze
- [ ] Versionsfeld und Ablehnung bei Abweichung
- [ ] History- und Compare-Antworten validieren statt casten

Vorher:

```ts
// model.ts
void refused.then((reason) => reject(reason === SIGNED_OUT ? new SignInRequired() : new Error(reason)));
// SIGNED_OUT = 'You signed out.'
```

```go
// server/lib/app/app.go:267
"You signed out."
// server/lib/gitlab/protocol.go: dieselben Schlüssel wie room-protocol.ts, von Hand
```

Nachher:

```jsonc
// protocol/room.schema.json: die eine Quelle
{ "version": 1,
  "refusal": { "enum": ["signed-out", "guest-edits", "no-access", "version-mismatch"] },
  "meta": { "baseSha": "string", "changes": { … }, "autoCommit": "number|null", … } }
```

```ts
// erzeugt: src/extensions/collaboration/room-protocol.gen.ts
void refused.then(({ code, message }) => reject(code === 'signed-out' ? new SignInRequired() : new Error(message)));
```

```go
// erzeugt: server/lib/protocol/protocol.gen.go
peer.Refuse(protocol.SignedOut, "You signed out.")
// beim Verbinden
if client.Version != protocol.Version { peer.Refuse(protocol.VersionMismatch, "Bitte neu laden.") }
```

Kleinere Variante ohne Generator: eine gemeinsame JSON-Datei mit Schlüsseln und Codes, die ein TS-Test und ein Go-Test gegen die jeweiligen Konstanten prüfen.

#### Umsetzung V22: `app/` nutzt `src`

- [ ] Raum-Syntax aus `room-protocol.ts` statt `app/gitlab-location.ts`
- [ ] `/api/me` und Abmelden aus `account.ts` statt `app/api.ts`
- [ ] doppelten Fehler-Helfer entfernen

Vorher:

```ts
// app/gitlab-location.ts: eigene ROOM_PREFIX, parseRoom, roomOf
// app/edit.ts
room.replace(/^gitlab:/, '')
// app/api.ts
const me = await json<SignedInUser>('/api/me');          // unvalidierter Cast
```

Nachher:

```ts
import { gitlabRoom, parseRoom } from '../src/extensions/collaboration/room-protocol';
import { fetchIdentity } from '../src/extensions/collaboration/account';   // validiert bereits
```

---

## 6. Server (Go)

### 6.1 Auf einen Prozess festgelegt

- Nur im Speicher: Sitzungen und OAuth-Tokens (`server/lib/auth/auth.go:92,110`), geladene Räume, Besitzer der Yjs-Client-Ids, Zugriffs-Cache, Gast-Präsenz.
- Auf Platte: eine SQLite-Datei mit `SetMaxOpenConns(1)` (`server/lib/store/store.go:37`) und lokale Git-Klone.
- Folge: Eine zweite Instanz hätte pro Raum zwei auseinanderlaufende Dokumente und zwei Committer. Nach einem Neustart sind alle abgemeldet, und Auto-Commit kann erst wieder pushen, wenn sich jemand anmeldet.

Das ist als bewusste Entscheidung vertretbar. Dann gehört sie aber in die Deployment-Doku, und der Server sollte eine zweite Instanz am selben Datenverzeichnis ablehnen (Sperrdatei).

#### Umsetzung V27: Schema-Version und Instanz-Sperre

- [ ] Entscheidung: Ein-Prozess-Betrieb als Vorgabe, in der Deployment-Doku genannt
- [ ] Sperrdatei gegen eine zweite Instanz am selben Datenverzeichnis
- [ ] Schema-Version und Migrationen
- [ ] Aufräumen alter Räume
- [ ] Obergrenzen für Dateizahl und Gesamtgröße beim Laden eines Raums

Vorher:

```go
for _, table := range []string{ `CREATE TABLE IF NOT EXISTS rooms (…)`, … } { db.Exec(table) }
```

Nachher:

```go
lock, err := flock(filepath.Join(dataDir, "zwiebelfisch.lock"))
if err != nil { return fmt.Errorf("ein anderer Server nutzt %s bereits", dataDir) }

version := userVersion(db)                        // PRAGMA user_version
for _, step := range migrations[version:] { step(db) }
setUserVersion(db, len(migrations))
```

Dazu ein Aufräumen: `DELETE FROM rooms` für Räume, die seit N Tagen niemand geöffnet hat und die nichts Uncommittetes halten.

### 6.2 Der Raum ist ein ganzer Blob, der das Repository mitträgt

- `Save` überschreibt den vollen Zustand (`store.go:70`), alle 2–10 Sekunden während des Editierens.
- Im Dokument liegen zusätzlich die Basistexte aller `.typ`-Dateien (`meta.base`, `server/lib/gitlab/protocol.go:162`) und hochgeladene Binärdateien als Bytes.
- Keine Obergrenze für Dateizahl oder Gesamtgröße beim Laden; eingehende Nachrichten bis 64 MiB (`server/lib/collab/collab.go:126`).
- Kein Update-Log, keine Schema-Version, keine Migration (`CREATE TABLE IF NOT EXISTS`); nichts löscht je eine Zeile aus `rooms`.

**Folge:** Schreibkosten und Sync-Größe wachsen mit dem Repository, nicht mit der Änderung.

**Vereinfachung:**
- `meta.base` aus dem Y.Doc nehmen. Der Server hat den Klon und `baseSha`; der Client braucht die Basistexte nur für den Schnellvergleich (`gitlab-source-control.ts:113-116`) und kann sie über den vorhandenen Endpunkt `files/<path>?ref=<sha>` holen, der bereits unveränderlich gecacht wird.
- Uploads als Blob neben den Raum legen und im Y.Doc nur den Hash führen, wie bei bereits committeten Dateien.
- Eine `schema_version`-Tabelle, bevor die erste echte Installation Daten hält.

#### Umsetzung V23: `meta.base` aus dem Y.Doc

- [ ] prüfen, ob der `scm`-Host einen asynchronen Schnellvergleich erlaubt
- [ ] Client holt Basistexte über den Datei-Endpunkt, mit Cache je `baseSha`
- [ ] Server schreibt `base` nicht mehr ins Y.Doc
- [ ] `meta.baseAssets` klären (`room-folder.ts` braucht es)
- [ ] `room.saveBytes` und `sync.joinBytes` vorher und nachher messen

Vorher:

```go
// server/lib/gitlab/protocol.go
w.Set(metaMap, "base", plain(b.Texts))        // jede .typ-Datei des Basis-Commits, im CRDT
```

```ts
// gitlab-source-control.ts
const base = this.#meta.get('base') as Record<string, unknown> | null | undefined;
return typeof base?.[path] === 'string' ? base[path] : '';
```

Nachher:

```go
w.Set(metaMap, "baseSha", sha)                // nur der Commit
```

```ts
// der Endpunkt existiert und wird unveränderlich gecacht
async originalOf(path) {
  const sha = this.#meta.get('baseSha');
  return this.#originals.get(`${sha}:${path}`) ?? fetchText(roomFilePath(room, path, sha));
}
```

Folgen: der gespeicherte Blob, der Sync beim Beitritt und `readGuarded` (das `meta` bei jedem Update materialisiert) schrumpfen um die Größe aller Basistexte. Der Schnellvergleich wird asynchron; das Interface des `scm`-Hosts ist zu prüfen. `meta.baseAssets` braucht `room-folder.ts:56` weiterhin oder bekommt einen eigenen Endpunkt.

#### Umsetzung V24: Uploads als Blobs

- [ ] Endpunkt zum Hochladen, Ablage neben der SQLite-Datei
- [ ] Client lädt hoch und schreibt nur den Hash ins Y.Doc
- [ ] Commit liest aus der Ablage; Aufräumen danach
- [ ] Nachrichtengrenze von 64 MiB senken

Vorher:

```ts
this.assets.set(change.path, FileContent.bytes(change.content));    // Uint8Array im Y.Doc, bleibt in dessen Historie
```

Nachher:

```ts
const sha = await upload(room, bytes);          // PUT /api/rooms/<room>/blobs/<sha256>
this.assets.set(change.path, sha);              // wie eine bereits committete Datei
```

```go
// Server: blobs/<sha> neben der SQLite-Datei; beim Commit in das Repository; danach löschbar
```

Entfernt den Sonderfall „Bytes werden nach dem Commit durch ihren Hash ersetzt“ auf beiden Seiten und macht die 64-MiB-Nachrichtengrenze unnötig.

### 6.3 Arbeit über das ganze Projekt pro Tastendruck, auf der Raum-Goroutine

- `guard` ruft bei jedem Update `readGuarded(doc)` auf und materialisiert dabei `meta` samt `base`, alle Assets und alle Nicht-Gast-Texte, dann `reflect.DeepEqual` (`server/lib/gitlab/guestfiles.go:83-88`).
- `tellChanges` vergleicht 500 ms nach einer Änderung die Basis mit allen Dateien.
- Der Raum ist ein Aktor mit einer Eingangswarteschlange; diese Arbeit hält alle Teilnehmer auf.

Mit 6.2 schrumpft das von selbst; der Rest wird billiger, wenn `guard` nur läuft, solange ein Gast im Raum ist.

### 6.4 Ein Lock pro Projekt über Netzwerk-Git bis zu fünf Minuten

- `Head` und `Commit` halten `g.mu.Lock()` über Fetch und Push (`server/lib/gitlab/git.go:59-65,115-173`, `gitTimeout = 5 * time.Minute`). Alle Lesezugriffe warten per `RLock` auf dasselbe Lock.
- Folge: Ein langsamer Push blockiert jeden Raum und Zweig des Projekts samt Datei- und History-Anfragen.
- Das Laden eines Raums (Fetch und Snapshot) läuft auf der Raum-Goroutine; `Disconnect` und `Occupied` rufen jeden Raum der Reihe nach auf. Ein Abmelden oder die Startseite wartet also hinter jedem Raum, der gerade klont.

**Vereinfachung:** Netzwerk außerhalb des Locks (Fetch in ein temporäres Ref, Lock nur für das Umsetzen); `Occupied` aus einem atomaren Zähler statt per Aufruf in den Aktor.

#### Umsetzung V25: Git-Netzwerk außerhalb des Projekt-Locks

- [ ] prüfen, was `go-git` v6 bei gleichzeitigem Lesen und Schreiben erlaubt
- [ ] Fetch und Push außerhalb des Lese-/Schreib-Locks
- [ ] `Occupied` über atomaren Zähler statt Aufruf in jeden Raum
- [ ] Raum laden blockiert nicht `Disconnect` und die Startseite
- [ ] `git.lockWait` vorher und nachher messen

Vorher:

```go
func (g *gitRepo) Head(ctx, token, branch) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, gitTimeout)     // 5 Minuten
	defer cancel()
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.fetch(ctx, token, branch)                       // Netzwerk unter dem Lock
}
```

Nachher:

```go
func (g *gitRepo) Head(ctx, token, branch) (string, error) {
	g.net.Lock()                                  // ein Netzwerkvorgang pro Projekt zur Zeit
	defer g.net.Unlock()
	sha, objects, err := g.fetchDetached(ctx, token, branch)   // schreibt nur neue Objekte, kein Ref
	if err != nil { return "", err }
	g.mu.Lock()                                   // kurz: Ref umsetzen
	defer g.mu.Unlock()
	return sha, g.setRef(branch, sha, objects)
}
```

Leser (`Tree`, `Blobs`, `File`, `Log`) warten dann nur noch auf das kurze Umsetzen. Ob `go-git` v6 gleichzeitiges Lesen während des Schreibens neuer Objekte erlaubt, ist zu prüfen; sonst ein zweites Repository-Handle auf denselben Ordner.

Dazu, für die Startseite und das Abmelden:

```go
// vorher: fragt jeden Raum-Aktor der Reihe nach, wartet hinter einem Raum, der klont
for _, r := range rooms { r.call(func() { … }) }
// nachher
func (s *Server) Occupied(room string) bool { return s.peers[room].Load() > 0 }   // atomarer Zähler
```

### 6.5 Gast-Schutz ist „anwenden, dann zurückschreiben“

- Die Besitzprüfung der Client-Ids ist ein echter Engpass an einer Stelle (`server/lib/ydoc/sync.go:56-83`).
- Der Dateischutz dagegen ist ein Update-Listener im Paket `gitlab`, der nach dem Anwenden läuft (`guestfiles.go:79-96`). Der Broadcast-Listener von `collab` ist früher registriert (`server/lib/collab/room.go:92` gegenüber `server/lib/gitlab/room.go:135`). Vermutet: Andere Teilnehmer erhalten die verbotene Änderung, bevor sie zurückgeschrieben wird; die Listener-Reihenfolge der Yjs-Bibliothek wurde nicht geprüft.
- Lücken in der Abdeckung: Nur drei Wurzel-Maps sind bewacht; die Map `project` des Clients und jede künftige Wurzel sind es nicht. Einfache Räume haben keinen Schutz.
- Zugriff wird nur beim Beitritt geprüft und eine Minute gecacht; eine abgelaufene Mitgliedssitzung oder ein entzogenes GitLab-Recht editiert weiter (ersteres räumt die Doku ein).

**Vereinfachung:** Den Dateischutz dorthin legen, wo die Client-Id-Prüfung schon sitzt: das Update eines Gasts auf einer Kopie anwenden, prüfen, erst dann in den Raum übernehmen. Dann gibt es eine Stelle statt zwei, und der Schutz gilt für alle Raumarten. Ob die Go-Yjs-Bibliothek das günstig erlaubt, ist offen; die einfachere Alternative ist, Gäste zunächst nur lesen zu lassen (steht ohnehin unter „Open work“).

#### Umsetzung V26: Gast-Schutz an einer Stelle, vor dem Anwenden

- [ ] klären: erhalten andere Teilnehmer heute die verbotene Änderung vor dem Zurückschreiben? (Listener-Reihenfolge)
- [ ] Entscheidung: Prüfung vor dem Anwenden, oder Gäste zunächst nur lesend
- [ ] Prüfung an der Stelle der Client-Id-Prüfung, für alle Wurzel-Maps und Raumarten
- [ ] `guard` als Update-Listener entfernen
- [ ] Zugriff auch während der Sitzung prüfen (abgelaufene Sitzung, entzogenes Recht)

Vorher: anwenden, vergleichen, zurückschreiben, bei jedem Update aller Teilnehmer.

```go
func (r *room) guard(doc *ydoc.Doc, origin any) {
	now := readGuarded(doc)                                   // ganzes meta, alle Assets, alle Nicht-Gast-Texte
	c, ok := origin.(client)
	if !ok || !c.User().IsGuest() || reflect.DeepEqual(now, r.guarded) {
		r.guarded = now
		return
	}
	r.write(doc, func(w *ydoc.Writer) { kept.restore(w, now) })   // andere haben das Update schon bekommen
	p.Refuse(guestRefused)
}
```

Nachher: prüfen, wo schon die Client-Id geprüft wird.

```go
// server/lib/ydoc/sync.go, neben der Besitzprüfung der Client-Id
func (d *Doc) HandleSyncFrom(msg []byte, sender Sender) error {
	…
	if sender.Restricted() {
		trial := d.Clone()
		trial.Apply(update)
		if !sender.MayChange(d.Diff(trial)) {     // Diff: geänderte Wurzeln und Schlüssel
			return ErrRefused                     // nichts angewandt, nichts verteilt
		}
	}
	d.Apply(update)
}
```

Kosten nur bei Updates von Gästen statt bei jedem Update. Gilt für alle Raumarten und alle Wurzel-Maps. Offen: ob die Go-Yjs-Bibliothek ein günstiges `Clone` und `Diff` bietet; sonst zuerst „Gäste nur lesend“.

### 6.6 `gitlab` ist das Sammelpaket; riskante Abhängigkeiten

- Rund 3000 Zeilen: Git-Installation, Raum-Zustandsmaschine (`room.go`, 956 Zeilen), HTTP-Handler, GitLab-REST, Merge, Gast-Schutz, Protokolltypen. Drei Ausführungskontexte sind nur durch Kommentare getrennt (`room.go:50-59`).
- Der gesamte Push-Weg liegt auf `go-git/v6 v6.0.0-beta.1`; der CRDT-Kern auf `reearth/ygo`, für das der Wrapper bereits zwei Workarounds enthält (`server/lib/ydoc/ydoc.go:58-71,129-130`).

**Vereinfachung:** `gitlab` in `gitrepo` (Klon, Commit, Push; ohne Yjs) und `gitlabroom` (Zustandsmaschine) teilen. Das macht den Push-Weg ohne Raum testbar, auch gegen ein echtes GitLab.

#### Umsetzung V28: Paket `gitlab` teilen

- [ ] `gitrepo` herauslösen (ohne Yjs und Räume)
- [ ] `gitlabapi` herauslösen
- [ ] `gitlabhttp` herauslösen
- [ ] `gitlabroom`: die drei Ausführungskontexte als Typen
- [ ] Push gegen ein echtes GitLab testen (`go-git` v6 ist eine Beta)

Vorher:

```
server/lib/gitlab/   git.go, room.go, rooms.go, browse.go, history.go, access.go, guestfiles.go, protocol.go, …
```

Nachher:

```
server/lib/gitrepo/      Klon, Tree, Blobs, Commit, Push; kennt weder Yjs noch Räume
server/lib/gitlabapi/    REST: Zugriff, Projekte, Zweige
server/lib/gitlabroom/   Zustandsmaschine des Raums; nutzt gitrepo, gitlabapi, ydoc
server/lib/gitlabhttp/   Datei-, History- und Webhook-Handler
```

`gitrepo` ist dann ohne Raum testbar, auch gegen ein echtes GitLab, was heute fehlt. In `gitlabroom` die drei Ausführungskontexte (Raum-Goroutine, `ops`-Mutex, `goTask`) als drei Typen statt als Kommentare.

---

## 7. UI-Schicht

- Rund 90 `createElement`-Aufrufe außerhalb der Tests; derselbe private Helfer `function element<K>(doc, tag, className)` steht in 10 Dateien (u. a. `quick-input.ts:222`, `search-panel.ts:481`, `file-panel.ts`, `history-panel.ts`, `tree.ts`).
- Klick-außerhalb-Behandlung ist an fünf Stellen neu gebaut; `role`/`aria` an rund 170 Stellen von Hand gesetzt.
- Ursache ist die Schichtung selbst: `core` hat kein DOM, Extensions dürfen nichts teilen. Gemeinsamer DOM-Code hat kein Zuhause.
- Keine Übersetzbarkeit: rund 520 englische Literale; `core` gibt englische Sätze als Fehlerwerte zurück (`src/core/project/project.ts:46-48,93`).
- `react` wird nur vom IronCalc-Workbook benutzt (dynamisch geladen). `lucide-react`, `i18next` und `react-i18next` werden in `src`, `app` und `demo` nirgends importiert; vermutlich Peer-Abhängigkeiten von IronCalc.

**Vereinfachung:** Ein Modul `hosts/window/dom` (oder `core/dom` mit Lint-Ausnahme) mit den vier Dingen, die überall nachgebaut sind: `element`, Popover mit Klick-außerhalb und Escape, Liste mit Tastaturnavigation, Dialog. Kein Framework. Übersetzbarkeit erst angehen, wenn sie ein Ziel ist; dann beginnt sie bei Fehlercodes statt Sätzen in `core`.

### Umsetzung V29: Ein DOM-Modul

- [ ] Ort festlegen (`hosts/window/dom` oder `core/dom` mit Lint-Ausnahme)
- [ ] `element`: die zehn Kopien ersetzen
- [ ] `dismissable`: die fünf Klick-außerhalb-Stellen ersetzen
- [ ] `listbox`: Tastaturnavigation und `role`/`aria` an einer Stelle
- [ ] eigenes Popover in `pdf-export` umstellen

Vorher, in 10 Dateien:

```ts
function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = className;
  return node;
}
// plus fünfmal: Klick außerhalb schließen; je Panel eigene Pfeiltasten-Navigation und role/aria
```

Nachher:

```ts
// hosts/window/dom/dom.ts (über context.window erreichbar oder direkt importierbar)
export function element(doc, tag, className, content?) { … }
export function dismissable(element, onDismiss): Disposable            // Klick außerhalb, Escape, Fokus zurück
export function listbox(element, { items, render, onPick }): Disposable // role=listbox, Pfeiltasten, aria-activedescendant
```

Kein Framework, nur die drei Dinge, die heute je Panel neu gebaut werden.

### Umsetzung V30: Fehlercodes statt Sätze in `core`

- [ ] Entscheidung: Übersetzbarkeit ein Ziel?
- [ ] wenn ja: Fehlercodes in `core/project`, Text dort, wo er gezeigt wird
- [ ] ungenutzte Abhängigkeiten prüfen (`lucide-react`, `i18next`, `react-i18next`)

Vorher:

```ts
// core/project/project.ts
if (from === this.main) return 'The main file cannot be renamed.';
```

Nachher:

```ts
if (from === this.main) return { code: 'main-file-rename' };
// der Text entsteht dort, wo er gezeigt wird (window.showErrorMessage)
```

Nur angehen, wenn Übersetzbarkeit ein Ziel wird; sonst lassen.

---

## 8. Absicherung

- **E2E ist unverbindlich:** `continue-on-error: true` in `.github/workflows/e2e.yml`; ein fehlgeschlagener Test lässt weder CI noch Release scheitern. Nur Chromium. Die Suiten für Collaboration und GitLab laufen nicht in CI.
- **Die Doku sagt selbst,** viele Playwright-Specs seien nie in einem Browser gelaufen, und Push sei nie gegen ein echtes GitLab probiert.
- **Die Testpyramide stützt sich auf jsdom:** `tests/jsdom-setup.ts` ersetzt `getClientRects`, `scrollIntoView` und `elementFromPoint`. Layout, Koordinaten und echte Selektion sind dort ungetestet, also genau das, was ein WYSIWYG-Editor am meisten braucht.
- **Go-Tests überspringen sich still:** ohne `node` oder `node_modules` (`server/lib/testutil/testutil.go:40-46`), ohne freien Port, ohne `git`. `go test` läuft ohne `-race` (`mise-tasks/server/test`), obwohl der Server Aktoren, Mutexe und Atomics mischt.
- **Die letzten vier Commits** heißen dreimal „BUGFIX: try to fix tests“ und einmal „WIP“.

**Vereinfachung:**
- Eine kleine, verlässliche E2E-Auswahl (10–15 Specs) verbindlich machen; den Rest als „nicht blockierend“ führen, bis er stabil ist. Heute ist alles unverbindlich, also schützt nichts.
- In CI `-race` einschalten und Skips dort zu Fehlern machen (Umgebungsvariable `CI`).
- Der Property-Test aus 1.3 ersetzt viele Einzelbeispiele.

### Umsetzung V31: CI: verbindliche Auswahl, `-race`, harte Skips

- [ ] 10–15 stabile Specs mit `@core` markieren, als verbindlichen Job
- [ ] Rest als nicht blockierender Job
- [ ] `go test -race`
- [ ] Skips in CI zu Fehlern machen (`node`, `node_modules`, Port, `git`)
- [ ] Collaboration- und GitLab-Suiten in CI aufnehmen

Vorher:

```yaml
# .github/workflows/e2e.yml
jobs:
  e2e:
    continue-on-error: true
    steps:
      - run: mise run test:e2e chromium
```

```bash
# mise-tasks/server/test
exec go test ./server/... "$@"
```

```go
// server/lib/testutil/testutil.go
if err != nil { t.Skip("testutil: node not on PATH (run through `mise exec`)") }
```

Nachher:

```yaml
jobs:
  e2e-core:                       # verbindlich: 10–15 stabile Specs, mit @core markiert
    steps:
      - run: mise run test:e2e chromium --grep @core
  e2e-rest:
    continue-on-error: true       # bis stabil; Ziel ist, diese Liste zu leeren
    steps:
      - run: mise run test:e2e chromium --grep-invert @core
```

```bash
exec go test -race ./server/... "$@"
```

```go
func skip(t testing.TB, why string) {
	if os.Getenv("CI") != "" { t.Fatalf("in CI darf nichts fehlen: %s", why) }
	t.Skip(why)
}
```

---

## Was sich streichen lässt

Vereinfachen heißt hier auch entfernen. Kandidaten, jeweils mit Zeilenzahl ohne Tests:

| Kandidat | Zeilen | Begründung |
|---|---|---|
| Seitenrand-Umschreibung in `comments` (`model/page-margin.ts`, Teile von `add-margin-note.ts`) | ca. 270 | Workaround für einen Absturz in `drafting` 0.2.2; schreibt `#set page` des Nutzers um. Entfällt mit einer korrigierten Paketversion oder einer eigenen kleinen Randnotiz-Funktion |
| `devtools` im Standard-Bundle | 1298 | umhüllt den Kontext jeder Extension und kennt jeden Erweiterungspunkt; ändert sich mit jeder API-Änderung. Als Extension, die die Demo hinzufügt |
| Punkte, die nur Extensions koppeln (2.3, V10) | – | sechs Punkte, siehe Tabelle „raus aus dem Host“ |
| Dateimuster-Compiler in `hosts/window/editors/filename-pattern.ts` | – | prüfen, ob Endungslisten genügen; die Beispiele im Code sind alle Endungen |
| `diagrams` und `spreadsheets` als Built-ins | 668 + 952 | steht schon unter „Open work“: als Extensions, die ein Host hinzufügt |

### Umsetzung V32: Streichen (siehe „Was sich streichen lässt“)

- [ ] Seitenrand-Workaround in `comments`: Weg A oder B wählen, dann entfernen
- [ ] Devtools aus dem Standard-Bundle, Demo fügt sie hinzu
- [ ] Dateimuster-Compiler prüfen, ggf. durch Endungslisten ersetzen
- [ ] `diagrams` und `spreadsheets` als Extensions, die ein Host hinzufügt

Seitenrand-Workaround in `comments`:

```ts
// vorher: schreibt #set page(margin: …) des Nutzers um, damit drafting 0.2.2 nicht abstürzt
changes.push({ ...SourceRange.of(margin), insert: `(right: ${rightMargin(text, uniform)}, rest: ${slice(text, uniform)})` });

// nachher: das Dokument des Nutzers bleibt unberührt
// Weg A: eine drafting-Version ohne den Absturz festlegen
// Weg B: eine eigene kleine Randnotiz-Funktion ausliefern, die mit jedem Seitenrand umgeht
```

Devtools:

```ts
// vorher: createEditor umhüllt immer die ganze Liste (src/editor/editor.ts:80)
widget.activate(devtools(options.extensions?.(builtins) ?? builtins));

// nachher: wer sie will, fügt sie hinzu (Demo)
widget.activate(options.extensions?.(builtins) ?? builtins);
createEditor(element, { extensions: (builtins) => devtools(builtins) });
```

Dateimuster:

```ts
// vorher: eigener Glob-Compiler (hosts/window/editors/filename-pattern.ts)
window.registerEditorProvider(DIAGRAM_EDITOR, provider, { filenamePattern: DIAGRAM_FILES, priority: 110, … });   // z. B. '*.drawio.{png,svg}'

// nachher, falls keine Muster mit Pfaden gebraucht werden: Endungen, längste gewinnt
window.registerEditorProvider(DIAGRAM_EDITOR, provider, { extensions: ['.drawio.png', '.drawio.svg'], … });
```

## Vorgeschlagene Reihenfolge

0. **Messen** (siehe „Messplan“): Modul, Katalog und die Messung „Tippen bis zum Bild“ zuerst, damit jeder folgende Schritt vorher und nachher belegt ist.
1. **Sicherheitsnetz** (macht alles Weitere gefahrlos): Property-Test für die Konvertierung; Fehlerisolation in `fire` und `activate`; `-race` und harte Skips in CI; eine verbindliche E2E-Auswahl.
2. **Datenverlust schließen:** `update` von Nicht-Typst-Dateien im Raum (5.2), erst im Browser bestätigen, dann beheben; Verbindungszustand sichtbar machen (5.3).
3. **Ein Parse, ein Schreibweg:** alle Leser auf `document.syntaxTree`; `applyEdit` mit Liste als einziger Schreibweg für Extensions.
4. **Compile-Dienst ohne DOM** herauslösen; Texte nur bei Änderung senden.
5. **Extension-API intern stellen, Extension-Regel lockern**, Collaboration in drei Extensions teilen, Kopplungs-Punkte aus den Hosts entfernen.
6. **Server:** `meta.base` und Uploads aus dem Y.Doc; Git-Netzwerk aus dem Projekt-Lock; Gast-Schutz an die eine Prüfstelle.

Schritt 5 ändert eine ausdrückliche Regel der Konventionen. Die Richtung ist entschieden (SK, 2026-12-26); offen ist die genaue Form (V9).

---

## Alle Vereinfachungen: Übersicht

Die Vereinfachungen selbst stehen bei ihren Befunden; diese Tabelle ist nur das Verzeichnis. Dort gilt: „Vorher“ ist der heutige Code, gekürzt (`…`). „Nachher“ ist eine grobe Skizze: nicht kompiliert, nicht getestet, Namen sind Vorschläge.

| Nr. | Vereinfachung | steht bei | Aufwand | Wirkung |
|---|---|---|---|---|
| V1 | Ein Parse pro Änderung | 1.1 | klein | groß |
| V2 | Inkrementell parsen | 1.1 | klein | mittel |
| V3 | Versteckter Visual Editor synchronisiert erst beim Zeigen | 1.1 | klein | mittel |
| V4 | Fremde Änderungen blockweise anwenden | 1.4 | mittel | mittel |
| V5 | Property-Test für die Konvertierung | 1.3 | mittel | groß |
| V6 | Eine Undo-Regel für beide Editoren | 1.5 | klein | mittel |
| V7 | Lezer-Knotennamen typisiert und geprüft | 2.1 | klein | mittel |
| V8 | Doppelte Specs ablehnen, Priorität statt Listenreihenfolge | 2.4 | klein | klein |
| V9 | Erklärte Abhängigkeiten zwischen Extensions | 2.2 | Grundsatz | groß |
| V10 | Kopplungs-Punkte aus dem Host in die lesende Extension | 2.3 | mittel | groß |
| V11 | Compile-Dienst ohne DOM | 3.1 | groß | groß |
| V12 | Texte nur bei Änderung an den Worker | 3.2 | klein | mittel |
| V13 | Seiten-Hashes in Rust | 3.2 | mittel | groß |
| V14 | Box-Bilder ohne `data:`-URL | 3.2 | mittel | mittel |
| V15 | Ein Schreibweg: `applyEdit` mit Liste | 4.1 | mittel | groß |
| V16 | Fehlerisolation | 4.2 | klein | groß |
| V17 | Projekt-Id für Speicherschlüssel | 4.3 | klein | klein |
| V18 | Collaboration in drei Extensions | 5.1 | mittel | mittel |
| V19 | Y.Doc als Wahrheit im Raum | 5.2 | groß | groß |
| V20 | Verbindungszustand | 5.3 | klein | mittel |
| V21 | Protokoll: eine Quelle, Codes, Version | 5.4 | mittel | mittel |
| V22 | `app/` nutzt `src` | 5.4 | klein | klein |
| V23 | `meta.base` aus dem Y.Doc | 6.2 | mittel | groß |
| V24 | Uploads als Blobs | 6.2 | mittel | mittel |
| V25 | Git-Netzwerk außerhalb des Projekt-Locks | 6.4 | mittel | mittel |
| V26 | Gast-Schutz an einer Stelle, vor dem Anwenden | 6.5 | mittel | mittel |
| V27 | Schema-Version und Instanz-Sperre | 6.1 | klein | mittel |
| V28 | Paket `gitlab` teilen | 6.6 | mittel | mittel |
| V29 | Ein DOM-Modul | 7 | klein | mittel |
| V30 | Fehlercodes statt Sätze in `core` | 7 | mittel | klein |
| V31 | CI: verbindliche Auswahl, `-race`, harte Skips | 8 | klein | groß |
| V32 | Streichen: Seitenrand-Workaround, Devtools, Dateimuster | Streichen | klein bis mittel | mittel |
| V33 | Abgeleitetes hinter das Bild | 1.1 | mittel | groß |
| V34 | Nur den berührten Block drucken | 1.1 | groß | nach Messung |
| V35 | Der Editor prüft sich nach eigenen Änderungen selbst | 1.2 | klein | groß |
| V36 | „Unverändert“ am Inhalt festmachen | 1.2 | mittel | nach Test |
| V37 | Extension-API intern | 2.5 | klein | mittel |

---

## Messplan: alles messen, mit wiederverwendbaren Messungen

Ziel: Jede Verbesserung aus dieser Analyse wird vorher und nachher mit derselben Messung belegt. Dafür gibt es jede Messung genau einmal, und alle Auswertungen (tägliche Arbeit, Labor, CI) lesen dieselbe Definition und dasselbe Format.

Stand heute: eine Labormessung (`mise run perf:typing`, `tests/perf/typing.perf.ts`: Tippen im Visual Editor unter jsdom, Engine im selben Prozess, CPU-Profil). Sie sieht kein Layout, kein Paint, keinen echten Worker und keine echte Arbeitssitzung. Im Laufzeitcode steht keine Zeitmessung (`performance.mark`/`measure` kommt in `src` nicht vor). Der Server misst nichts.

### M1 Grundsätze

- **Eine Definition je Messung.** Name, Start, Ende und Kontext stehen in einem Katalog. Niemand misst dieselbe Sache ein zweites Mal mit eigenen Zeitstempeln.
- **Ein Format.** Jede Messung ist ein Eintrag `{ name, start, duration, detail, context }`. Laufzeit, jsdom-Labor, Playwright und Server schreiben dieses Format.
- **Drei Abnehmer, eine Quelle.** Anzeige im Editor, Export einer Sitzung, Vergleich zweier Sitzungen.
- **Kontext an jedem Eintrag.** Ohne Dokumentgröße und Umgebung ist eine Zahl nicht vergleichbar.
- **Nur Zahlen.** Kein Dokumenttext, keine Pfade, keine Namen in den Messdaten.
- **Wichtigste Messung zuerst:** Tippen, `keydown` bis zum nächsten Bild. Sie muss die schnellste Interaktion sein und als erste einen Grenzwert bekommen.

### M2 Messkatalog

- [ ] Spannen im Tastendruck-Pfad (Transaktion, Serialisieren, `document.change`, jeder Zuhörer einzeln)
- [ ] übrige Spannen im Hauptthread (`syncFromDocument`, Yjs, Box-Bilder)
- [ ] Worker- und Rust-Zeiten als `timings` in der Antwort, dazu Nutzlast und übersprungene Compiles
- [ ] Server-Spannen (`room.*`, `git.*`, Rückstau)
- [ ] Bundle-Größen und Startzeiten

**Interaktionen (Eingabe bis nächstes Bild):**

| Name | Start | Ende |
|---|---|---|
| `type.visual`, `type.source` | `keydown` | nächstes Bild |
| `type.preview` | `keydown` | geänderte Seite im DOM |
| `change.foreign` | fremde Änderung kommt an (anderer Editor, anderer Nutzer) | nächstes Bild |
| `file.open`, `editor.switch` | Klick | Editor bedienbar |
| `search.everywhere.key`, `search.files.key` | Tastendruck | Ergebnisliste gezeichnet |
| `scroll.visual`, `scroll.preview` | Scroll-Ereignis | nächstes Bild (über blockierte Bilder gemessen) |
| `startup` | `createEditor` | erste Seite sichtbar |

**Spannen im Hauptthread (woraus eine Interaktion besteht):**

| Name | Stelle |
|---|---|
| `pm.transaction` | ProseMirror wendet an |
| `convert.serialize`, `convert.changes` | `serializeToTypst`, `typstChanges` |
| `convert.parse`, `convert.diff`, `convert.dispatch` | `syncFromDocument` |
| `document.change` | `TypstDocument.change` gesamt |
| `document.parse` | `syntaxTree` (Lezer) |
| `listener.<extension>.<event>` | jeder Zuhörer einzeln, in `EventEmitter.fire` |
| `yjs.local`, `yjs.remote` | Textbindung |
| `project.files` | `project.files()` vor dem Compile |
| `boxes.request`, `box.decode` | Box-Bilder |

**Worker und Engine (als `timings` in der Antwort):**

| Name | Bedeutung |
|---|---|
| `compile.queued` | Wartezeit hinter einem laufenden Compile |
| `compile.typst`, `compile.layout` | Kompilieren, Setzen |
| `compile.svg`, `compile.serialize` | SVG je Seite, JSON |
| `compile.bytesIn`, `compile.bytesOut` | Nutzlast in beide Richtungen |
| `compile.skipped` | von `LatestOnly` übersprungene Compiles |
| `boxes.walk` | ein Durchlauf über alle Seiten |
| `engine.memory` | Speicher der wasm-Instanz (gibt es schon: `engineMemory`) |

**Browser (vom Browser gemessen, nicht von uns):**

| Name | Quelle |
|---|---|
| Eingabe bis Bild je Ereignis | Event Timing (`PerformanceObserver`, Typ `event`) |
| blockierte Bilder mit Skript-Zuordnung | `long-animation-frame` (Chromium; Firefox und Safari sind zu prüfen) |
| Layout-Lesezugriffe | gibt es im Labor schon (`tests/perf/layout-reads.ts`) |

**Server (Go):**

| Name | Stelle |
|---|---|
| `room.update` | ein Update im Raum-Aktor, gesamt |
| `room.guard`, `room.tellChanges` | `readGuarded` + Vergleich; Diff gegen die Basis |
| `room.save`, `room.saveBytes` | SQLite-Schreiben, Größe des Blobs |
| `room.load` | Raum laden einschließlich Fetch |
| `room.inboxDepth`, `peer.queueDepth` | Rückstau |
| `git.fetch`, `git.push`, `git.lockWait` | Netzwerk und Wartezeit auf das Projekt-Lock |
| `sync.join`, `sync.joinBytes` | erster Sync eines Clients |

**Build und Start:**

| Name | Quelle |
|---|---|
| Bundle-Größen (Bibliothek, wasm, Schriften, lazy Teile) | Build-Ausgabe |
| `startup.wasm`, `startup.fonts`, `startup.firstCompile` | Teile von `startup` |

### M3 Das Modul (eine Stelle für alle Zeitmessungen)

- [ ] `core/perf` mit `span` und `record`
- [ ] typisierter Katalog `MEASUREMENTS`
- [ ] Einträge aus dem Worker an die Antwort hängen und im Hauptthread aufnehmen

```ts
// core/perf/perf.ts — kein DOM nötig, läuft auch im Worker
export interface Measurement {
  name: MeasurementName;          // aus dem Katalog, typisiert
  start: number;                  // ms seit Sitzungsbeginn
  duration: number;
  detail?: Record<string, number | string>;
}

export function span<T>(name: MeasurementName, run: () => T, detail?: Measurement['detail']): T {
  const start = performance.now();
  try { return run(); }
  finally { record({ name, start, duration: performance.now() - start, detail }); }
}

export function record(measurement: Measurement): void {
  performance.measure(measurement.name, { start: measurement.start, duration: measurement.duration, detail: measurement.detail });
  for (const sink of sinks) sink(measurement);       // Ringpuffer, Test-Sammler
}
```

- `performance.measure` macht jede Spanne ohne weiteres Zutun im Performance-Panel der Browser-Devtools sichtbar.
- Der Worker sammelt seine Einträge und hängt sie an die Antwort; der Hauptthread ruft dafür `record` auf. Damit liegen Worker- und Hauptthread-Zeiten in einer Liste.
- Rust misst mit einer Uhr, die der Worker hineinreicht, und gibt `timings` im Ergebnis zurück.

Der Katalog als Typ, damit ein Name nur einmal existiert:

```ts
export const MEASUREMENTS = {
  'type.visual': { kind: 'interaction', budgetMs: 16 },
  'convert.serialize': { kind: 'span' },
  …
} as const;
export type MeasurementName = keyof typeof MEASUREMENTS;
```

### M4 Interaktionen messen (Eingabe bis Bild)

- [ ] Browser-Messung über Event Timing, mit Aufteilung in Wartezeit, Handler, Darstellung
- [ ] eigene Messung für schnelle Tastendrücke (`keydown` bis nach dem Bild)
- [ ] blockierte Bilder (`long-animation-frame`); Unterstützung in Firefox und Safari prüfen
- [ ] Spannen ihrer Interaktion zuordnen
- [ ] übrige Interaktionen aus dem Katalog (Öffnen, Wechseln, Suche, Scrollen, Start)

Zwei Quellen, weil der Browser Eingaben unter 16 ms nicht einzeln meldet und auf 8 ms rundet:

```ts
// 1. Browser: jede Eingabe ab 16 ms, mit Aufteilung
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    if (!entry.interactionId) continue;
    record({ name: interactionName(entry), start: entry.startTime, duration: entry.duration, detail: {
      delay: entry.processingStart - entry.startTime,              // Wartezeit vor unserem Code
      handler: entry.processingEnd - entry.processingStart,        // unser Code
      present: entry.startTime + entry.duration - entry.processingEnd,   // Layout und Paint
    } });
  }
}).observe({ type: 'event', durationThreshold: 16, buffered: true });

// 2. Eigene Messung für alle Tastendrücke, auch die schnellen
onKeydown((event) => {
  const start = event.timeStamp;
  requestAnimationFrame(() => afterPaint(() => record({ name: 'type.visual', start, duration: performance.now() - start })));
});
// afterPaint: MessageChannel-Post aus dem requestAnimationFrame-Callback
```

Die Spannen aus dem Katalog, die innerhalb einer Interaktion liegen, werden ihr über die Zeit zugeordnet. So entsteht je Tastendruck die Aufteilung: Transaktion, Serialisieren, jeder Zuhörer, Layout und Paint.

### M5 Kontext an jeder Sitzung

- [ ] Kontext erfassen (Dokument, Projekt, Editor, Raum, Browser, Commit)
- [ ] bei Änderung neu schreiben (Dateiwechsel, Raumbeitritt)

Einmal je Sitzung und bei jeder Änderung neu:

```ts
interface Context {
  browser: string; cpuThrottle?: number;
  editor: 'visual' | 'source'; hiddenEditors: number;
  document: { chars: number; blocks: number; rawBoxes: number };
  project: { files: number; typFiles: number; bytes: number };
  pages: number;
  room: null | { peers: number; gitlab: boolean; guest: boolean };
  build: string;                          // Commit
}
```

### M6 Ein Format, drei Abnehmer

- [ ] Entscheidung: Messung immer an oder per Einstellung; `editor.onDidMeasure` ja oder nein
- [ ] Ringpuffer und „Sitzung exportieren“ als JSON
- [ ] `mise run perf:compare vorher.json nachher.json`
- [ ] Wert in der Statusleiste
- [ ] Devtools-Tab „Performance“
- [ ] Server schreibt dasselbe Format (Endpunkt und Logzeile)

```ts
interface Session { context: Context[]; measurements: Measurement[] }     // JSON, auch vom Server
```

1. **Im Editor:** ein kleiner Wert in der Statusleiste („Tippen p95: 12 ms“) und ein Devtools-Tab mit p50/p95/p99 je Name, den zehn langsamsten Interaktionen mit Aufteilung und „Sitzung exportieren“.
2. **Für den Einbetter:** `editor.onDidMeasure`, abschaltbar, damit Zahlen aus der echten Arbeit gesammelt werden können.
3. **Vergleich:** `mise run perf:compare vorher.json nachher.json` zeigt je Name p50/p95 und die Differenz. Dasselbe Werkzeug für Laufzeit-, Labor- und Server-Sitzungen.

Der Server schreibt dasselbe Format: Spannen über eine Hilfsfunktion `perf.Span(name, func)`, gesammelt je Raum, abrufbar über einen Endpunkt für Angemeldete und als strukturierte Logzeile (zerolog ist vorhanden).

### M7 Wiederverwendbare Szenarien

- [ ] `tests/perf/scenarios.ts`, aus `typing.perf.ts` herausgezogen
- [ ] jsdom-Labor liest den Sammler statt eigener Zeitstempel
- [ ] großes Testdokument (100+ Seiten) als Fixture
- [ ] Szenarien für Source Editor und fremde Änderung
- [ ] Browser-Labor (Playwright, Chromium, CPU-Drosselung 4×)
- [ ] Server-Labor (mehrere Clients, großes Projekt)

Die Szenarien aus `typing.perf.ts` (Projekt, Datei, Stelle, getippter Text) wandern in eine Datei, die beide Labore lesen:

```ts
// tests/perf/scenarios.ts
export const scenarios: Scenario[] = [
  { name: 'docs, paragraph', folder: 'docs', path: '/20_features/01_wysiwyg-editing.typ', after: 'One list finds everything', steps: [type(' and quickly typed words')] },
  { name: 'docs, source', … steps: [switchTo('source'), type('…')] },
  { name: 'docs, remote', … steps: [remoteType('…')] },                // fremde Änderung
  { name: 'big, paragraph', folder: 'tests/perf/fixtures/big', … },    // 100+ Seiten
];
```

- **jsdom-Labor** (`perf:typing`): liest dieselben Szenarien und statt eigener Zeitstempel den Sammler aus M3. Bleibt für die Zuordnung zu Funktionen (CPU-Profil).
- **Browser-Labor** (neu, Playwright in Chromium): dieselben Szenarien, echte Tasten, CPU-Drosselung 4×, schreibt eine `Session`.
- **Server-Labor** (neu): zwei bis zwanzig Clients tippen in einen Raum mit großem Projekt; schreibt eine `Session`.

Ein großes Testdokument fehlt heute und gehört dazu, weil die Befunde aus Abschnitt 1 mit der Dokumentlänge wachsen.

### M8 Grenzwerte

- [ ] Verlauf in CI (Artefakt je Lauf, Vergleich mit `main`)
- [ ] Grenzwert für `type.visual` und `type.source` nach den ersten Messungen festlegen
- [ ] Grenzwert in CI prüfen

- **`type.visual`, `type.source`:** Vorschlag 16 ms bis zum Bild im 95. Perzentil bei 4× gedrosselter CPU, davon höchstens 5 ms Handler, und unabhängig von der Dokumentlänge. Die Werte sind eine Setzung und werden nach den ersten Messungen angepasst.
- **Alle anderen:** zuerst nur Verlauf in CI (Artefakt je Lauf, Vergleich mit `main`), Grenzwert erst, wenn die Streuung bekannt ist.

### M9 Reihenfolge

1. Modul und Katalog (M3), Spannen im Tastendruck-Pfad, Browser-Messung (M4). Danach ist die Frage „wie schnell ist Tippen“ in jeder Sitzung beantwortet.
2. Kontext, Ringpuffer, Export, `perf:compare` (M5, M6).
3. Worker- und Rust-Zeiten.
4. Szenarien-Datei, jsdom-Labor auf den Sammler umstellen, Browser-Labor, großes Dokument (M7).
5. Devtools-Tab und Statusleiste.
6. Server-Spannen und Server-Labor.
7. CI-Verlauf, dann der Grenzwert für das Tippen (M8).

### M10 Was daraus für den Tastendruck-Pfad folgt

Aus dem Code gelesen läuft heute zwischen `keydown` und Bild im Visual Editor synchron: die ProseMirror-Transaktion, das Drucken des ganzen Dokuments (`typst-conversion-impl.ts:167`), und über `document.change` alle Zuhörer (versteckter Source Editor, Label-Index mit `JSON.stringify` über die Label-Liste des Projekts, Style-Index, Überschriften-Nummern, Notizkarten, Yjs-Bindung, `project.files()` und Anstoß des Compiles). Die Messung aus M4 zeigt, welche dieser Posten zählen. Zwei Umbauten sind schon jetzt absehbar; sie stehen als V33 und V34 unter Befund 1.1.

---

## Nicht untersucht

- Inhalte der Playwright-Specs und der meisten Testdateien
- `server/lib/diff3`, `local`, `playground`, `fakegitlab`, `config`; Anmeldung und Callback in `auth.go`; der größte Teil von `guest.go`
- Rust-Engine jenseits von `compile` (`world.rs`, `html.rs`, `highlight.rs`)
- Interna der meisten Extensions jenseits der genannten Stellen; Toolbar und Vorschläge des Visual Editors
- tatsächliche Bundle-Größen, Laufzeiten und Speicherverbrauch (nichts wurde gebaut oder gemessen)
- wo Lezer-Grammatik und Typst-Compiler tatsächlich voneinander abweichen
