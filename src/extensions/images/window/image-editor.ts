// Image files read-only in the editing area. See images in ../images.ts.
import { FileContent, type Project } from '../../../core/project/project';
import { ProjectPath } from '../../../core/paths/paths';
import type { EditorProvider } from '../../../hosts/window/window';
import { imageBlob } from '../model/image-files';

/**
 * Image files in the editing area, read-only (images get into the text by dragging or "Insert image"), as they are in
 * `project` now (another user may change them).
 */
export function imageEditor(project: Pick<Project, 'onDidChangeFile'>): EditorProvider {
  return {
    resolveEditor({ path, content }, panel) {
      const editor = new ImageEditor(panel.element);
      editor.show(path, content);
      const changes = project.onDidChangeFile((change) => {
        if (change.kind === 'update' && change.path === path) editor.show(path, change.content);
      });
      panel.onDidDispose(() => {
        changes.dispose();
        editor.dispose();
      });
    },
  };
}

/**
 * The read-only editor of an image file of the project: its name, size and the
 * picture. (Images get into the text by dragging them from the files side panel, or
 * with "Insert image".)
 */
class ImageEditor {
  private readonly root: HTMLElement;
  private objectUrl: string | null = null;

  constructor(parent: HTMLElement) {
    this.root = parent.ownerDocument.createElement('div');
    this.root.className = 'zwf-images__file';
    this.root.dataset.testid = 'zwf-asset';
    parent.append(this.root);
  }

  /** Shows image `path`. */
  show(path: ProjectPath, content: FileContent): void {
    this.release();
    const doc = this.root.ownerDocument;
    const title = doc.createElement('h2');
    title.className = 'zwf-images__file-title';
    title.textContent = ProjectPath.displayName(path);
    const size = doc.createElement('span');
    size.className = 'zwf-images__file-size';
    size.textContent = formatSize(FileContent.bytes(content).length);
    title.append(size);
    const image = doc.createElement('img');
    image.className = 'zwf-images__file-image';
    image.alt = ProjectPath.displayName(path);
    this.objectUrl = URL.createObjectURL(imageBlob(path, content));
    image.src = this.objectUrl;
    this.root.replaceChildren(title, image);
  }

  dispose(): void {
    this.release();
    this.root.remove();
  }

  private release(): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
