// The Panel view (I1): the panel lane's PanelEditor, fed from the mirror and the run store. Edits go through main;
// control changes go to the run store (kept for the next run, and sent to the engine during one); selection is
// shared with the Inspector.
import { useCallback, useMemo, useRef } from 'react';
import { PanelEditor, type PanelEditorHandle } from '../panel/PanelEditor';
import { sendUiEvent, sendUiProp, setControlValue, useRun } from '../run/run-store';
import { SIM_RESOURCES } from './sim-resources';
import { applyOps, useMirror } from '../store/mirror';
import { makeLoadControl, useControls } from './controls-store';
import { t } from '../i18n';

const EMPTY: Record<string, unknown> = {};
const EMPTY_TICKS: Record<string, number> = {};
let handle: PanelEditorHandle | null = null;
/** The visible panel editor, for Edit > Make Current Values Default. */
export function activePanel(): PanelEditorHandle | null {
  return handle;
}

export function PanelSurface({ docId }: { docId: string }): JSX.Element {
  const doc = useMirror((s) => s.docs[docId]);
  const running = useMirror((s) => !!s.running[docId]);
  const values = useMirror((s) => s.runValues[docId]);
  const selection = useMirror((s) => s.selection);
  const project = useMirror((s) => s.project);
  const run = useRun((s) => s.byDoc[docId]);
  // I9: control values live in the run store only (what the next run sends), so a remount shows the same values.
  const controlValues = useRun((s) => s.controls[docId]) ?? EMPTY;
  const onControlValues = useCallback((update: (cur: Record<string, unknown>) => Record<string, unknown>) => {
    useRun.setState((s) => {
      const cur = s.controls[docId] ?? EMPTY;
      const next = update(cur);
      return next === cur ? {} : { controls: { ...s.controls, [docId]: next } };
    });
  }, [docId]);
  const ref = useRef<PanelEditorHandle | null>(null);
  // I18: composite items load their .lfcontrol through main; paths are relative to the project folder.
  const docPath = useMirror((s) => s.paths[docId] ?? null);
  const controlsVersion = useControls((s) => s.version);
  const baseDir = project ? project.path.replace(/\/[^/]*$/, '') : docPath ? docPath.replace(/\/[^/]*$/, '') : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loadControl = useMemo(() => makeLoadControl(baseDir), [baseDir, controlsVersion]);

  const selectedIds = useMemo(
    () => (selection.kind === 'panelItem' && selection.docId === docId ? selection.ids : []),
    [selection, docId],
  );
  const onSelect = useCallback((ids: string[]) => {
    const cur = useMirror.getState().selection;
    if (!ids.length && !(cur.kind === 'panelItem' && cur.docId === docId)) return;
    useMirror.getState().select(ids.length ? { kind: 'panelItem', docId, ids } : { kind: 'none' });
  }, [docId]);
  const resources = useMemo(
    () => [...(project?.doc.instruments ?? []).map((i) => i.alias), ...SIM_RESOURCES],
    [project],
  );

  if (!doc) return <div className="lf-empty">{t('panelSlot.thisProgramIsNotOpen')}</div>;
  return (
    <div className="lf-panel-slot-live" data-testid="panel-surface">
      <PanelEditor
        ref={(h) => {
          ref.current = h;
          handle = h;
        }}
        doc={doc}
        onApply={(ops, label) => void applyOps(docId, ops, label)}
        running={running}
        interactiveControls
        runValues={values}
        runTick={run?.tick}
        runTicks={run?.ticks ?? EMPTY_TICKS}
        runStartMs={run?.startedAt || undefined}
        // I7: after the run ends a chart keeps its history; it clears when the next run starts.
        runId={run?.runId ?? run?.lastRunId ?? undefined}
        controlValues={controlValues}
        onProblem={(text) => useMirror.getState().toast(text, 'bad')}
        onControlValues={onControlValues}
        onSetControl={(id, v) => setControlValue(docId, id, v)}
        registered={run?.registered}
        onUiEvent={(out) => sendUiEvent(docId, out)}
        onItemProp={(itemId, prop, value) => sendUiProp(docId, itemId, prop, value)}
        runProps={run?.runProps}
        chartClears={run?.chartClears}
        focusItem={run?.focusItem}
        resources={resources}
        onBrowse={async (mode) => (await window.lf.dialog.file(mode)) ?? undefined}
        loadControl={loadControl}
        selectedIds={selectedIds}
        onSelect={onSelect}
      />
    </div>
  );
}
