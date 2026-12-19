/**
 * Multi-file upload with a visible per-file progress list and overall bar.
 * Files are read and parsed in the browser; nothing is uploaded here.
 */
import { el, replaceChildren } from './dom.js';

const $ = (id) => document.getElementById(id);

/**
 * @param {{
 *   addSource: (name: string, text: string, opts?: object) => number,
 *   removeSampleData: () => boolean,
 *   announce: (message: string, kind?: any) => void,
 *   maxBytes: number,
 * }} deps
 * @returns {(fileList: FileList | File[]) => Promise<void>}
 */
export function createUploader({ addSource, removeSampleData, announce, maxBytes }) {
  /**
   * Add several files at once with a visible per-file progress list.
   * The FileList is copied first: it is live, and resetting the input (done
   * right after selection) used to empty it after the first file.
   */
  async function handleFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    const replacedSample = removeSampleData();
    const rows = files.map((file) => ({
      file,
      item: el('li', { class: 'upload-item pending' }, el('span', { class: 'upload-name' }, file.name), el('span', { class: 'upload-state' }, 'Waiting…')),
    }));
    $('upload-progress').hidden = false;
    replaceChildren($('upload-list'), rows.map((r) => r.item));
    let done = 0;
    let added = 0;
    const setRow = (r, cls, text) => {
      r.item.className = `upload-item ${cls}`;
      r.item.querySelector('.upload-state').textContent = text;
    };
    const progress = () => {
      const pct = Math.round((done / files.length) * 100);
      $('upload-bar-fill').style.width = `${pct}%`;
      $('upload-bar-fill').parentElement.setAttribute('aria-valuenow', String(pct));
      $('upload-summary').textContent = `Processing ${Math.min(done + 1, files.length)} of ${files.length} files…`;
    };
    announce(`Adding ${files.length} file${files.length === 1 ? '' : 's'}…`, 'busy');
    progress();
    for (const r of rows) {
      if (r.file.size > maxBytes) {
        setRow(r, 'failed', 'Skipped: larger than 2 MB');
      } else {
        setRow(r, 'active', 'Reading…');
        try {
          const text = await r.file.text();
          setRow(r, 'active', 'Finding entries…');
          await new Promise((resolve) => setTimeout(resolve, 0)); // let the list repaint
          const count = addSource(r.file.name, text, { quiet: true });
          if (count) { setRow(r, 'done', `✓ ${count} entries`); added += 1; } else setRow(r, 'failed', 'No dated entries found');
        } catch {
          setRow(r, 'failed', 'Could not read this file');
        }
      }
      done += 1;
      progress();
    }
    const skipped = files.length - added;
    $('upload-summary').textContent = `Done: ${added} of ${files.length} file${files.length === 1 ? '' : 's'} added${skipped ? `, ${skipped} skipped` : ''}.`;
    announce(added
      ? `${replacedSample ? 'Removed the sample year. ' : ''}Added ${added} of your file${added === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped, see the list)` : ''}. Next: press "Analyse my year".`
      : 'None of those files could be added. See the list under "Upload your files".', added ? 'success' : true);
  }

  return handleFiles;
}
