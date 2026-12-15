import { useEffect, useState } from 'react';
import { parentDir } from '../../shared/model/paths';
import { renameProgramRefs } from '../../shared/model/refs';
import type { ProgramDoc } from '../../shared/model/types';
import { applyOps, useMirror } from '../store/mirror';
import { ProjectTree, type ClassTreeInfo, type DependencyInfo, type IdentifyState, type LibraryTreeInfo } from './ProjectTree';
import { joinPath, openSheet, useShellUi } from './shell-ui';
import { pickLibraryProgram } from './pick';
import { t as tr } from '../i18n';

const projectDir = (path: string) => parentDir(path);

/** Throws the IPC failure, so the tree's name field shows it. */
async function must<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

/**
 * Rename (I15): main renames the file, rewrites closed callers on disk and moves the open tab's path. Open callers
 * are fixed here through edit ops, so each keeps one undo step.
 */
async function renameProgram(rel: string, name: string): Promise<void> {
  const r = await must(window.lf.projectTree.renameProgram(rel, name));
  const s = useMirror.getState();
  const byPath: Record<string, ProgramDoc> = {};
  const docOf: Record<string, string> = {};
  for (const id of s.tabs) {
    const p = s.paths[id];
    if (p && s.docs[id]) {
      byPath[p] = s.docs[id];
      docOf[p] = id;
    }
  }
  for (const [path, ops] of Object.entries(renameProgramRefs(byPath, r.oldPath, r.newPath))) {
    if (ops.length && docOf[path]) await applyOps(docOf[path], ops, 'Update subprogram references');
  }
}

/** Left sidebar the project tree, then the open programs. */
export function Sidebar(): JSX.Element {
  const project = useMirror((s) => s.project);
  const tabs = useMirror((s) => s.tabs);
  const docs = useMirror((s) => s.docs);
  const paths = useMirror((s) => s.paths);
  const dirty = useMirror((s) => s.dirty);
  const active = useMirror((s) => s.activeDoc);
  const [deps, setDeps] = useState<DependencyInfo[]>([]);
  const [identify, setIdentify] = useState<Record<string, IdentifyState>>({});
  // Shell integration 3: the Classes and Libraries sections, read again when the project or a class changes.
  const treeVersion = useShellUi((s) => s.treeVersion);
  const [classes, setClasses] = useState<ClassTreeInfo[]>([]);
  const [libraries, setLibraries] = useState<LibraryTreeInfo[]>([]);
  useEffect(() => {
    if (!project) {
      setClasses([]);
      setLibraries([]);
      return;
    }
    let live = true;
    void window.lf.classes.tree().then((r) => {
      if (!live || !r.ok) return;
      setClasses(r.value.classes);
      setLibraries(r.value.libraries);
    });
    return () => {
      live = false;
    };
  }, [project, treeVersion]);

  useEffect(() => {
    if (!project) {
      setDeps([]);
      return;
    }
    let live = true;
    void window.lf.projectTree.dependencies().then((r) => live && r.ok && setDeps(r.value));
    return () => {
      live = false;
    };
  }, [project]);

  const toast = (t: string) => useMirror.getState().toast(t, 'bad');
  const dir = project ? projectDir(project.path) : '';
  return (
    <aside className="lf-sidebar" aria-label={tr('common.project')}>
      <div className="lf-side-head">{tr('common.project')}</div>
      <ProjectTree
        project={project}
        activePath={active ? paths[active] ?? null : null}
        dirtyPaths={tabs.filter((id) => dirty[id] && paths[id]).map((id) => paths[id]!)}
        dependencies={deps}
        identify={identify}
        onOpenProgram={(rel) => {
          // I22: a typedef listed in the project opens in the type editor.
          if (rel.endsWith('.lftype')) {
            void openSheet({ typedef: { path: joinPath(dir, rel) } });
            return;
          }
          if (rel.endsWith('.lfclass')) {
            void openSheet({ classFile: joinPath(dir, rel) });
            return;
          }
          void window.lf.doc.open(joinPath(dir, rel)).then((r) => !r.ok && toast(r.error));
        }}
        onNewProgram={async (name) => {
          await must(window.lf.projectTree.newProgram(name));
        }}
        onRenameProgram={(rel, name) => renameProgram(rel, name)}
        onRemoveProgram={(rel) => void window.lf.projectTree.removeProgram(rel).then((r) => !r.ok && toast(r.error))}
        onIdentify={(alias) => {
          const res = project?.doc.instruments.find((i) => i.alias === alias)?.resource;
          if (!res) return;
          setIdentify((m) => ({ ...m, [alias]: { status: 'busy', text: tr('sidebar.askingIdn') } }));
          void window.lf.instruments.identify(res).then((r) =>
            setIdentify((m) => ({ ...m, [alias]: r.ok ? { status: 'ok', text: r.value || tr('sidebar.emptyReply') } : { status: 'error', text: r.error } })));
        }}
        onOpenDependency={(abs) => void window.lf.doc.open(abs).then((r) => !r.ok && toast(r.error))}
        onOpenInstruments={() => useShellUi.getState().set({ instruments: true })}
        classes={classes}
        onOpenClass={(rel) => void openSheet({ classFile: joinPath(dir, rel) })}
        onOpenMethod={(classRel, p) => {
          const classDir = parentDir(joinPath(dir, classRel));
          void window.lf.doc.open(joinPath(classDir, p)).then((r) => !r.ok && toast(r.error));
        }}
        libraries={libraries}
        onPlaceLibraryProgram={(subPath) => void pickLibraryProgram(subPath)}
        onAddLibrary={() => void window.lf.classes.addLibrary().then((r) => {
          if (!r.ok) toast(r.error);
          else useShellUi.getState().set({ treeVersion: useShellUi.getState().treeVersion + 1 });
        })}
        onRemoveLibrary={(rel) => void window.lf.classes.removeLibrary(rel).then((r) => {
          if (!r.ok) toast(r.error);
          else useShellUi.getState().set({ treeVersion: useShellUi.getState().treeVersion + 1 });   // Minor 17
        })}
        onNewProject={() => void window.lf.project.create()}
        onOpenProject={() => void window.lf.project.open()}
      />
      <div className="lf-side-label">{tr('sidebar.openPrograms')}</div>
      {tabs.map((id) => (
        <button key={id} className={`lf-side-item ${id === active ? 'active' : ''}`} onClick={() => useMirror.getState().setActive(id)}>
          {docs[id]?.name ?? id}
        </button>
      ))}
    </aside>
  );
}
