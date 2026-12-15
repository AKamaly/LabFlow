// Dev-only page for the Build Application dialog. Not part of the app build.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './harness-tokens.css';
import { BuildDialog } from '../shell/BuildDialog';

import.meta.glob('../theme/tokens.css', { eager: true });
import.meta.glob('../shell/overlays.css', { eager: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BuildDialog
      project={{ format: 'labflow.project', version: 1, name: 'Bench', programs: ['main.lfp', 'psu-ramp.lfp', 'limit-report.lfp'], instruments: [],
        builds: [{ name: 'Bench Logger', title: 'Bench Logger', main: 'main.lfp', icon: 'icons/logger.png', packs: ['daq-labjack'], version: '1.2.0' }] }}
      packs={['daq-labjack', 'daq-mcc', 'my-thermal-pack']}
      onSave={() => undefined}
      onBuild={async () => '/Users/me/Desktop/Bench Logger.app'}
      onClose={() => undefined}
    />
  </StrictMode>,
);
