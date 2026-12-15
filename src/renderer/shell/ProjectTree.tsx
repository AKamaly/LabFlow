// Sidebar project tree: Programs (new, rename, remove from project), Instruments (aliases with
// Identify) and Dependencies (subprograms outside the project folder). Self-contained: the shell passes data
// and handlers. Sidebar.tsx renders it.
import { useEffect, useRef, useState } from 'react';
import type { ProjectDoc } from '../../shared/model/types';
import './project-tree.css';
import { t } from '../i18n';

export interface DependencyInfo { path: string; missing: boolean }
/** A class file listed in the project. `rel` matches its entry in ProjectDoc.programs. */
export interface ClassTreeInfo { rel: string; name: string; parent?: string; methods: { name: string; path: string; dynamic: boolean }[]; error?: string }
/** A packed library the project references: read from its manifest; `error` when it cannot load. */
export interface LibraryTreeInfo { rel: string; name: string; version: string; programs: { name: string; path: string }[]; error?: string }
export interface IdentifyState { status: 'busy' | 'ok' | 'error'; text: string }

export interface ProjectTreeProps {
  project: { doc: ProjectDoc; path: string } | null;
  /** Absolute path of the program in front, to highlight its row. */
  activePath?: string | null;
  /** Absolute paths of programs with unsaved changes. */
  dirtyPaths?: string[];
  dependencies?: DependencyInfo[];
  /** Latest Identify result per alias. */
  identify?: Record<string, IdentifyState>;
  onOpenProgram(relPath: string): void;
  /** `name` is what the user typed; main cleans it and adds .lfp. A rejected promise shows its message. */
  onNewProgram(name: string): Promise<void> | void;
  onRenameProgram(relPath: string, name: string): Promise<void> | void;
  onRemoveProgram(relPath: string): void;
  onIdentify(alias: string): void;
  onOpenDependency(absPath: string): void;
  onOpenInstruments(): void;
  onNewProject?(): void;
  onOpenProject?(): void;
  /** Class details for the `.lfclass` entries of ProjectDoc.programs. */
  classes?: ClassTreeInfo[];
  onOpenClass?(rel: string): void;
  /** `path` is the method program's path relative to the class file. */
  onOpenMethod?(classRel: string, path: string): void;
  /** Details for ProjectDoc.libraries. */
  libraries?: LibraryTreeInfo[];
  /** Places a library program as a `sub` node; `subPath` is `<library rel>/<program path>`. Library programs cannot be edited. */
  onPlaceLibraryProgram?(subPath: string): void;
  onAddLibrary?(): void;
  onRemoveLibrary?(rel: string): void;
}

type Editing = { kind: 'new' } | { kind: 'rename'; rel: string } | null;

const baseName = (p: string): string => p.split('/').pop() ?? p;
const stem = (p: string): string => baseName(p).replace(/\.(lfp|lfclass|lfpack-lib)$/i, '');
const isClass = (rel: string): boolean => /\.lfclass$/i.test(rel);

