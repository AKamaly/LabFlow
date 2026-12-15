// Tools > Instruments (UI): Find lists every resource, Identify asks `*IDN?`, and "Add to project as"
// saves an alias. Self-contained: the shell passes `api`. ShellWindows.tsx backs `api` with the instruments IPC.
import { useCallback, useEffect, useState } from 'react';
import type { DiscoveredResource } from '../../engine/contracts';
import { usbDaqLabel, type UsbDaqDevice } from '../../io/daq/usb-daq';
import './instruments-window.css';
import { t } from '../i18n';

export interface InstrumentsApi {
  /** Scans USB, serial and mDNS and lists the simulators. Can take a few seconds. */
  find(): Promise<DiscoveredResource[]>;
  /** Opens the resource, sends `*IDN?`, closes it, and returns the reply. A rejected promise carries the message. */
  identify(resource: string): Promise<string>;
  /** USB DAQ devices by vendor id (NI, LabJack, MCC), for the notes above the list. Optional. */
  daqDevices?(): Promise<UsbDaqDevice[]>;
}

export interface InstrumentsWindowProps {
  api: InstrumentsApi;
  /** The open project's aliases. Null when no project is open: "Add to project as" is disabled. */
  aliases: { alias: string; resource: string }[] | null;
  onAddAlias(alias: string, resource: string): Promise<void> | void;
  onClose(): void;
  /** Start scanning on open. Default true. */
  autoFind?: boolean;
}

type Idn = { status: 'busy' | 'ok' | 'error'; text: string };

const VIA_LABEL: Record<DiscoveredResource['via'], string> = { usb: 'USB', serial: t('instrumentsWindow.serial'), mdns: 'LAN', sim: t('instrumentsWindow.simulated') };

