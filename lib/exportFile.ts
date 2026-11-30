import { Platform } from 'react-native';

// Save / share a text file (used for the CSV month-end exports).
// Web: downloads it. Phone: opens the share sheet (save to Files, email, WhatsApp...).
export async function saveTextFile(filename: string, content: string, mime = 'text/csv') {
  // The BOM makes Excel read accents and symbols correctly.
  const data = '\ufeff' + content;

  if (Platform.OS === 'web') {
    const g: any = globalThis;
    const blob = new g.Blob([data], { type: `${mime};charset=utf-8` });
    const url = g.URL.createObjectURL(blob);
    const a = g.document.createElement('a');
    a.href = url;
    a.download = filename;
    g.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => g.URL.revokeObjectURL(url), 1000);
    return;
  }

  const FileSystem = require('expo-file-system/legacy');
  const Sharing = require('expo-sharing');
  const path = FileSystem.cacheDirectory + filename;
  await FileSystem.writeAsStringAsync(path, data, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(path, { mimeType: mime, dialogTitle: filename });
  }
}

/** One CSV cell, quoted when needed. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');
