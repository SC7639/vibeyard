import type { Preferences } from '../shared/types.js';
import { getTerminalSurfaceBackgroundColor } from './terminal-background-helpers.js';
import { getAllInstances } from './components/terminal-pane.js';
import { applyShellTerminalsSurface } from './components/project-terminal.js';
import { applyRemoteTerminalsSurface } from './components/remote-terminal-pane.js';
import { syncTerminalRenderers } from './components/terminal-utils.js';

/** Push current preferences into every live xterm instance. */
export function refreshTerminalSurfacesFromPreferences(prefs: Preferences): void {
  const bg = getTerminalSurfaceBackgroundColor(prefs);
  for (const [, inst] of getAllInstances()) {
    inst.terminal.options.theme = { ...inst.terminal.options.theme, background: bg };
  }
  applyShellTerminalsSurface(bg);
  applyRemoteTerminalsSurface(bg);
  // WebGL renders opaque, so an active backdrop needs the DOM renderer. The
  // shared registry covers session panes, project shells and remote panes, and
  // also honours `bidiTextEnabled`. `prefs` may be the modal's unsaved preview.
  syncTerminalRenderers(prefs);
}
