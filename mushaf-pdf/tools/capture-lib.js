// Browser-side capture helpers. Injected (unchanged) into BOTH the pristine
// upstream site and the standalone fork, so that the two can be compared and
// the PDF can be built from exactly what the browser laid out.
//
// Everything is reported in CSS px relative to the top-left corner of the
// page's content box (the white page), with y pointing down.
(() => {
  const round = (v) => Math.round(v * 1e6) / 1e6;

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function matrixOf(el, ox, oy) {
    // Full transform from the element's user space to CSS px, relative to page origin.
    // Full double precision: these matrices position every glyph in the PDF.
    const m = el.getScreenCTM();
    return [m.a, m.b, m.c, m.d, m.e - ox, m.f - oy];
  }

  function localTranslate(el) {
    const list = el.transform.baseVal;
    if (list.numberOfItems === 0) return [0, 0];
    const m = list.consolidate().matrix;
    if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) throw new Error('unexpected glyph transform ' + el.getAttribute('transform'));
    return [m.e, m.f];
  }

  // pathTable: Map<string d, index>, shared across pages by the caller.
  function capturePage(pageDiv, pathTable) {
    const pr = pageDiv.getBoundingClientRect();
    const ox = pr.left + pageDiv.clientLeft;
    const oy = pr.top + pageDiv.clientTop;
    const rel = (r) => [r.left - ox, r.top - oy, r.width, r.height].map(round);
    const pcs = getComputedStyle(pageDiv);
    const out = {
      styleAttr: pageDiv.getAttribute('style'),
      width: pageDiv.clientWidth,
      height: pageDiv.clientHeight,
      outerRect: [pr.width, pr.height].map(round),
      fontSize: parseFloat(pcs.fontSize),
      background: pcs.backgroundColor,
      lines: [],
    };
    const pathIndex = (d) => {
      let i = pathTable.get(d);
      if (i === undefined) { i = pathTable.size; pathTable.set(d, i); }
      return i;
    };
    for (const line of pageDiv.children) {
      const lcs = getComputedStyle(line);
      const L = {
        cls: line.className,
        styleAttr: line.getAttribute('style'),
        rect: rel(line.getBoundingClientRect()),
        clientWidth: line.clientWidth,
        clientHeight: line.clientHeight,
        padding: [lcs.paddingTop, lcs.paddingRight, lcs.paddingBottom, lcs.paddingLeft].map(parseFloat),
        margin: [lcs.marginTop, lcs.marginRight, lcs.marginBottom, lcs.marginLeft].map(parseFloat),
      };
      const svg = line.querySelector(':scope > svg');
      if (svg) {
        const g = svg.firstElementChild;
        if (!g || g.tagName !== 'g' || svg.children.length !== 1) throw new Error('unexpected svg structure');
        L.svg = {
          rect: rel(svg.getBoundingClientRect()),
          viewBox: svg.getAttribute('viewBox'),
          width: svg.getAttribute('width'),
          height: svg.getAttribute('height'),
          styleAttr: svg.getAttribute('style'),
          gTransform: g.getAttribute('transform'),
          gMatrix: matrixOf(g, ox, oy),
          items: [],
        };
        for (const el of g.children) {
          const tag = el.tagName;
          if (tag === 'path') {
            const cs = getComputedStyle(el);
            if (cs.stroke !== 'none' || cs.fillRule !== 'nonzero' || cs.opacity !== '1' || cs.fillOpacity !== '1' || cs.display === 'none' || cs.visibility !== 'visible') {
              throw new Error('unexpected glyph paint ' + [cs.stroke, cs.fillRule, cs.opacity, cs.fillOpacity, cs.display, cs.visibility].join('|'));
            }
            const [tx, ty] = localTranslate(el);
            L.svg.items.push({ k: 'p', p: pathIndex(el.getAttribute('d')), x: tx, y: ty, fill: cs.fill, cls: el.getAttribute('class') || '' });
          } else if (tag === 'g') {
            // cloned ayah ornament (#ayaGlyph > g)
            const parts = [];
            for (const c of el.children) {
              if (c.tagName !== 'path') throw new Error('unexpected ornament child ' + c.tagName);
              const cs = getComputedStyle(c);
              if (cs.stroke !== 'none' || cs.fillRule !== 'nonzero' || cs.opacity !== '1' || cs.fillOpacity !== '1') throw new Error('unexpected ornament paint');
              if (c.transform.baseVal.numberOfItems) throw new Error('unexpected ornament child transform');
              parts.push({ p: pathIndex(c.getAttribute('d')), fill: cs.fill });
            }
            L.svg.items.push({ k: 'aya', transform: el.getAttribute('transform'), m: matrixOf(el, ox, oy), parts });
          } else if (tag === 'line') {
            const cs = getComputedStyle(el);
            L.svg.items.push({
              k: 'line',
              x1: +el.getAttribute('x1'), y1: +el.getAttribute('y1'), x2: +el.getAttribute('x2'), y2: +el.getAttribute('y2'),
              stroke: cs.stroke, strokeWidth: parseFloat(cs.strokeWidth), linecap: cs.strokeLinecap, opacity: cs.opacity, strokeOpacity: cs.strokeOpacity,
            });
          } else {
            throw new Error('unexpected svg child ' + tag);
          }
        }
      }
      const span = line.querySelector(':scope > span');
      if (span) {
        const scs = getComputedStyle(span);
        const range = document.createRange();
        range.selectNodeContents(span);
        // Baseline probe: a zero-size inline-block appended to the span sits on
        // the text baseline and does not change the layout of the centred text.
        const before = line.innerHTML;
        const probe = document.createElement('span');
        probe.style.cssText = 'display:inline-block;width:0;height:0;padding:0;margin:0;border:0;vertical-align:baseline;';
        const textRectsBefore = [...range.getClientRects()].map(rel);
        span.appendChild(probe);
        const baselineY = probe.getBoundingClientRect().bottom - oy;
        const textRange = document.createRange();
        textRange.selectNodeContents(span.firstChild);
        const textRectsWithProbe = [...textRange.getClientRects()].map(rel);
        span.removeChild(probe);
        if (line.innerHTML !== before) throw new Error('probe changed the DOM');
        L.sura = {
          text: span.textContent,
          cls: span.className,
          styleAttr: span.getAttribute('style'),
          rect: rel(span.getBoundingClientRect()),
          textRects: textRectsBefore,
          textRectsWithProbe,
          baselineY: round(baselineY),
          fontSize: parseFloat(scs.fontSize),
          fontFamily: scs.fontFamily,
          color: scs.color,
          direction: scs.direction,
          fontFeatureSettings: scs.fontFeatureSettings,
          fontVariationSettings: scs.fontVariationSettings,
          fontKerning: scs.fontKerning,
          letterSpacing: scs.letterSpacing,
          wordSpacing: scs.wordSpacing,
          textRendering: scs.textRendering,
          bg: {
            image: lcs.backgroundImage, size: lcs.backgroundSize, position: lcs.backgroundPosition,
            repeat: lcs.backgroundRepeat, origin: lcs.backgroundOrigin, clip: lcs.backgroundClip,
          },
        };
      }
      if (!svg && !span) throw new Error('line without svg or span');
      out.lines.push(L);
    }
    return out;
  }

  window.__dk = { capturePage, sha256 };
})();
