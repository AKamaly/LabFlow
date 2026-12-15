// The bottom dock's fold, the mirror following a Save As rename, the start
// screen's recent list, and Build Application's icon path.
import { beforeEach, describe, expect, it } from 'vitest';
import { newProgram } from '../../shared/model/schema';
import { useMirror } from '../store/mirror';
import { bottomCollapsed } from './dock-prefs';
import { recentRows } from './Welcome';
import { relativeToDir } from './AppShellWindows';

describe('dock prefs', () => {
  it('folds the bottom dock only on an empty Errors tab the user has not opened out', () => {
    expect(bottomCollapsed({ tab: 'errors', errorCount: 0, expanded: false })).toBe(true);
    expect(bottomCollapsed({ tab: 'errors', errorCount: 2, expanded: false })).toBe(false);
    expect(bottomCollapsed({ tab: 'errors', errorCount: 0, expanded: true })).toBe(false);
    expect(bottomCollapsed({ tab: 'log', errorCount: 0, expanded: false })).toBe(false);
    expect(bottomCollapsed({ tab: 'probes', errorCount: 0, expanded: false })).toBe(false);
  });
});

describe('mirror', () => {
  beforeEach(() => {
    useMirror.setState({ docs: {}, paths: {}, dirty: {}, tabs: [], activeDoc: null });
  });

  it('opens the bottom dock out and back, and keeps the tab', () => {
    const m = useMirror.getState();
    m.toggleDock('bottom', false);
    m.setBottomExpanded(true);
    expect(useMirror.getState().docks).toMatchObject({ bottom: true, bottomExpanded: true, bottomTab: 'errors' });
    useMirror.getState().setBottomExpanded(false);
    expect(useMirror.getState().docks.bottomExpanded).toBe(false);
  });

  it('a Save As rename (a name patch, then saved) renames the tab and the open programs list', () => {
    const m = useMirror.getState();
    m.applyEvent({ t: 'opened', docId: 'doc1', doc: newProgram('Untitled'), path: null, dirty: false });
    m.applyEvent({ t: 'patches', docId: 'doc1', patches: [{ op: 'replace', path: ['name'], value: 'my-first' }] });
    m.applyEvent({ t: 'saved', docId: 'doc1', path: '/w/my-first.lfp' });
    const s = useMirror.getState();
    expect(s.docs['doc1']!.name).toBe('my-first');
    expect(s.paths['doc1']).toBe('/w/my-first.lfp');
  });
});

describe('start screen and Build Application helpers', () => {
  it('lists recent programs and projects with a name and folder, at most eight', () => {
    const rows = recentRows(['/w/a/Bench.lfproj', '/w/a/main.lfp', ...Array.from({ length: 10 }, (_, i) => `/x/p${i}.lfp`)]);
    expect(rows).toHaveLength(8);
    expect(rows[0]).toEqual({ path: '/w/a/Bench.lfproj', name: 'Bench', folder: '/w/a', project: true });
    expect(rows[1]).toMatchObject({ name: 'main', project: false });
  });

  it('keeps an icon inside the project relative to it', () => {
    expect(relativeToDir('/w/Bench', '/w/Bench/icons/app.png')).toBe('icons/app.png');
    expect(relativeToDir('/w/Bench/', '/w/Bench/app.png')).toBe('app.png');
    expect(relativeToDir('/w/Bench', '/elsewhere/app.png')).toBe('/elsewhere/app.png');
  });
});
