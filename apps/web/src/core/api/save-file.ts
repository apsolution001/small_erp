import type { DownloadedFile } from './client';

/** Hands a downloaded file to the browser's "save" (an object URL on a temporary link). */
export function saveFile({ blob, filename }: DownloadedFile): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the URL is released.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}
