import { Disposable } from '../../core/disposable/disposable';
import type { Extension } from '../../hosts/extension-host/extension-host';
import { stepZoom, toZoom } from './model/zoom';

/**
 * Zoom of the Visual editor, as in a word processor: −, the zoom now (a click goes back to 100%) and + in its toolbar,
 * and their commands (`visualZoom.zoomOut`, `reset`, `zoomIn`).
 *
 * It makes the text and its pictures bigger, for this viewer (kept across visits), in every Visual editor; the document
 * stays as it is.
 */
export function visualZoom(): Extension {
  return {
    id: 'visual-zoom',
    contributes: {
      commands: [
        { command: ZOOM_OUT, title: 'Zoom out in the Visual editor' },
        { command: RESET, title: 'Zoom the Visual editor to 100%' },
        { command: ZOOM_IN, title: 'Zoom in in the Visual editor' },
      ],
    },
    activate({ window, commands, globalState, subscriptions }) {
      let percent = toZoom(globalState.get<unknown>(ZOOM_KEY));
      // what shows the zoom: the text's size and the button naming it, both made anew when it changes
      const showing = () =>
        Disposable.from(
          window.registerStyleSheet(`.zwf-visual { --zwf-visual-zoom: ${percent / 100}; }`),
          window.registerMenuItem('visualEditor/toolbar', { command: RESET, title: 'Zoom to 100%', shortTitle: `${percent}%`, group: GROUP, order: 20 }),
        );
      let shown = showing();
      const zoom = (to: number) => {
        percent = to;
        void globalState.update(ZOOM_KEY, percent);
        shown.dispose();
        shown = showing();
      };
      subscriptions.push(
        new Disposable(() => shown.dispose()),
        commands.registerCommand(ZOOM_OUT, () => zoom(stepZoom(percent, -1))),
        commands.registerCommand(RESET, () => zoom(100)),
        commands.registerCommand(ZOOM_IN, () => zoom(stepZoom(percent, 1))),
        window.registerMenuItem('visualEditor/toolbar', { command: ZOOM_OUT, title: 'Zoom out', shortTitle: '−', group: GROUP, order: 10 }),
        window.registerMenuItem('visualEditor/toolbar', { command: ZOOM_IN, title: 'Zoom in', shortTitle: '+', group: GROUP, order: 30 }),
      );
    },
  };
}

const ZOOM_OUT = 'visualZoom.zoomOut';
const RESET = 'visualZoom.reset';
const ZOOM_IN = 'visualZoom.zoomIn';

/** Its buttons' group in the toolbar: the last one. */
const GROUP = '8_zoom';

/** Where the zoom is kept (`globalState`). */
const ZOOM_KEY = 'percent';
