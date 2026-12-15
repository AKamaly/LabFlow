// Dev-only page for the type definition editor. Not part of the app build.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './harness-tokens.css';
import { newTypeDef, type TypeDefDoc } from '../../shared/model/typedef';
import { TypeDefEditor } from '../typedef/TypeDefEditor';

import.meta.glob('../theme/tokens.css', { eager: true });

function Page(): JSX.Element {
  const [doc, setDoc] = useState<TypeDefDoc>(newTypeDef('PSU Settings', { k: 'record', fields: [
    { name: 'voltage', type: { k: 'f64' } }, { name: 'current limit', type: { k: 'f64' } },
    { name: 'output on', type: { k: 'bool' } }, { name: 'channel', type: { k: 'string' } },
  ] }, { kind: 'record', props: {} }));
  const [dirty, setDirty] = useState(true);
  return (
    <div style={{ width: 520, height: 440, margin: 24, border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
      <TypeDefEditor doc={doc} dirty={dirty} onChange={(d) => { setDoc(d); setDirty(true); }} onApply={() => setDirty(false)}
        usedBy={[{ program: '/bench/psu-ramp.lfp', uses: 2 }, { program: '/bench/limit-report.lfp', uses: 1 }, { program: '/bench/soak.lfp', uses: 3 }]} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
