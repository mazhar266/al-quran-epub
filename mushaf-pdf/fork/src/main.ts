/*
 * Standalone viewer for the New-Madinah mushaf of digitalkhatt.org.
 *
 * This file replaces ONLY the Angular shell of the site's default view
 * (HBMedinaComponent, route /digitalmushaf). Everything that decides what a
 * page looks like - text, line breaking, justification, HarfBuzz shaping,
 * tajweed colouring, the per-line SVG - is upstream code, vendored unmodified
 * under ../../upstream and bundled as is:
 *
 *   components/hbmedina/page_view.ts      PageView.draw() / renderLine()
 *   components/hbmedina/just.service.ts   justification
 *   components/hbmedina/harfbuzz.ts       HarfBuzz (WASM) bindings
 *   services/qurantext.service.ts         mushaf text + line metadata
 *   services/tajweed.service.ts           tajweed colour classes
 *
 * The code below is a plain-DOM port of the parts of
 * ClientApp/src/app/components/hbmedina/hbmedina.component.ts that drive those
 * modules (start-up sequence, viewport, page buffer, visible-page scheduling).
 * Copyright (c) 2019-2020 DigitalKhatt, MIT License (see ../../upstream/LICENSE);
 * upstream notes that some of this logic derives from Mozilla's pdf.js viewer.
 *
 * Contract used by ../../tools/capture.mjs (--target fork):
 *   /?scale=4                       zoom scale (default 4 = the site's "400 %" preset)
 *   window.__forkReady === true     the first pages are rendered and fonts are loaded
 *   #viewer .page                   the 604 page divs
 *   #viewerContainer.scrollTop = page.offsetTop   renders that page
 *   window.__forkLineInfo(n)        glyph id / cluster of every svg child, see line-info.ts
 */

import * as harfbuzz from '../../upstream/ClientApp/src/app/components/hbmedina/harfbuzz';
import { PageView } from '../../upstream/ClientApp/src/app/components/hbmedina/page_view';
import { RenderingStates } from '../../upstream/ClientApp/src/app/components/hbmedina/rendering_states';
import { LineType, NewMadinahQuranTextService } from '../../upstream/ClientApp/src/app/services/qurantext.service';
import { TajweedService } from '../../upstream/ClientApp/src/app/services/tajweed.service';
import { makeReaderText, READER_HEIGHT } from './reader-layout';
import { createAyaGlyph } from './aya-glyph';
import { getLineInfo, installLineInfoRecorder, lineInfoErrors } from './line-info';

// Injected by build.mjs from ../../upstream/upstream.json.
declare const __UPSTREAM_COMMIT__: string;

interface PageFormat {
  width: number;
  height: number;
  fontSize: number;
}

interface VisiblePage {
  id: number;
  x: number;
  y: number;
  view: PageView;
  percent: number;
}

interface VisiblePages {
  first: VisiblePage;
  last: VisiblePage;
  views: VisiblePage[];
}

// --- constants of HBMedinaComponent (New Madinah) ---------------------------

const DEFAULT_CACHE_SIZE = 10;
const readerLayout = new URLSearchParams(location.search).get('layout') === 'a5';
const PAGE_SIZE = { width: 255, height: readerLayout ? READER_HEIGHT : 410 };
const DEFAULT_FONT_SIZE = PAGE_SIZE.width / (16200 / 1000);
const FONT_SCALE = readerLayout ? 0.97 : 1;
const TOOLBAR_HEIGHT = 48;
const ZOOM_PRESETS = ['0.5', '0.75', '1', '1.25', '1.5', '2', '3', '4'];
const DEFAULT_ZOOM = '4';

// --- PDFPageViewBuffer -------------------------------------------------------

class PageViewBuffer {
  private data: PageView[] = [];

  constructor(private size: number) {}

  push(view: PageView) {
    const i = this.data.indexOf(view);
    if (i >= 0) {
      this.data.splice(i, 1);
    }
    this.data.push(view);
    if (this.data.length > this.size) {
      this.data.shift()!.destroy();
    }
  }

