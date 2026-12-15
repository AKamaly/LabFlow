// Shell integration 2 (I20): mounts the Help window, the Examples browser and Context Help from the help store.
import { useEffect, useState } from 'react';
import type { Guide, RefNode } from '../../shared/help/content';
import type { ExampleEntry } from '../../shared/help/examples';
import { ContextHelp } from '../help/ContextHelp';
import { ExamplesBrowser } from '../help/ExamplesBrowser';
import { HelpWindow } from '../help/HelpWindow';
import { shownTarget, useHelp } from '../help/store';
import { useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';

let helpCache: { guides: Guide[]; nodes: RefNode[] } | null = null;

function HelpSlot(): JSX.Element | null {
  const query = useHelp((s) => s.helpQuery);
  const guide = useHelp((s) => s.helpGuide);
  const [content, setContent] = useState(helpCache);
  useEffect(() => {
    if (content) return;
    void window.lf.help.content().then((r) => {
      if (!r.ok) {
        useMirror.getState().toast(r.error, 'bad');
        useHelp.getState().closeHelp();
        return;
      }
      helpCache = { guides: r.value.guides, nodes: r.value.nodes };
      setContent(helpCache);
    });
  }, [content]);
  if (!content) return null;
  return <HelpWindow guides={content.guides} nodes={content.nodes} initialQuery={query} initialSelection={guide} onClose={() => useHelp.getState().closeHelp()} />;
}

function ExamplesSlot(): JSX.Element | null {
  const [examples, setExamples] = useState<ExampleEntry[] | null>(null);
  useEffect(() => {
    void window.lf.help.examples().then((r) => {
      if (r.ok) setExamples(r.value);
      else {
        useMirror.getState().toast(r.error, 'bad');
        useHelp.getState().closeExamples();
      }
    });
  }, []);
  if (!examples) return null;
  return (
    <ExamplesBrowser examples={examples} onClose={() => useHelp.getState().closeExamples()}
      onOpen={(e) => {
        useHelp.getState().closeExamples();
        void window.lf.help.openExample(e.path).then((r) => {
          if (!r.ok) useMirror.getState().toast(r.error, 'bad');
        });
      }} />
  );
}

export function HelpSurfaces(): JSX.Element {
  const helpOpen = useHelp((s) => s.helpOpen);
  const examplesOpen = useHelp((s) => s.examplesOpen);
  const contextOpen = useHelp((s) => s.contextOpen);
  const target = useHelp(shownTarget);
  const locked = useHelp((s) => !!s.locked);
  useCatalog((s) => s.version);
  return (
    <>
      {contextOpen ? (
        <ContextHelp target={target} catalog={useCatalog.getState().catalog} locked={locked}
          onToggleLock={() => useHelp.getState().toggleLock()} onClose={() => useHelp.getState().closeContext()}
          onMore={(kind) => useHelp.getState().openHelp({ guide: kind })} />
      ) : null}
      {examplesOpen ? <ExamplesSlot /> : null}
      {helpOpen ? <HelpSlot /> : null}
    </>
  );
}
