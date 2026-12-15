// Prints report HTML to a PDF file through a hidden window. The engine asks for this over the ui bridge.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The slice of Electron's BrowserWindow this module uses, so tests can swap in a fake. */
export interface PdfWindow {
  loadURL(url: string): Promise<void>;
  webContents: { printToPDF(opts: { pageSize: 'A4'; printBackground: boolean }): Promise<Buffer> };
  destroy(): void;
}

async function electronWindow(): Promise<PdfWindow> {
  const { BrowserWindow } = await import('electron');
  // Sandboxed and offline: the report is one self-contained HTML file, so it needs no scripts or network.
  return new BrowserWindow({
    show: false, width: 794, height: 1123,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  }) as unknown as PdfWindow;
}

export async function printToPdf(html: string, absPath: string, makeWindow: () => PdfWindow | Promise<PdfWindow> = electronWindow): Promise<void> {
  const win = await makeWindow();
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, pdf);
  } finally {
    win.destroy();
  }
}