function NameInput({ initial, onDone, onCancel }: { initial: string; onDone(v: string): Promise<void> | void; onCancel(): void }): JSX.Element {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = async () => {
    if (done.current) return;
    if (!value.trim() || value === initial) { done.current = true; onCancel(); return; }
    try {
      await onDone(value);
      done.current = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="lf-pt-edit">
      <input
        ref={ref} value={value} aria-label={t('projectTree.programName')} spellCheck={false}
        onChange={(e) => { setValue(e.target.value); setError(''); }}
        onBlur={() => { if (!error) void commit(); else onCancel(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void commit(); }
          if (e.key === 'Escape') { e.preventDefault(); done.current = true; onCancel(); }
        }}
      />
      {error ? <div className="lf-pt-error" role="alert">{error}</div> : null}
    </div>
  );
}

function Section({ title, count, open, onToggle, actions, children }: { title: string; count?: number; open: boolean; onToggle(): void; actions?: React.ReactNode; children: React.ReactNode }): JSX.Element {
  return (
    <section className="lf-pt-sec">
      <div className="lf-pt-sec-head">
        <button className="lf-pt-twist" aria-expanded={open} onClick={onToggle}>
          <span className="lf-pt-chev" data-open={open} aria-hidden>▸</span>{title}{count !== undefined ? <span className="lf-pt-count">{count}</span> : null}
        </button>
        <span className="lf-pt-actions">{actions}</span>
      </div>
      {open ? children : null}
    </section>
  );
}

export function ProjectTree(p: ProjectTreeProps): JSX.Element {
  const [open, setOpen] = useState({ programs: true, classes: true, libraries: true, instruments: true, dependencies: true });
  const [openItems, setOpenItems] = useState<Record<string, boolean>>({});
  const flip = (key: string) => setOpenItems((m) => ({ ...m, [key]: !m[key] }));
  const [editing, setEditing] = useState<Editing>(null);
  const dir = p.project ? p.project.path.replace(/\/[^/]*$/, '') : '';
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  if (!p.project) {
    return (
      <div className="lf-pt" aria-label={t('common.project')}>
        <div className="lf-pt-empty">{t('projectTree.noProjectIsOpen')}</div>
        <div className="lf-pt-buttons">
          <button onClick={p.onNewProject}>{t('projectTree.newProject')}</button>
          <button onClick={p.onOpenProject}>{t('projectTree.openProject')}</button>
        </div>
      </div>
    );
  }
  const { doc } = p.project;
  const deps = p.dependencies ?? [];
  const programs = doc.programs.filter((r) => !isClass(r));
  const classRels = doc.programs.filter(isClass);
  const libs = doc.libraries ?? [];
  return (
    <div className="lf-pt" aria-label={t('common.project')} data-testid="project-tree">
      <div className="lf-pt-name" title={p.project.path}>{doc.name}</div>

      <Section title={t('projectTree.programs')} count={programs.length} open={open.programs} onToggle={() => toggle('programs')}
        actions={<button className="lf-pt-icon" title={t('projectTree.newProgramInThisProject')} aria-label={t('projectTree.newProgram')} onClick={() => { setOpen((o) => ({ ...o, programs: true })); setEditing({ kind: 'new' }); }}>+</button>}>
        <ul className="lf-pt-list">
          {programs.map((rel) => {
            const abs = `${dir}/${rel}`;
            if (editing?.kind === 'rename' && editing.rel === rel) {
              return <li key={rel}><NameInput initial={stem(rel)} onDone={(v) => p.onRenameProgram(rel, v)} onCancel={() => setEditing(null)} /></li>;
            }
            return (
              <li key={rel} className="lf-pt-row" data-active={p.activePath === abs} data-testid={`program-${stem(rel)}`}>
                <button className="lf-pt-main" title={rel} onClick={() => p.onOpenProgram(rel)} onDoubleClick={() => p.onOpenProgram(rel)}>
                  <span className="lf-pt-glyph" aria-hidden>▤</span>
                  <span className="lf-pt-text">{stem(rel)}</span>
                  {p.dirtyPaths?.includes(abs) ? <span className="lf-pt-dirty" title={t('common.unsavedChanges')} aria-label={t('common.unsavedChanges')}>●</span> : null}
                </button>
                <span className="lf-pt-hover">
                  <button className="lf-pt-icon" title={t('projectTree.rename')} aria-label={t('projectTree.rename2', { stem: stem(rel) })} onClick={() => setEditing({ kind: 'rename', rel })}>✎</button>
                  <button className="lf-pt-icon" title={t('projectTree.removeFromProjectTheFile')} aria-label={t('projectTree.removeFromProject', { stem: stem(rel) })} onClick={() => p.onRemoveProgram(rel)}>−</button>
                </span>
              </li>
            );
          })}
          {editing?.kind === 'new' ? (
            <li><NameInput initial="" onDone={async (v) => { await p.onNewProgram(v); setEditing(null); }} onCancel={() => setEditing(null)} /></li>
          ) : null}
          {!programs.length && editing?.kind !== 'new' ? <li className="lf-pt-empty">{t('projectTree.noProgramsYet')}</li> : null}
        </ul>
      </Section>

      {classRels.length ? (
        <Section title={t('projectTree.classes')} count={classRels.length} open={open.classes} onToggle={() => toggle('classes')}>
          <ul className="lf-pt-list">
            {classRels.map((rel) => {
              const info = p.classes?.find((c) => c.rel === rel);
              const key = `c:${rel}`;
              return (
                <li key={rel} data-testid={`class-${stem(rel)}`}>
                  <div className="lf-pt-row" data-active={p.activePath === `${dir}/${rel}`}>
                    <button className="lf-pt-main" title={rel} onClick={() => p.onOpenClass?.(rel)}>
                      <span className="lf-pt-glyph" aria-hidden>◇</span>
                      <span className="lf-pt-stack">
                        <span className="lf-pt-text">{info?.name ?? stem(rel)}</span>
                        {info?.error ? <span className="lf-pt-idn error">{info.error}</span>
                          : info?.parent ? <span className="lf-pt-sub">{t('projectTree.inheritsFrom', { parent: info.parent })}</span> : null}
                      </span>
                    </button>
                    {info?.methods.length ? (
                      <span className="lf-pt-hover">
                        <button className="lf-pt-icon" aria-expanded={!!openItems[key]} aria-label={t('projectTree.showMethodsOf', { name: info.name })} onClick={() => flip(key)}>
                          {openItems[key] ? '▾' : '▸'}
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {openItems[key] && info ? (
                    <ul className="lf-pt-list lf-pt-nested">
                      {info.methods.map((m) => (
                        <li key={m.name} className="lf-pt-row">
                          <button className="lf-pt-main" title={m.path} onClick={() => p.onOpenMethod?.(rel, m.path)}>
                            <span className="lf-pt-glyph" aria-hidden>ƒ</span>
                            <span className="lf-pt-text">{m.name}</span>
                            {m.dynamic ? <span className="lf-pt-sub">{t('common.dynamic')}</span> : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      {libs.length || p.onAddLibrary ? (
        <Section title={t('projectTree.libraries')} count={libs.length} open={open.libraries} onToggle={() => toggle('libraries')}
          actions={p.onAddLibrary ? <button className="lf-pt-icon" title={t('projectTree.addAPackedLibrary')} aria-label={t('projectTree.addAPackedLibrary')} onClick={p.onAddLibrary}>+</button> : undefined}>
          <ul className="lf-pt-list">
            {libs.map((l) => {
              const info = p.libraries?.find((x) => x.rel === l.path);
              const key = `l:${l.path}`;
              const show = openItems[key] ?? true;
              return (
                <li key={l.path} data-testid={`library-${stem(l.path)}`}>
                  <div className="lf-pt-row" data-missing={!!info?.error}>
                    <button className="lf-pt-main" title={l.path} aria-expanded={show} onClick={() => flip(key)}>
                      <span className="lf-pt-glyph" aria-hidden>▣</span>
                      <span className="lf-pt-stack">
                        <span className="lf-pt-text">{info?.name ?? stem(l.path)}{info?.version ? <span className="lf-pt-sub"> {info.version}</span> : null}</span>
                        {info?.error ? <span className="lf-pt-idn error">{info.error}</span> : <span className="lf-pt-sub">{t('projectTree.packedLibraryReadOnly')}</span>}
                      </span>
                    </button>
                    {p.onRemoveLibrary ? (
                      <span className="lf-pt-hover">
                        <button className="lf-pt-icon" title={t('projectTree.removeFromProjectTheFile')} aria-label={t('projectTree.removeFromProject', { stem: stem(l.path) })}
                          onClick={() => p.onRemoveLibrary?.(l.path)}>−</button>
                      </span>
                    ) : null}
                  </div>
                  {show && info && !info.error ? (
                    <ul className="lf-pt-list lf-pt-nested">
                      {info.programs.map((prog) => (
                        <li key={prog.path} className="lf-pt-row">
                          <button className="lf-pt-main" title={t('projectTree.placeOnTheDiagramIt', { name: prog.name })}
                            onClick={() => p.onPlaceLibraryProgram?.(`${l.path}/${prog.path}`)}>
                            <span className="lf-pt-glyph" aria-hidden>▤</span>
                            <span className="lf-pt-text">{prog.name}</span>
                            <span className="lf-pt-lock" aria-label={t('projectTree.readOnly')}>{t('projectTree.locked')}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
            {!libs.length ? <li className="lf-pt-empty">{t('projectTree.noPackedLibraries')}</li> : null}
          </ul>
        </Section>
      ) : null}

      <Section title={t('common.instruments')} count={doc.instruments.length} open={open.instruments} onToggle={() => toggle('instruments')}
        actions={<button className="lf-pt-icon" title={t('projectTree.findInstruments')} aria-label={t('projectTree.findInstruments')} onClick={p.onOpenInstruments}>⌕</button>}>
        <ul className="lf-pt-list">
          {doc.instruments.map((i) => {
            const id = p.identify?.[i.alias];
            return (
              <li key={i.alias} className="lf-pt-row inst" data-testid={`instrument-${i.alias}`}>
                <div className="lf-pt-main static" title={i.resource}>
                  <span className="lf-pt-glyph" aria-hidden>◈</span>
                  <span className="lf-pt-stack">
                    <span className="lf-pt-text">{i.alias}</span>
                    <span className="lf-pt-sub">{i.resource}</span>
                    {id ? <span className={`lf-pt-idn ${id.status}`}>{id.status === 'busy' ? t('projectTree.asking') : id.text}</span> : null}
                  </span>
                </div>
                <span className="lf-pt-hover">
                  <button className="lf-pt-text-btn" onClick={() => p.onIdentify(i.alias)} disabled={id?.status === 'busy'}>{t('common.identify')}</button>
                </span>
              </li>
            );
          })}
          {!doc.instruments.length ? <li className="lf-pt-empty">{t('projectTree.noInstrumentAliasesUseFind')}</li> : null}
        </ul>
      </Section>

      <Section title={t('projectTree.dependencies')} count={deps.length} open={open.dependencies} onToggle={() => toggle('dependencies')}>
        <ul className="lf-pt-list">
          {deps.map((d) => (
            <li key={d.path} className="lf-pt-row" data-missing={d.missing}>
              <button className="lf-pt-main" title={d.path} disabled={d.missing} onClick={() => p.onOpenDependency(d.path)}>
                <span className="lf-pt-glyph" aria-hidden>{d.missing ? '!' : '↗'}</span>
                <span className="lf-pt-stack">
                  <span className="lf-pt-text">{stem(d.path)}</span>
                  <span className="lf-pt-sub">{d.missing ? t('projectTree.missingFile') : d.path.replace(/\/[^/]*$/, '')}</span>
                </span>
              </button>
            </li>
          ))}
          {!deps.length ? <li className="lf-pt-empty">{t('projectTree.allSubprogramsAreInsideThe')}</li> : null}
        </ul>
      </Section>
    </div>
  );
}
