// The .lfcontrol file: a program whose panel is the control's face.
// - `valueType` is the one value the control reports to the program that uses it.
// - `panel.items` are the children on the face. `diagram` holds the event handlers.
// - A handler starts at a `ctl.event` node (config.event: init, valueChange, resize or display) and ends in
//   `ctl.set` (a child value, or `@value` for the control's own value) or `ctl.place` (a child's box).
// - Handler diagrams are flat: no structures, no terminals. They run in the panel host, not the run engine.
import { z } from 'zod';
import {
  canonDiagram, canonItem, canonType, dataTypeSchema, diagramSchema, locateJsonError, panelItemSchema,
} from '../../../shared/model/schema';
import { FORMAT_VERSIONS, upgradeDoc, type RawDoc } from '../../../shared/model/migrate';
import type { Diagram, PanelItem } from '../../../shared/model/types';
import type { DataType } from '../../../shared/types/datatype';
import { t } from '../../../shared/i18n';

export const CONTROL_EXT = '.lfcontrol';
export const CONTROL_EVENTS = ['init', 'valueChange', 'resize', 'display'] as const;
export type ControlEvent = (typeof CONTROL_EVENTS)[number];
/** The target of a `ctl.set` that sets the control's own reported value. */
export const SELF_VALUE = '@value';

export interface ControlDoc {
  format: 'labflow.control'; version: 1; id: string; name: string; description: string;
  valueType: DataType;
  panel: { width: number; height: number; items: PanelItem[] };
  diagram: Diagram;
}

export const CTL_KINDS = ['ctl.event', 'ctl.get', 'ctl.set', 'ctl.place'] as const;

export const controlSchema: z.ZodType<ControlDoc> = z
  .object({
    format: z.literal('labflow.control'),
    version: z.literal(FORMAT_VERSIONS['labflow.control']),
    id: z.string(),
    name: z.string(),
    description: z.string(),
    valueType: dataTypeSchema,
    panel: z.object({ width: z.number(), height: z.number(), items: z.array(panelItemSchema) }),
    diagram: diagramSchema,
  })
  .superRefine((doc, ctx) => {
    const items = new Set<string>();
    doc.panel.items.forEach((p, i) => {
      if (items.has(p.id)) ctx.addIssue({ code: 'custom', path: ['panel', 'items', i, 'id'], message: t('controlFile.theFaceItemIdIs', { id: p.id }) });
      items.add(p.id);
      if (p.kind === 'composite' && typeof p.props['path'] !== 'string') {
        ctx.addIssue({ code: 'custom', path: ['panel', 'items', i, 'props', 'path'], message: t('controlFile.aCompositeItemNeedsA') });
      }
    });
    const ids = new Set<string>();
    doc.diagram.nodes.forEach((n, i) => {
      if (ids.has(n.id)) ctx.addIssue({ code: 'custom', path: ['diagram', 'nodes', i, 'id'], message: t('controlFile.theNodeIdIsUsed', { id: n.id }) });
      ids.add(n.id);
      const at = ['diagram', 'nodes', i];
      if (n.frames?.length) ctx.addIssue({ code: 'custom', path: at, message: t('controlFile.eventHandlersCannotUseStructures') });
      if (n.kind === 'terminal') ctx.addIssue({ code: 'custom', path: at, message: t('controlFile.eventHandlersCannotUseTerminals') });
      if (n.kind === 'ctl.event' && !(CONTROL_EVENTS as readonly unknown[]).includes(n.config['event'])) {
        ctx.addIssue({ code: 'custom', path: [...at, 'config', 'event'], message: t('controlFile.anEventNodeNeedsAn', { value: CONTROL_EVENTS.join(', ') }) });
      }
      const target = n.config[n.kind === 'ctl.set' ? 'target' : 'item'];
      if (n.kind === 'ctl.get' || n.kind === 'ctl.place' || n.kind === 'ctl.set') {
        const ok = typeof target === 'string' && (items.has(target) || (n.kind === 'ctl.set' && target === SELF_VALUE)
          || doc.panel.items.some((p) => p.id === target));
        if (!ok) ctx.addIssue({ code: 'custom', path: [...at, 'config'], message: t('controlFile.pointsAtWhichIsNot', { kind: n.kind, value: String(target) }) });
      }
    });
    doc.diagram.wires.forEach((w, i) => {
      for (const end of [w.from, w.to]) {
        if (!ids.has(end.node)) ctx.addIssue({ code: 'custom', path: ['diagram', 'wires', i], message: t('controlFile.wirePointsAtANode', { id: w.id }) });
      }
    });
  });

export type ParseControlResult = { ok: true; doc: ControlDoc } | { ok: false; error: string };

export function parseControl(text: string): ParseControlResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const loc = locateJsonError(text) ?? { pos: 0, reason: (e as Error).message };
    let line = 1, start = 0;
    for (let i = 0; i < loc.pos && i < text.length; i++) if (text[i] === '\n') { line++; start = i + 1; }
    return { ok: false, error: t('controlFile.thisControlFileIsDamaged2', { reason: loc.reason, line, value: loc.pos - start + 1 }) };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { format?: unknown }).format !== 'labflow.control') {
    return { ok: false, error: t('controlFile.thisFileIsNotA') };
  }
  // Older files are upgraded step by step (migrate.ts); newer ones are refused with a plain message.
  const up = upgradeDoc(raw as RawDoc, 'labflow.control');
  if (!up.ok) {
    return { ok: false, error: up.reason === 'newer' ? t('controlFile.thisControlWasSavedBy', { version: up.version })
      : t('controlFile.formatTooOld', { version: up.version }) };
  }
  const r = controlSchema.safeParse(up.doc);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
    return { ok: false, error: t('controlFile.thisControlFileIsDamaged', { where, message: issue.message }) };
  }
  return { ok: true, doc: r.data };
}

/** Stable key order, like program files, so saves diff cleanly. */
export function serializeControl(doc: ControlDoc): string {
  const o = {
    format: doc.format, version: doc.version, id: doc.id, name: doc.name, description: doc.description,
    valueType: canonType(doc.valueType),
    panel: { width: doc.panel.width, height: doc.panel.height, items: doc.panel.items.map(canonItem) },
    diagram: canonDiagram(doc.diagram),
  };
  return JSON.stringify(o, null, 2) + '\n';
}

export function newControl(name: string, valueType: DataType): ControlDoc {
  return {
    format: 'labflow.control', version: 1, id: globalThis.crypto.randomUUID(), name, description: '', valueType,
    panel: { width: 240, height: 96, items: [] }, diagram: { nodes: [], wires: [], notes: [] },
  };
}
