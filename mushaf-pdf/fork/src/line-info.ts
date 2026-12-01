// Cluster export for an optional PDF text layer.
//
// For every text line that upstream's PageView.renderLine() draws, this module
// records which HarfBuzz glyph (glyph id + cluster = UTF-16 index into the line
// string) each child of the line's <g> came from. Nothing in the vendored
// upstream files is changed: three prototype methods are wrapped at runtime,
// the wrappers only observe arguments / return values, and the DOM that
// renderLine() produces is byte-for-byte the same with or without them.
//
//   window.__forkLineInfo(pageNumber) ->
//     null                               page not (completely) rendered yet in this session
//     [ null                             sura-header line (plain HTML text, no svg)
//     | { text, items }, ... ]           one entry per line of the page
//
//   text   the line string exactly as it was handed to HarfBuzz (after
//          QuranTextService.adjustText, i.e. including the inserted U+034F)
//   items  aligned 1:1 with lineDiv.querySelector('svg > g').children:
//            { c, g }  glyph <path>: cluster c, glyph id g
//            { c, g }  cloned ayah ornament <g>: cluster / glyph id of its U+06DD
//                      glyph (the digits <path> that follows repeats the same pair)
//            null      the sajda <line>
//
// The alignment is re-derived from renderLine()'s observable inputs and then
// checked against the DOM it produced (element kinds and every path's `d`), so
// a mismatch cannot go unnoticed: it is reported on window.__forkLineInfoErrors.

import { HarfBuzzBuffer, HarfBuzzFont } from '../../upstream/ClientApp/src/app/components/hbmedina/harfbuzz';
import { PageView } from '../../upstream/ClientApp/src/app/components/hbmedina/page_view';

export interface LineItem {
  c: number;
  g: number;
}

export interface LineInfo {
  text: string;
  items: (LineItem | null)[];
}

interface ShapedGlyph {
  GlyphId: number;
  Cluster: number;
}

interface Recording {
  text: string | null;
  glyphs: ShapedGlyph[] | null;
  outlines: Map<number, string>;
}

const AYA = 0x06dd;

let active: Recording | null = null;

const recorded = new Map<number, (LineInfo | undefined)[]>();
export const lineInfoErrors: string[] = [];

/**
 * @param ornamentContours PageView.ayaLength: leading contours of a U+06DD glyph that renderLine drops
 *                         (the ornament; only the digit contours stay in the <path>)
 * @param hasOrnament      PageView.ayaSvgGroup exists, i.e. a cloned ornament <g> precedes the digits <path>
 */
function align(lineElem: HTMLElement, recording: Recording, ornamentContours: number, hasOrnament: boolean): LineInfo {
  const { text, glyphs, outlines } = recording;
  if (text === null || glyphs === null) {
    throw new Error('renderLine did not shape a line');
  }
  const group = lineElem.querySelector(':scope > svg > g');
  if (!group) {
    throw new Error('renderLine did not append an svg');
  }
  const children = group.children;
  const items: (LineItem | null)[] = [];
  // renderLine caches per glyph id, and decides "is an ayah marker" when the
  // glyph id is first met (walking the buffer from its last glyph to its first).
  const isAya = new Map<number, boolean>();
  let k = 0;
  const expect = (kind: string, d?: string) => {
    const child = children[k];
    if (!child || child.localName !== kind) {
      throw new Error(`child ${k}: expected <${kind}>, found ${child ? '<' + child.localName + '>' : 'nothing'}`);
    }
    if (d !== undefined && child.getAttribute('d') !== d) {
      throw new Error(`child ${k}: path data does not match its glyph outline`);
    }
  };
  for (let i = glyphs.length - 1; i >= 0; i--) {
    const glyph = glyphs[i];
    let aya = isAya.get(glyph.GlyphId);
    if (aya === undefined) {
      aya = text.charCodeAt(glyph.Cluster) === AYA;
      isAya.set(glyph.GlyphId, aya);
    }
    const outline = outlines.get(glyph.GlyphId);
    if (outline === undefined) {
      throw new Error(`glyph ${glyph.GlyphId} was never drawn`);
    }
    const item: LineItem = { c: glyph.Cluster, g: glyph.GlyphId };
    if (aya) {
      const digits = outline.split('Z').slice(ornamentContours).filter((a) => a.length).join('Z');
      if (hasOrnament) {
        expect('g');
        items.push(item);
        k++;
      }
      expect('path', digits);
      items.push({ ...item });
      k++;
    } else if (outline) {
      expect('path', outline);
      items.push(item);
      k++;
    }
  }
  if (k < children.length && children[k].localName === 'line') {
    items.push(null);
    k++;
  }
  if (k !== children.length) {
    throw new Error(`${children.length - k} unexplained element(s) at the end of the line`);
  }
  return { text, items };
}

export function installLineInfoRecorder(): void {
  const bufferProto = HarfBuzzBuffer.prototype as any;
  const fontProto = HarfBuzzFont.prototype as any;
  const pageViewProto = PageView.prototype as any;

  const addText = bufferProto.addText;
  bufferProto.addText = function (this: unknown, text: string) {
    if (active) active.text = text;
    return addText.apply(this, arguments);
  };

  // renderLine() calls buffer.shape() (which itself returns this.json()) and
  // then buffer.json(); the last array returned is the one it iterates.
  const json = bufferProto.json;
  bufferProto.json = function (this: unknown) {
    const result = json.apply(this, arguments);
    if (active) active.glyphs = result;
    return result;
  };

  const glyphToSvgPath = fontProto.glyphToSvgPath;
  fontProto.glyphToSvgPath = function (this: unknown, glyphId: number) {
    const path = glyphToSvgPath.apply(this, arguments);
    if (active) active.outlines.set(glyphId, path);
    return path;
  };

  const renderLine = pageViewProto.renderLine;
  pageViewProto.renderLine = function (this: { id: number; ayaLength: number; ayaSvgGroup: unknown }, lineElem: HTMLElement, lineIndex: number) {
    const recording: Recording = { text: null, glyphs: null, outlines: new Map() };
    const outer = active;
    active = recording;
    let result;
    try {
      result = renderLine.apply(this, arguments);
    } finally {
      active = outer;
    }
    let lines = recorded.get(this.id);
    if (!lines) {
      lines = [];
      recorded.set(this.id, lines);
    }
    try {
      lines[lineIndex] = align(lineElem, recording, this.ayaLength, !!this.ayaSvgGroup);
    } catch (error) {
      lines[lineIndex] = undefined;
      const message = `page ${this.id} line ${lineIndex + 1}: ${(error as Error).message}`;
      lineInfoErrors.push(message);
      console.error('[fork] line info: ' + message);
    }
    return result;
  };
}

/**
 * @param pageNumber 1-based page number
 * @param isHeaderLine per line of that page: true for sura-header lines (which renderLine never sees)
 */
export function getLineInfo(pageNumber: number, isHeaderLine: boolean[]): (LineInfo | null)[] | null {
  const lines = recorded.get(pageNumber);
  if (!lines) return null;
  const out: (LineInfo | null)[] = [];
  for (let i = 0; i < isHeaderLine.length; i++) {
    if (isHeaderLine[i]) {
      out.push(null);
    } else if (lines[i]) {
      out.push(lines[i] as LineInfo);
    } else {
      return null;
    }
  }
  return out;
}