/** "KEYSIGHT,34461A,MY1,A.01" gives "34461A"; anything else gives "". */
export function suggestAlias(idn: string): string {
  const model = idn.split(',')[1]?.trim() ?? '';
  return model.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The alias error to show, or '' when the alias can be used. */
export function aliasProblem(alias: string, aliases: { alias: string }[]): string {
  const a = alias.trim();
  if (!a) return t('instrumentsWindow.typeAnAlias');
  if (aliases.some((x) => x.alias === a)) return t('instrumentsWindow.theAliasIsAlreadyUsed', { a });
  return '';
}

export function InstrumentsWindow({ api, aliases, onAddAlias, onClose, autoFind = true }: InstrumentsWindowProps): JSX.Element {
  const [found, setFound] = useState<DiscoveredResource[] | null>(null);
  const [daq, setDaq] = useState<UsbDaqDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [idn, setIdn] = useState<Record<string, Idn>>({});
  const [adding, setAdding] = useState<{ resource: string; alias: string; error: string } | null>(null);

  const find = useCallback(async () => {
    setScanning(true);
    setScanError('');
    try {
      const [res, devs] = await Promise.all([api.find(), api.daqDevices ? api.daqDevices().catch(() => []) : Promise.resolve([])]);
      setFound(res);
      setDaq(devs);
    } catch (e) {
      setScanError(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }, [api]);

  useEffect(() => { if (autoFind) void find(); }, [autoFind, find]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !adding) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, adding]);

  const identify = async (resource: string) => {
    setIdn((m) => ({ ...m, [resource]: { status: 'busy', text: '' } }));
    try {
      const text = await api.identify(resource);
      setIdn((m) => ({ ...m, [resource]: { status: 'ok', text } }));
    } catch (e) {
      setIdn((m) => ({ ...m, [resource]: { status: 'error', text: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const aliasOf = (resource: string) => aliases?.find((a) => a.resource === resource)?.alias;
  const commitAlias = async () => {
    if (!adding || !aliases) return;
    const problem = aliasProblem(adding.alias, aliases);
    if (problem) { setAdding({ ...adding, error: problem }); return; }
    try {
      await onAddAlias(adding.alias.trim(), adding.resource);
      setAdding(null);
    } catch (e) {
      setAdding({ ...adding, error: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="lf-inst-backdrop" onPointerDown={onClose} data-testid="instruments-window">
      <div className="lf-inst" role="dialog" aria-label={t('common.instruments')} onPointerDown={(e) => e.stopPropagation()}>
        <header className="lf-inst-head">
          <h2>{t('common.instruments')}</h2>
          <button className="lf-inst-btn primary" onClick={() => void find()} disabled={scanning}>{scanning ? t('instrumentsWindow.looking') : found ? t('instrumentsWindow.findAgain') : t('common.find')}</button>
          <button className="lf-inst-close" aria-label={t('common.close')} onClick={onClose}>✕</button>
        </header>
        <div className="lf-inst-body">
          {scanError ? <div className="lf-inst-note bad" role="alert">{scanError}</div> : null}
          {scanning && !found ? <div className="lf-inst-note">{t('instrumentsWindow.scanningUsbSerialPortsAnd')}</div> : null}
          {found && !found.length ? <div className="lf-inst-note">{t('instrumentsWindow.nothingFound')}</div> : null}
          {aliases === null ? <div className="lf-inst-note">{t('instrumentsWindow.openAProjectToSave')}</div> : null}
          {daq.length ? (
            <ul className="lf-inst-daq" aria-label={t('instrumentsWindow.dataAcquisitionDevices')}>
              {daq.map((d, i) => (
                <li key={`${d.vid}:${d.pid}:${i}`} className="lf-inst-daq-row" data-supported={d.supported} data-testid={`daq-${d.vendor}`}>
                  <span className="lf-inst-via" data-via={d.supported ? 'daq' : 'unsupported'}>{d.supported ? 'DAQ' : t('instrumentsWindow.noDriver')}</span>
                  <span className="lf-inst-info">
                    <span className="lf-inst-desc">{usbDaqLabel(d)}</span>
                    <span className="lf-inst-daq-note">{d.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {found ? <div className="lf-inst-note" data-testid="instruments-visa-note">{t('instrumentsWindow.visaNote')}</div> : null}
          {[(found ?? []).filter((r) => !r.other), (found ?? []).filter((r) => r.other)].map((group, gi) => (group.length || gi === 0) ? (
          <div key={gi} className="lf-inst-group" data-testid={gi ? 'instruments-other-serial' : undefined}>
          {gi ? <>
            <h3 className="lf-inst-group-head">{t('instrumentsWindow.otherSerialPorts')}</h3>
            <div className="lf-inst-note">{t('instrumentsWindow.otherSerialPortsNote')}</div>
          </> : null}
          <ul className="lf-inst-list">
            {group.map((r) => {
              const id = idn[r.resource];
              const existing = aliasOf(r.resource);
              const editing = adding?.resource === r.resource ? adding : null;
              return (
                <li key={r.resource} className="lf-inst-row" data-testid={`resource-${r.resource}`}>
                  <div className="lf-inst-line">
                    <span className="lf-inst-via" data-via={r.via}>{VIA_LABEL[r.via]}</span>
                    <span className="lf-inst-info">
                      <span className="lf-inst-desc">{r.description}</span>
                      <code className="lf-inst-res">{r.resource}</code>
                    </span>
                    <span className="lf-inst-actions">
                      {existing ? <span className="lf-inst-alias" title={t('instrumentsWindow.aliasInThisProject')}>{existing}</span> : null}
                      <button className="lf-inst-btn" onClick={() => void identify(r.resource)} disabled={id?.status === 'busy'}>{t('common.identify')}</button>
                      {!existing ? (
                        <button className="lf-inst-btn" disabled={aliases === null} title={aliases === null ? t('instrumentsWindow.openAProjectFirst') : undefined}
                          onClick={() => setAdding({ resource: r.resource, alias: suggestAlias(id?.status === 'ok' ? id.text : '') || suggestAlias(r.description), error: '' })}>
                          {t('instrumentsWindow.addToProjectAs')}
                        </button>
                      ) : null}
                    </span>
                  </div>
                  {id ? (
                    <div className={`lf-inst-idn ${id.status}`} role={id.status === 'error' ? 'alert' : undefined}>
                      {id.status === 'busy' ? t('sidebar.askingIdn') : id.status === 'ok' ? <><span className="lf-inst-q">*IDN?</span> {id.text}</> : id.text}
                    </div>
                  ) : null}
                  {editing ? (
                    <div className="lf-inst-add">
                      <input autoFocus value={editing.alias} aria-label={t('instrumentsWindow.alias')} placeholder={t('instrumentsWindow.aliasForExampleBenchDmm')} spellCheck={false}
                        onChange={(e) => setAdding({ ...editing, alias: e.target.value, error: '' })}
                        onKeyDown={(e) => { if (e.key === 'Enter') void commitAlias(); if (e.key === 'Escape') setAdding(null); }} />
                      <button className="lf-inst-btn primary" onClick={() => void commitAlias()}>{t('common.add2')}</button>
                      <button className="lf-inst-btn" onClick={() => setAdding(null)}>{t('common.cancel')}</button>
                      {editing.error ? <div className="lf-inst-error" role="alert">{editing.error}</div> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          </div>
          ) : null)}
        </div>
      </div>
    </div>
  );
}