  resize(newSize: number, pagesToKeep: VisiblePage[]) {
    this.size = newSize;
    if (pagesToKeep) {
      const pageIdsToKeep = new Set<number>();
      for (let i = 0, iMax = pagesToKeep.length; i < iMax; ++i) {
        pageIdsToKeep.add(pagesToKeep[i].id);
      }
      moveToEndOfArray(this.data, (page) => pageIdsToKeep.has(page.id));
    }
    while (this.data.length > this.size) {
      this.data.shift()!.destroy();
    }
  }

  reset() {
    while (this.data.length > 0) {
      this.data.shift()!.destroy();
    }
  }
}

function moveToEndOfArray<T>(arr: T[], condition: (item: T) => boolean) {
  const moved: T[] = [];
  const len = arr.length;
  let write = 0;
  for (let read = 0; read < len; ++read) {
    if (condition(arr[read])) {
      moved.push(arr[read]);
    } else {
      arr[write] = arr[read];
      ++write;
    }
  }
  for (let read = 0; write < len; ++read, ++write) {
    arr[write] = moved[read];
  }
}

// --- the viewer --------------------------------------------------------------

class MushafViewer {
  readonly quranTextService = readerLayout ? makeReaderText() : NewMadinahQuranTextService;
  readonly tajweedService = new TajweedService();
  readonly totalPages = this.quranTextService.nbPages;

  scale = 1;
  viewport: PageFormat = { width: 0, height: 0, fontSize: 0 };
  itemSize = PAGE_SIZE.height;
  views: PageView[] = [];
  currentPageNumber = 1;
  zoomValue = DEFAULT_ZOOM;

  private buffer = new PageViewBuffer(DEFAULT_CACHE_SIZE);
  private highestPriorityPage: PageView | null = null;
  private visibleViews: VisiblePages | null = null;
  private scrollState = { right: true, down: true, lastX: 0, lastY: 0 };
  private scrollFrame = 0;
  private idleCallbacks: (() => void)[] = [];

  constructor(
    private host: HTMLElement,
    private viewAreaElement: HTMLElement,
    private viewer: HTMLElement,
    private calculatewidthElem: HTMLElement,
    private lineJustify: HTMLElement,
    private tajweedColor: boolean,
    private onPageChange: (pageNumber: number) => void,
  ) {}

  /** Mirrors the body of HBMedinaComponent.ngAfterViewInit() after the fonts are loaded. */
  start(zoomValue: string, pageNumber: number) {
    this.zoomValue = zoomValue;
    this.setViewport(this.getScale(zoomValue), false);

    for (let index = 0; index < this.totalPages; index++) {
      const div = document.createElement('div');
      div.className = 'page';
      this.viewer.appendChild(div);
      this.views[index] = new PageView(div, index, this.calculatewidthElem, this.lineJustify,
        this.viewport, this.tajweedService, this.quranTextService);
    }
    // On the site the zoom control fires once at start-up and again when a
    // preset is chosen; each time every PageView is update()d, which is what
    // puts `font-size` on the page divs (the constructor only sets width/height).
    this.updateWidth();

    this.scrollState = {
      right: true,
      down: true,
      lastX: this.viewAreaElement.scrollLeft,
      lastY: this.viewAreaElement.scrollTop,
    };

    this.setPage(pageNumber);

    // The site listens through cdk's elementScrolled() with
    // startWith(null) + auditTime(0, animationFrameScheduler): one update per
    // animation frame, plus one right after start-up.
    this.viewAreaElement.addEventListener('scroll', () => this.scheduleScrollUpdate(), { passive: true });
    this.scheduleScrollUpdate();

    window.addEventListener('resize', () => {
      if (!(parseFloat(this.zoomValue) > 0)) {
        this.setZoom(this.zoomValue);
      } else {
        this.update();
      }
    });
  }

