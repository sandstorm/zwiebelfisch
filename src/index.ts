// The package's public API, and the only file that re-exports. Used by:
// - pages, through createEditor or <zwiebelfisch-editor> (registered on import)
// - outside extensions, which import only the types they implement or declare; everything else they reach through
//   their ExtensionContext, a built-in extension's API by its id (`extensions.getExtension(PDF_EXPORT)`)
import { defineEditorElement } from './editor-element/editor-element';

export { createEditor, type Editor, type EditorOptions } from './editor/editor';
export { EditorElement, defineEditorElement, type EditorChangeDetail } from './editor-element/editor-element';
export { type FileChange, FileContent, type ProjectFiles } from './core/project/project';
export { ProjectPath } from './core/paths/paths';
export { SourceOffset, SourceRange } from './core/typst-document/typst-document';
export type { User } from './core/user/user';
export { type ElementLocation, HTML_ELEMENT_ATTRIBUTE, type HtmlFile, PageIndex, type PdfEntry, Pt } from './core/typst-engine/typst-engine';
export { Disposable } from './core/disposable/disposable';
export { EventEmitter, type Event } from './core/event-emitter/event-emitter';
export { extensionId, type ActivatedExtension, type ExtensionContext, type ExtensionContributions, type ExtensionId, type Extensions, type Memento, type Extension } from './hosts/extension-host/extension-host';
export { HELP, type HelpApi, type HelpLink, type HelpRow, type HelpSection, type HelpSheet } from './extensions/help/help-api';
export { IMPORTS, type ImportsApi, type ImportSource } from './extensions/imports/imports-api';
export { PDF_EXPORT, type PdfExportApi, type PdfExportOption } from './extensions/pdf-export/pdf-export-api';
export { SEARCH_EVERYWHERE, type SearchEverywhereApi, type SearchItem, type SearchProvider } from './extensions/search-everywhere/search-everywhere-api';
export type { Command, Commands, MenuContext, MenuItem } from './hosts/commands/commands';
export type {
  EditorDocument,
  EditorProviderOptions,
  EditorPanel,
  EditorProvider,
  DocumentShowOptions,
  FileDecoration,
  FileDecorationProvider,
  InputBoxOptions,
  MessageItem,
  MessageOptions,
  ProgressOptions,
  QuickPickItem,
  QuickPickOptions,
  SaveDialogOptions,
  SidePanel,
  SidePanelOptions,
  StatusBarPlacement,
  TextEditor,
  TextEditorSelectionChangeEvent,
  TitleBarPlacement,
  WindowApi,
} from './hosts/window/window';
export { ProgressLocation } from './hosts/window/window';
export type { QuickDiffProvider, Scm, SourceControl, SourceControlStatusBarItem } from './hosts/scm/scm';
export type {
  DocumentFilter,
  DocumentLink,
  DocumentLinkProvider,
  DocumentSelector,
  LanguageContribution,
  Languages,
  TextDocument,
} from './hosts/languages/languages';
export type { ConfigurationChangeEvent, ConfigurationProperty, Settings, Workspace, WorkspaceConfiguration } from './hosts/extension-host/workspace/workspace';
export type {
  HtmlBundle,
  PreviewContributions,
  PreviewEntry,
  PreviewMenuContext,
  PreviewOutput,
  PreviewRenderer,
  PreviewRendererInfo,
  PreviewRendererView,
  PreviewViewOption,
  Zoom,
} from './hosts/preview/preview';
export { SOURCE_EDITOR, type CodeMirrorContext, type CodeMirrorSelector, type SourceEditorContributions } from './hosts/source-editor/source-editor';
export type {
  Anchor,
  ChainButton,
  CompletionContext,
  CompletionItem,
  CompletionItemProvider,
  CompletionTrigger,
  FloatingBar,
  RawBoxContext,
  RawBoxBehavior,
  RawBoxPicture,
  RawBoxRenderer,
  RawBoxRendererProvider,
  SourceHighlight,
  SourceHighlightProvider,
  Submenu,
  TypstNodeSpec,
  VisualEditorContext,
  VisualEditorContributions,
  VisualEditorMenuContext,
} from './hosts/visual-editor/visual-editor';
export type {
  Around,
  PlacedNode,
  TypstMarkConversion,
  TypstMarkSpec,
  TypstNodeConversion,
  TypstParseContext,
  TypstParseRules,
  TypstSerializeState,
} from './hosts/visual-editor/typst-conversion/typst-conversion';
export { VISUAL_EDITOR, chainCommand, insertTypst, registerChainButton, setRawBoxDecorations } from './hosts/visual-editor/visual-editor';
// Reading Typst syntax (Lezer nodes of codemirror-lang-typst's grammar) in parse functions: plain functions.
export {
  callArguments,
  calleeName,
  children,
  decodeString,
  hasOnlyArguments,
  isClosedContent,
  namedArgument,
  quote,
  trailingContent,
  TypstNode,
  type TypstNodeName,
  withHash,
} from './core/typst-syntax/typst-syntax';
export { collaboration, type CollaborationOptions } from './extensions/collaboration/collaboration';

// Importing the package makes <zwiebelfisch-editor> available (no-op without a DOM).
defineEditorElement();
