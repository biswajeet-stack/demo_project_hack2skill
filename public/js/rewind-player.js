/**
 * Rewind player: plays the story slides from rewind.js in a full-screen
 * dialog (auto-advance driven by the progress bar's CSS animation, so pause
 * is a single class), with keyboard control and PNG export per slide.
 */
import { el, replaceChildren } from './dom.js';

const $ = (id) => document.getElementById(id);

/**
 * @param {{getInput: () => {analysis: any, plan: any, records: any[], privateTerms: string[]}}} deps
 */
export function createRewindPlayer({ getInput }) {
  const rewind = { slides: [], index: 0, W: 1080, H: 1920 };

  /** Parse our own SVG string into a node (no innerHTML; slide text is XML-escaped). */
  function svgNode(markup) {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    return document.importNode(doc.documentElement, true);
  }

  function setRewindPaused(paused) {
    $('rewind-dialog').classList.toggle('paused', paused);
    $('rewind-pause').textContent = paused ? 'Play' : 'Pause';
  }

  function showSlide(i) {
    rewind.index = Math.max(0, Math.min(i, rewind.slides.length - 1));
    const slide = rewind.slides[rewind.index];
    replaceChildren($('rewind-stage'), svgNode(slide.svg));
    // The active bar's fill animation drives auto-advance, so pausing the
    // animation (CSS) also pauses the slideshow: one clock, no timers.
    replaceChildren($('rewind-progress'), rewind.slides.map((_, n) => el('span', { class: `seg${n < rewind.index ? ' done' : ''}` },
      n === rewind.index ? el('span', { class: 'fill', onanimationend: () => { if (rewind.index < rewind.slides.length - 1) showSlide(rewind.index + 1); else setRewindPaused(true); } }) : null)));
    $('rewind-live').textContent = `Slide ${rewind.index + 1} of ${rewind.slides.length}: ${slide.label}`;
  }

  async function openRewind() {
    const input = getInput();
    if (!input.analysis) return;
    // Slide builder is loaded on first use only (keeps the initial page small).
    const { buildRewindSlides, W, H } = await import('./rewind.js');
    Object.assign(rewind, { W, H });
    rewind.slides = buildRewindSlides(input);
    if (!rewind.slides.length) return;
    setRewindPaused(false);
    $('rewind-dialog').showModal();
    showSlide(0);
    $('rewind-next').focus();
  }

  function svgToPngDownload(svg, fileName) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = rewind.W;
        canvas.height = rewind.H;
        canvas.getContext('2d').drawImage(img, 0, 0, rewind.W, rewind.H);
        canvas.toBlob((blob) => {
          if (!blob) { reject(new Error('Could not create the image.')); return; }
          const url = URL.createObjectURL(blob);
          const a = el('a', { href: url, download: fileName });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          resolve();
        }, 'image/png');
      };
      img.onerror = () => reject(new Error('Could not render this slide as an image.'));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
  }

  const slideFileName = (i) => `rearview-rewind-${String(i + 1).padStart(2, '0')}-${rewind.slides[i].id}.png`;

  async function downloadCurrentSlide() {
    try { await svgToPngDownload(rewind.slides[rewind.index].svg, slideFileName(rewind.index)); }
    catch (err) { $('rewind-live').textContent = err.message; }
  }

  async function downloadAllSlides() {
    setRewindPaused(true);
    try {
      for (let i = 0; i < rewind.slides.length; i += 1) {
        await svgToPngDownload(rewind.slides[i].svg, slideFileName(i));
        await new Promise((r) => setTimeout(r, 350)); // browsers throttle rapid downloads
      }
      $('rewind-live').textContent = `Downloaded ${rewind.slides.length} images.`;
    } catch (err) {
      $('rewind-live').textContent = err.message;
    }
  }

  function init() {
    $('rewind-btn').addEventListener('click', openRewind);
    $('rewind-btn-report').addEventListener('click', openRewind);
    $('rewind-next').addEventListener('click', () => (rewind.index < rewind.slides.length - 1 ? showSlide(rewind.index + 1) : setRewindPaused(true)));
    $('rewind-prev').addEventListener('click', () => showSlide(rewind.index - 1));
    $('rewind-pause').addEventListener('click', () => setRewindPaused(!$('rewind-dialog').classList.contains('paused')));
    $('rewind-download').addEventListener('click', downloadCurrentSlide);
    $('rewind-download-all').addEventListener('click', downloadAllSlides);
    $('rewind-close').addEventListener('click', () => $('rewind-dialog').close());
    $('rewind-dialog').addEventListener('close', () => replaceChildren($('rewind-stage')));
    $('rewind-dialog').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); $('rewind-next').click(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); showSlide(rewind.index - 1); }
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement && e.target.classList.contains('rewind-ctl'))) {
        e.preventDefault();
        setRewindPaused(!$('rewind-dialog').classList.contains('paused'));
      }
    });
  }

  return { init, open: openRewind };
}
