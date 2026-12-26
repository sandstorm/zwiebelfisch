// Tests for imports.ts: the sources other extensions register, over a fake context.
import { expect, it } from 'vitest';
import { ProjectPath } from '../../core/paths/paths';
import { SourceRange } from '../../core/typst-document/typst-document';
import type { ExtensionContext } from '../../hosts/extension-host/extension-host';
import { LanguagesHost } from '../../hosts/languages/languages';
import { imports } from './imports';

it('adds the import of a registered name to pasted text that uses it, until the source is disposed', () => {
  const languages = new LanguagesHost();
  const { registerSource } = imports().activate({ languages, subscriptions: [] } as unknown as ExtensionContext);
  const source = registerSource({ name: 'mermaid', module: '@preview/merman:0.4.0' });
  const [{ provider }] = languages.getDocumentPasteEditProviders('typst');
  const document = { path: ProjectPath.of('/main.typ'), languageId: 'typst', text: 'Text\n' };
  const pasted = { title: 'Typst', kind: 'typst', insertText: '#mermaid("a")' };
  const clipboard = { getData: () => '' } as unknown as DataTransfer;
  const added = () => provider.resolveDocumentPasteEdit!(pasted, document, [SourceRange.of({ from: 5, to: 5 })], clipboard)!.additionalEdit!.map(({ insert }) => insert);
  expect(added().join('')).toContain('#import "@preview/merman:0.4.0": mermaid');
  source.dispose();
  expect(added()).toEqual([]);
});
