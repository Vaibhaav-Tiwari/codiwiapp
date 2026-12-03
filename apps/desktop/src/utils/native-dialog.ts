import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface NativeFolderPickerResult {
  canceled: boolean;
  path?: string;
  error?: string;
}

function findBundledCodiwiExe(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'Codiwi.exe'),
    path.resolve(process.cwd(), '..', 'Codiwi.exe'),
    path.dirname(process.execPath) === '.' ? '' : path.resolve(path.dirname(process.execPath), 'Codiwi.exe'),
    path.dirname(process.execPath) === '.' ? '' : path.resolve(path.dirname(process.execPath), '..', 'Codiwi.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Codiwi', 'Codiwi.exe'),
  ].filter(Boolean);

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }
  return null;
}

export async function showNativeFolderPicker(
  title = 'Select Project Folder',
  initialDir?: string
): Promise<NativeFolderPickerResult> {
  const safeInit = initialDir && fs.existsSync(initialDir) ? path.resolve(initialDir) : '';
  const codiwiExe = findBundledCodiwiExe();
  if (codiwiExe) {
    const outFile = path.join(os.tmpdir(), `codiwi-pick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.txt`);
    const pickerArgs = ['--pick-folder', title, outFile];
    if (safeInit) pickerArgs.push(safeInit);
    try {
      await execFileAsync(codiwiExe, pickerArgs, { windowsHide: false });
      if (fs.existsSync(outFile)) {
        const output = fs.readFileSync(outFile, 'utf8').trim();
        try { fs.unlinkSync(outFile); } catch {}
        if (output.startsWith('PATH:')) {
          const selectedPath = output.replace(/^PATH:/, '').trim();
          if (selectedPath) return { canceled: false, path: selectedPath };
        }
        return { canceled: true };
      }
    } catch {
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
    }
  }

  const safeTitle = title.replace(/"/g, "'");
  const safePsInit = safeInit.replace(/"/g, "'");
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Show()
$owner.Activate()
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = "${safeTitle}"
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = "Select Folder"
$dlg.Filter = "Folders|*.codiwi_folder"
${safePsInit ? `$dlg.InitialDirectory = "${safePsInit}"` : ''}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    $p = $dlg.FileName
    if (Test-Path $p -PathType Container) {
        Write-Output "PATH:$p"
    } else {
        $parent = Split-Path $p -Parent
        if ($parent) { Write-Output "PATH:$parent" } else { Write-Output "CANCELED" }
    }
} else {
    Write-Output "CANCELED"
}
`;

  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      psScript,
    ]);

    const output = stdout.trim();
    if (output.startsWith('PATH:')) {
      const selectedPath = output.replace(/^PATH:/, '').trim();
      return { canceled: false, path: selectedPath };
    }
    return { canceled: true };
  } catch (err: any) {
    return { canceled: true, error: err.message || 'Failed opening native folder dialog' };
  }
}