  private scheduleScrollUpdate() {
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      this.scrollUpdated();
    });
  }

  setPage(pageNumber: number) {
    pageNumber = Math.min(this.totalPages, Math.max(1, Math.floor(pageNumber) || 1));
    const offset = (pageNumber - 1) * this.itemSize;
    this.currentPageNumber = pageNumber;
    this.onPageChange(pageNumber);
    this.viewAreaElement.scrollTo({ top: offset });
  }

  /** Scrolls to a sura header, like the site's side-panel outline. */
  setOutline(outline: { pageIndex: number; lineIndex: number }) {
    const paddingTop = 0.2 * this.viewport.fontSize;
    const y = paddingTop + 1.77 * this.viewport.fontSize * outline.lineIndex;
    const offset = outline.pageIndex * this.itemSize + y;
    this.currentPageNumber = outline.pageIndex + 1;
    this.onPageChange(this.currentPageNumber);
    this.viewAreaElement.scrollTo({ top: offset });
  }

  private setViewport(scale: number, updateView: boolean) {
    const borderWidth = 2;
    this.scale = scale;
    const fontsize = DEFAULT_FONT_SIZE * scale * FONT_SCALE;
    this.viewport = {
      width: Math.floor(PAGE_SIZE.width * this.scale),
      height: Math.floor(PAGE_SIZE.height * this.scale + borderWidth),
      fontSize: fontsize,
    };
    this.itemSize = this.viewport.height;
    if (updateView) {
      this.updateWidth();
    }
  }

  private updateWidth() {
    this.views.forEach((view) => view.update(this.viewport, false));
  }

  getScale(value: string): number {
    let scale = parseFloat(value);
    if (scale > 0) {
      return scale;
    }
    const container = this.host;
    const pageWidthScale = container.clientWidth / PAGE_SIZE.width;
    const pageHeightScale = (container.clientHeight - TOOLBAR_HEIGHT) / PAGE_SIZE.height;
    switch (value) {
      case 'page-actual':
        scale = 1;
        break;
      case 'page-width':
        scale = pageWidthScale;
        break;
      case 'page-height':
        scale = pageHeightScale;
        break;
      case 'page-fit':
        scale = Math.min(pageWidthScale, pageHeightScale);
        break;
      default:
        return 1;
    }
    return scale;
  }

  setZoom(value: string) {
    this.zoomValue = value;
    this.setScale(this.getScale(value));
  }

  private setScale(newScale: number) {
    if (!this.visibleViews) {
      this.setViewport(newScale, true);
      return;
    }
    const oldScale = this.scale;
    const pageIndex = (this.visibleViews.first.id - 1) || 0;
    const element = this.views[pageIndex].div as HTMLElement;
    const top = this.viewAreaElement.scrollTop;
    const offset = (Math.max(0, top - element.offsetTop) / oldScale) * newScale;

    this.setViewport(newScale, true);
    this.viewAreaElement.scrollTo({ top: pageIndex * this.itemSize + offset });
    this.update();
  }

  private update() {
    const visible = this.getVisiblePages();
    const visiblePages = visible.views;
    const numVisiblePages = visiblePages.length;
    if (numVisiblePages === 0) {
      return;
    }
    const newCacheSize = Math.max(DEFAULT_CACHE_SIZE, 2 * numVisiblePages + 1);
    this.buffer.resize(newCacheSize, visiblePages);

    this.forceRendering(visible);

    this.currentPageNumber = visible.views[0].id;
    this.visibleViews = visible;
    this.onPageChange(this.currentPageNumber);
  }

  private isViewFinished(view: PageView) {
    return view.renderingState === RenderingStates.FINISHED;
  }

  private getHighestPriority(visible: VisiblePages, views: PageView[], scrolledDown: boolean, totalPages: number): PageView | null {
    const visibleViews = visible.views;
    const numVisible = visibleViews.length;
    if (numVisible === 0) {
      return null;
    }
    for (let i = 0; i < numVisible; ++i) {
      const view = visibleViews[i].view;
      if (!this.isViewFinished(view)) {
        return view;
      }
    }
    // All the visible views have rendered; try to render next/previous pages.
    if (scrolledDown) {
      const nextPageIndex = visible.last.id;
      // IDs start at 1, so no need to add 1.
      if (views[nextPageIndex] && !this.isViewFinished(views[nextPageIndex]) && nextPageIndex < totalPages) {
        return views[nextPageIndex];
      }
    } else {
      const previousPageIndex = visible.first.id - 2;
      if (views[previousPageIndex] && !this.isViewFinished(views[previousPageIndex])) {
        return views[previousPageIndex];
      }
    }
    // Everything that needs to be rendered has been.
    return null;
  }

  private forceRendering(currentlyVisiblePages: VisiblePages | null): boolean {
    const visiblePages = currentlyVisiblePages || this.getVisiblePages();
    const scrollAhead = this.scrollState.down;
    const pageView = this.getHighestPriority(visiblePages, this.views, scrollAhead, this.totalPages);
    if (pageView) {
      this.buffer.push(pageView);
      this.renderView(pageView);
      return true;
    }
    const callbacks = this.idleCallbacks;
    this.idleCallbacks = [];
    callbacks.forEach((callback) => callback());
    return false;
  }

  private renderView(view: PageView): boolean {
    const oldHigh = this.highestPriorityPage;
    switch (view.renderingState) {
      case RenderingStates.FINISHED:
        return false;
      case RenderingStates.PAUSED:
        this.highestPriorityPage = view;
        view.resume();
        break;
      case RenderingStates.RUNNING:
        this.highestPriorityPage = view;
        break;
      case RenderingStates.INITIAL:
        this.highestPriorityPage = view;
        // (canvasWidth, canvasHeight, texFormat, tajweedColor): the first three are unused by draw().
        view.draw(undefined, undefined, true, this.tajweedColor)
          .catch((error) => {
            console.error(error);
          })
          .finally(() => {
            this.forceRendering(null);
          });
        break;
    }
    if (oldHigh != null && oldHigh != this.highestPriorityPage) {
      oldHigh.pause();
    }
    return true;
  }

  private getVisiblePages(): VisiblePages {
    const scrollEl = this.viewAreaElement;
    let top = scrollEl.scrollTop;
    if (top < 0) top = 0;
    const bottom = top + scrollEl.clientHeight;
    const left = scrollEl.scrollLeft;
    const right = left + scrollEl.clientWidth;

    const firstVisibleIndex = Math.floor(top / this.itemSize);
    let lastVisibleIndex = Math.floor(bottom / this.itemSize);
    lastVisibleIndex = Math.min(this.totalPages - 1, lastVisibleIndex);

    const visible: VisiblePage[] = [];
    for (let currIndex = firstVisibleIndex; currIndex <= lastVisibleIndex; currIndex++) {
      const view = this.views[currIndex];
      const element = view.div as HTMLElement;
      const currentWidth = element.offsetLeft + element.clientLeft;
      const currentHeight = element.offsetTop + element.clientTop;
      const viewWidth = element.clientWidth;
      const viewHeight = element.clientHeight;
      const viewRight = currentWidth + viewWidth;
      const viewBottom = currentHeight + viewHeight;

      const hiddenHeight = Math.max(0, top - currentHeight) + Math.max(0, viewBottom - bottom);
      const hiddenWidth = Math.max(0, left - currentWidth) + Math.max(0, viewRight - right);
      const percent = ((viewHeight - hiddenHeight) * (viewWidth - hiddenWidth) * 100 / viewHeight / viewWidth) | 0;

      visible.push({ id: view.id, x: currentWidth, y: currentHeight, view, percent });
    }

    const first = visible[0];
    const last = visible[visible.length - 1];

    visible.sort((a, b) => {
      const pc = a.percent - b.percent;
      if (Math.abs(pc) > 0.001) {
        return -pc;
      }
      return a.id - b.id; // ensure stability
    });

    return { first, last, views: visible };
  }

  private scrollUpdated() {
    const currentX = this.viewAreaElement.scrollLeft;
    const lastX = this.scrollState.lastX;
    if (currentX !== lastX) {
      this.scrollState.right = currentX > lastX;
    }
    this.scrollState.lastX = currentX;
    const currentY = this.viewAreaElement.scrollTop;
    const lastY = this.scrollState.lastY;
    if (currentY !== lastY) {
      this.scrollState.down = currentY > lastY;
    }
    this.scrollState.lastY = currentY;

    this.update();
  }

  /** Resolves the next time nothing is left to render (visible pages and the look-ahead page are done). */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => {
      this.idleCallbacks.push(resolve);
    });
  }

  lineInfo(pageNumber: number) {
    const pageIndex = Math.floor(pageNumber) - 1;
    const lines = this.quranTextService.quranText[pageIndex];
    if (!lines) return null;
    const isHeaderLine = lines.map((_, lineIndex) => this.quranTextService.getLineInfo(pageIndex, lineIndex).lineType === LineType.Sura);
    return getLineInfo(pageIndex + 1, isHeaderLine);
  }
}

