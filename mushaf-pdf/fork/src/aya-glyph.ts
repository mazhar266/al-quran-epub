// Builds the hidden <svg id="ayaGlyph"> that upstream's page_view.ts clones for
// every ayah marker (`document.getElementById("ayaGlyph").firstElementChild`).
//
// On digitalkhatt.org this element comes from the Angular template of
// HBMedinaComponent. The template text is vendored verbatim
// (upstream/excerpts/ayaGlyph.newmadinah.ng-template.svg); this module turns it
// into the same DOM that Angular's compiler + runtime produce from it:
//
//   * `*ngIf="..."` is a structural directive, not an attribute;
//   * comments and whitespace-only text nodes are dropped
//     (Angular's default `preserveWhitespaces: false`);
//   * a static `style="a: b;c: d;"` attribute is parsed and written back as
//     `style="a: b; c: d;"`; every other attribute is copied as written, in
//     source order.
//
// The cloned <g> ends up inside every page's innerHTML, so its serialisation
// has to match the site exactly (checked by verify-fork.mjs: page hashes).

import ayaGlyphTemplate from '../../upstream/excerpts/ayaGlyph.newmadinah.ng-template.svg';

const SVG_NS = 'http://www.w3.org/2000/svg';

function angularStaticStyle(value: string): string {
  return value
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.length > 0)
    .map((declaration) => {
      const colon = declaration.indexOf(':');
      return `${declaration.slice(0, colon).trim()}: ${declaration.slice(colon + 1).trim()};`;
    })
    .join(' ');
}

function instantiate(source: Element): SVGElement {
  const element = document.createElementNS(SVG_NS, source.localName);
  for (const attribute of Array.from(source.attributes)) {
    const value = attribute.name === 'style' ? angularStaticStyle(attribute.value) : attribute.value;
    element.setAttribute(attribute.name, value);
  }
  for (const child of Array.from(source.children)) {
    element.appendChild(instantiate(child));
  }
  return element;
}

export function createAyaGlyph(): SVGSVGElement {
  const markup = ayaGlyphTemplate.replace(/\s\*ngIf="[^"]*"/, '');
  // Parsed as HTML (like Angular's template parser does), which keeps the
  // attributes in source order; <template> content is inert.
  const template = document.createElement('template');
  template.innerHTML = markup;
  const root = template.content.firstElementChild;
  if (!root || template.content.childElementCount !== 1 || root.localName !== 'svg' || root.getAttribute('id') !== 'ayaGlyph') {
    throw new Error('ayaGlyph template could not be parsed');
  }
  return instantiate(root) as SVGSVGElement;
}
