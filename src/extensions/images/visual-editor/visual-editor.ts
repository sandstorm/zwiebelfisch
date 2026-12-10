// Images in the Visual editor. See images in ../images.ts.
import type { SyntaxNode } from '@lezer/common';
import { Extension, Node, type Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Disposable } from '../../../core/disposable/disposable';
import { PathReference } from '../../../core/paths/paths';
import type { QuickPickItem, WindowApi } from '../../../hosts/window/window';
import type { Event } from '../../../core/event-emitter/event-emitter';
import type { TypstDocument } from '../../../core/typst-document/typst-document';
import { hasOnlyArguments, withHash } from '../../../core/typst-syntax/typst-syntax';
import { svg, type RawBoxRenderer, type TypstNodeSpec, type VisualEditorMenuContext } from '../../../hosts/visual-editor/visual-editor';
import type { ExtensionContext } from '../../../hosts/extension-host/extension-host';
import type { TypstParseContext } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { ANNOTATED } from '../model/markers';
import { imageFilePastes, insertImages } from './image-insertion';
import { imagePath } from './image-syntax';
import { IMAGE_BAR, registerImageBarButtons } from './image-bar';
import { ImageTools } from './image-tools';
import { IMAGE_ACCEPT } from '../model/image-files';

/**
 * Images in the Visual editor:
 * - `#image("literal path", ..)` blocks, also as a figure's body and with markers (`annotated(image(..), (x%, y%))`):
 *   code in a box, shown as the image file with resize handles and draggable markers
 * - a bar above the selected image (width; a caption where figures are available)
 * - "Insert image": a path, or the project's images and uploads
 * - image files pasted into the text, uploaded and inserted
 */
export function registerImages(context: Pick<ExtensionContext, 'visualEditor' | 'commands' | 'window'>, options: ImagesOptions): Disposable {
  const { visualEditor, commands, window } = context;
  // each editor's file picker, for "Upload image…"
  const pickers = new WeakMap<Editor, HTMLInputElement>();
  return Disposable.from(
    visualEditor.registerNode(imageSpec()),
    visualEditor.registerFloatingBar(IMAGE_BAR),
    registerImageBarButtons(context, options.prompts, (document) => void importAnnotated(document, options)),
    visualEditor.registerTiptapExtension((editor) => imageUploads(options.assets(editor.document), options.prompts, pickers)),
    commands.registerCommand(INSERT_IMAGE, ({ tiptap, document }: VisualEditorMenuContext) => chooseImage(tiptap, options.assets(document), options.prompts, pickers.get(tiptap))),
    window.registerMenuItem<VisualEditorMenuContext>('visualEditor/insert', {
      command: INSERT_IMAGE,
      title: 'Insert image',
      icon: ICON,
      keywords: ['picture', 'photo', 'figure'],
      order: 10,
      enabled: ({ tiptap }) => tiptap.can().insertContent({ type: 'image' }),
    }),
    // image boxes are raw boxes, too: drawn as their image file rather than as a compiled snippet (priority 100)
    visualEditor.registerRawBoxRenderer((editor) => imageRenderer(options.imageUrls(editor.document)), { priority: 110 }),
    visualEditor.registerRawBoxBehavior((box) => (box.node().type.name === 'image' ? new ImageTools(box, () => void importAnnotated(box.editor.document, options)) : null)),
  );
}

/** Where images ask (an image, a path, a caption, a width) and tell why an upload was refused: the window's. */
export type ImagePrompts = Pick<WindowApi, 'showQuickPick' | 'showInputBox' | 'showErrorMessage'>;

/** Where image files are shown from: the host's project files, as URLs. */
export interface ImageUrls {
  /** A URL of the image file `path` (as written in `#image(..)`), or null if there is none. */
  imageUrl(path: PathReference): string | null;
  /** Fires whenever images may have changed. */
  readonly onDidChange: Event<void>;
}

/** What the images in a document's Visual editor come from: the project and the window (see images.ts). */
export interface ImagesOptions {
  /** What "Insert image" offers in a document: the project's images and uploads. */
  assets(document: TypstDocument): ImageAssets;
  /** Image files shown in place of the call while it is not edited. */
  imageUrls(document: TypstDocument): ImageUrls;
  /** Where "Insert image" and the image tools ask, and refused uploads are told. */
  prompts: ImagePrompts;
  /**
   * Makes `annotated` (the markers on an image) usable in `document`: defined in a project file and imported there;
   * resolves to why it could not, or null.
   */
  importMarkers(document: TypstDocument): Promise<string | null>;
}

/** Where the Visual editor gets images to insert from: the host's project files. */
export interface ImageAssets {
  /** The project's images, as paths to write in `#image(..)` in this document. */
  list(): PathReference[];
  /** Adds `file` to the project; resolves to the path to write in `#image(..)`, or why it was not added (in words for people). */
  upload(file: File): Promise<{ path: PathReference } | { error: string }>;
}

function imageSpec(): TypstNodeSpec {
  const block = (p: TypstParseContext, call: SyntaxNode, sep: string | null) => {
    const src = p.text(withHash(call));
    return hasOnlyArguments(call) && imagePath(src) !== null ? p.schema.nodes.image.create({ src, sep }) : null;
  };
  return {
    name: 'image',
    tiptap: Image,
    typst: {
      // `annotated(image(..), (12%, 20%), ..)`: an image with markers (see model/markers.ts)
      parseTypst: { calls: { image: { block }, [ANNOTATED]: { block } } },
      labelled: true,
    },
    view: { box: 'code' },
  };
}