// --- start-up ----------------------------------------------------------------

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing from index.html`);
  return element as T;
}

function setUpToolbar(viewer: MushafViewer) {
  const pageInput = byId<HTMLInputElement>('pageNumber');
  const zoomSelect = byId<HTMLSelectElement>('zoom');
  const suraSelect = byId<HTMLSelectElement>('sura');

  byId('pageCount').textContent = String(viewer.totalPages);
  pageInput.max = String(viewer.totalPages);
  pageInput.addEventListener('change', () => {
    viewer.setPage(parseInt(pageInput.value, 10));
    pageInput.blur(); // the field follows the scroll position again
  });
  byId('prev').addEventListener('click', () => viewer.setPage(viewer.currentPageNumber - 1));
  byId('next').addEventListener('click', () => viewer.setPage(viewer.currentPageNumber + 1));

  const addZoom = (value: string, label: string) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    zoomSelect.appendChild(option);
  };
  addZoom('page-fit', 'Page fit');
  addZoom('page-width', 'Page width');
  for (const value of ZOOM_PRESETS) {
    addZoom(value, `${parseFloat(value) * 100} %`);
  }
  if (!Array.from(zoomSelect.options).some((option) => option.value === viewer.zoomValue)) {
    addZoom(viewer.zoomValue, `${Math.round(parseFloat(viewer.zoomValue) * 100)} %`);
  }
  zoomSelect.value = viewer.zoomValue;
  zoomSelect.addEventListener('change', () => viewer.setZoom(zoomSelect.value));

  viewer.quranTextService.outline.forEach((item, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = `${index + 1}. ${item.name}`;
    suraSelect.appendChild(option);
  });
  suraSelect.addEventListener('change', () => {
    const item = viewer.quranTextService.outline[parseInt(suraSelect.value, 10)];
    if (item) viewer.setOutline(item);
    suraSelect.selectedIndex = 0;
  });
}

async function main() {
  const params = new URLSearchParams(location.search);
  const scaleParam = params.get('scale') || DEFAULT_ZOOM;
  const zoomValue = parseFloat(scaleParam) > 0 || scaleParam === 'page-fit' || scaleParam === 'page-width' ? scaleParam : DEFAULT_ZOOM;
  const pageNumber = parseInt(params.get('page') || '1', 10) || 1;
  const tajweedColor = params.get('tajweed') !== '0';

  const host = byId('app');
  const pageInput = byId<HTMLInputElement>('pageNumber');

  // <svg id="ayaGlyph"> is the first child of the component's host element on the site.
  host.insertBefore(createAyaGlyph(), host.firstChild);

  installLineInfoRecorder();

  // Same order as HBMedinaComponent.ngAfterViewInit().
  await harfbuzz.loadHarfbuzz('assets/hb.wasm');
  // Upstream's loadHarfbuzz() resolves when the WASM binary has been fetched,
  // without waiting for its instantiation; on the site the font download that
  // follows hides that race. Wait for the module binding instead of relying on it.
  while (!harfbuzz.hb) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await harfbuzz.loadAndCacheFont('oldmadina', 'assets/fonts/hb/madina.otf');
  await document.fonts.load('12px oldmadina');
  // Not in upstream: make sure the sura-header font is in before anything is
  // measured or painted (the site lets it arrive with the first header).
  await document.fonts.load('12px digitalkhatt');

  const viewer = new MushafViewer(
    host,
    byId('viewerContainer'),
    byId('viewer'),
    byId('calculatewidthElem'),
    byId('lineJustify'),
    tajweedColor,
    (current) => {
      if (document.activeElement !== pageInput) pageInput.value = String(current);
    },
  );
  viewer.zoomValue = zoomValue;
  setUpToolbar(viewer);

  const firstIdle = viewer.whenIdle();
  viewer.start(zoomValue, pageNumber);

  const w = window as any;
  w.__fork = { viewer, upstreamCommit: __UPSTREAM_COMMIT__ };
  w.__forkLineInfo = (n: number) => viewer.lineInfo(n);
  w.__forkLineInfoErrors = lineInfoErrors;

  await firstIdle;
  await document.fonts.ready;
  w.__forkReady = true;
}

main().catch((error) => {
  console.error(error);
  (window as any).__forkError = String((error && error.stack) || error);
});
