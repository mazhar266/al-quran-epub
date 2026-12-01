// Rebreak each mushaf page before PageView shapes and justifies its lines.
// Headings, basmalas and sajda phrases retain their original boundaries.
import { getWidth, harfbuzzFonts } from '../../upstream/ClientApp/src/app/components/hbmedina/harfbuzz';
import { LineType, NewMadinahQuranTextService as original, QuranTextService } from '../../upstream/ClientApp/src/app/services/qurantext.service';
import { quranText } from '../../upstream/ClientApp/src/app/services/quran_text_madina';

export const READER_HEIGHT = 356;

interface Passage {
  fixed: boolean;
  words: string[];
  rows: number;
  ratio: number;
}

// Reserve rows for headings and sajda lines, then take extra rows from the
// passage that can absorb their words with the smallest average line width.
function allocateRows(groups: Passage[], weights: number[], excess: number) {
  while (excess-- > 0) {
    let best = -1;
    let narrowest = Infinity;
    for (const [i, group] of groups.entries()) {
      if (group.fixed || group.rows < 2) continue;
      const average = weights[i] / (group.rows - 1);
      if (average < narrowest) {
        best = i;
        narrowest = average;
      }
    }
    if (best < 0) throw new Error('Insufficient reflowable lines for the A5 layout');
    groups[best].rows--;
  }
}

export function makeReaderText(): QuranTextService {
  const font = harfbuzzFonts.get('oldmadina')!;
  const widths = new Map<string, number>();
  function width(word: string) {
    if (!widths.has(word)) widths.set(word, getWidth(original.adjustText(word), font, 1000, null));
    return widths.get(word)!;
  }
  const space = width(' ');
  const ratios: number[][] = [];
  const pages = quranText.map((lines, page) => {
    const groups: Passage[] = [];
    for (const [i, line] of lines.entries()) {
      const info = original.getLineInfo(page, i);
      const fixed = page < 2 || info.lineType !== LineType.Content || Boolean(info.sajda);
      const previous = groups.at(-1);
      if (fixed || !previous || previous.fixed) {
        groups.push({ fixed, words: [], rows: 0, ratio: info.lineWidthRatio });
      }
      const group = groups.at(-1)!;
      group.rows++;
      // Keep every verse medallion together with its preceding word.
      for (const word of line.split(' ')) {
        if (word.startsWith('۝') && group.words.length) group.words[group.words.length - 1] += ' ' + word;
        else group.words.push(word);
      }
    }
    const weights = groups.map(g => g.words.reduce((sum, word) => sum + width(word) + space, 0));
    allocateRows(groups, weights, lines.length - 13);
    const result: string[] = [];
    ratios[page] = [];
    for (const [i, g] of groups.entries()) {
      let start = 0;
      let remaining = weights[i];
      for (let rows = g.rows; rows > 0; rows--) {
        const target = remaining / rows;
        let end = start;
        let used = 0;
        while (end <= g.words.length - rows) {
          const advance = width(g.words[end]) + space;
          if (rows > 1 && end > start && used + advance / 2 > target) break;
          used += advance;
          end++;
        }
        result.push(g.words.slice(start, end).join(' '));
        ratios[page].push(g.fixed ? g.ratio : 1);
        remaining -= used;
        start = end;
      }
    }
    if (result.join(' ') !== lines.join(' ')) throw new Error('Text mismatch on mushaf page ' + (page + 1));
    return result;
  });
  const reader = new QuranTextService(pages, original.mushafType);
  for (const [page, widths] of ratios.entries()) {
    for (const [line, ratio] of widths.entries()) {
      reader.getLineInfo(page, line).lineWidthRatio = ratio;
    }
  }
  if (reader.sajdas.length !== original.sajdas.length) throw new Error('Sajda count changed');
  return reader;
}