/**
 * A standalone `#image("path", ..)` call. Its source is kept and edited like a
 * raw block's; the box shows the image. A figure may hold it as its
 * body (`figureBody`), the call then written without `#`.
 */
const Image = Node.create({
  name: 'image',
  group: 'block figureBody',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { src: { default: '#image("")', rendered: false }, sep: { default: null, rendered: false } };
  },
  renderHTML({ node }) {
    return ['pre', { class: 'zwf-images__box' }, node.attrs.src];
  },
});

/** "Insert image" (the command's argument: the Visual editor menu context). */
const INSERT_IMAGE = 'images.insertImage';

/**
 * What an editor needs for "Insert image": its file picker (in `pickers`, for "Upload image…"), in the editor's
 * frame; image files pasted into the text are uploaded and inserted too. Refused uploads are error messages.
 */
function imageUploads(assets: ImageAssets, prompts: ImagePrompts, pickers: WeakMap<Editor, HTMLInputElement>): Extension {
  return Extension.create({
    name: 'typstImageUploads',
    addProseMirrorPlugins() {
      const editor = this.editor;
      const upload = async (files: File[]) => {
        const { paths, errors } = await uploadImages(assets, files);
        if (paths.length > 0) insertImages(editor, paths);
        for (const error of errors) void prompts.showErrorMessage(error);
      };
      // a plugin view lives exactly as long as the editor's view
      const picker = new Plugin({
        view: (view) => {
          const input = (view.dom.parentElement ?? view.dom).appendChild(imagePicker(view.dom.ownerDocument, (files) => void upload(files)));
          pickers.set(editor, input);
          return { destroy: () => input.remove() };
        },
      });
      return [imageFilePastes((files) => void upload(files)), picker];
    },
  });
}

/** "Insert image": a quick pick of the project's images, "Upload image…" (the editor's `picker`) and "Enter a path…" (an input box). */
async function chooseImage(editor: Editor, assets: ImageAssets, prompts: ImagePrompts, picker: HTMLInputElement | undefined): Promise<void> {
  const images: ImageChoice[] = assets.list().map((path) => ({ label: path, path }));
  const choice = await prompts.showQuickPick([...images, UPLOAD, ENTER_PATH], { title: 'Insert image', placeHolder: 'Choose an image, upload one or enter a path' });
  // the picker opens within the user's gesture (choosing the entry), as browsers require
  if (choice === UPLOAD) picker?.click();
  else if (choice === ENTER_PATH) {
    const path = await prompts.showInputBox({ title: 'Insert image', prompt: 'Image path', placeHolder: 'images/figure.png' });
    if (path?.trim()) insertImages(editor, [PathReference.of(path.trim())]);
    else editor.commands.focus();
  } else if (choice?.path) insertImages(editor, [choice.path]);
  else editor.commands.focus();
}

/** An entry of the "Insert image" pick: one of the project's images, or what else to do. */
type ImageChoice = QuickPickItem & { readonly path?: PathReference };

const UPLOAD: ImageChoice = { label: 'Upload image…' };
const ENTER_PATH: ImageChoice = { label: 'Enter a path…' };

const ICON = svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>');

/** After markers changed in `document`: `annotated` imported (`ImagesOptions.importMarkers`); a refusal is an error message. */
async function importAnnotated(document: TypstDocument, options: ImagesOptions): Promise<void> {
  const problem = await options.importMarkers(document);
  if (problem !== null) void options.prompts.showErrorMessage(`The marker functions were not added: ${problem}`);
}

/** Image boxes show their file (following path edits at once). */
function imageRenderer(urls: ImageUrls): RawBoxRenderer {
  return {
    renders: (node) => node.type.name === 'image',
    render: async (node) => {
      const path = imagePath(node.attrs.src);
      const url = path === null ? null : urls.imageUrl(path);
      return url === null ? null : { url };
    },
    followsEdits: true,
    className: 'zwf-images__picture',
    onDidChange: urls.onDidChange,
  };
}

// --- Image uploads: image files from the computer, picked for "Insert image" or dropped, added to the project one by one

/** Uploads `files` one by one: the paths of those added, and why the others were not. */
async function uploadImages(assets: ImageAssets, files: readonly File[]): Promise<{ paths: PathReference[]; errors: string[] }> {
  const paths: PathReference[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const result = await assets.upload(file);
    if ('path' in result) paths.push(result.path);
    else errors.push(result.error);
  }
  return { paths, errors };
}

/** A hidden file input for the image formats Typst can show (others would only be refused after picking); `choose` gets what was picked. */
function imagePicker(doc: Document, choose: (files: File[]) => void): HTMLInputElement {
  const picker = doc.createElement('input');
  picker.type = 'file';
  picker.accept = IMAGE_ACCEPT;
  picker.multiple = true;
  picker.hidden = true;
  picker.dataset.testid = 'zwf-image-picker';
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length > 0) choose(files);
  });
  return picker;
}
