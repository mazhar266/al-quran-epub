#!/usr/bin/env node
/*
 * derive-meta.js - derive PDF-outline navigation metadata for the digitalkhatt.org
 * "New Madinah" mushaf (default route /digitalmushaf, HBMedinaComponent) directly
 * from the site's own text file.
 *
 * Usage:  node derive-meta.js [path/to/quran_text_madina.ts] [out.json] [path/to/qurantext.service.ts]
 *         (writes out.json and ayah-index.json next to it; picks up browser-check/sajda-browser.json if present)
 *
 * Everything in the output is derived from the text EXCEPT the three reference
 * tables embedded below (transliterated names, canonical ayah counts, standard
 * juz / hizb-quarter starts), which are only used (a) for the Latin names and
 * (b) to label / verify what the text itself says.  Every use of a reference
 * table is reported under "integrity" / "checks".
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const SRC = process.argv[2] ||
  path.join(__dirname, '..', 'upstream', 'ClientApp', 'src', 'app', 'services', 'quran_text_madina.ts');
const OUT = process.argv[3] || path.join(__dirname, '..', 'data', 'mushaf-meta.json');

// ---------------------------------------------------------------- load text
function loadQuranText(file) {
  let src = fs.readFileSync(file, 'utf8');
  if (!/^let quranText = \[/.test(src) || !/export \{ quranText \};\s*$/.test(src)) {
    throw new Error('unexpected file framing in ' + file);
  }
  src = src.replace(/^let quranText = /, 'quranText = ').replace(/export \{ quranText \};\s*$/, '');
  const ctx = Object.create(null);
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { timeout: 20000 });
  // re-materialise in this realm (plain strings / arrays)
  return JSON.parse(JSON.stringify(ctx.quranText));
}

// ------------------------------------------- verbatim logic from the website
// qurantext.service.ts : adjustText()
function adjustText(text) {
  let newText = text.replaceAll('آ', 'ا͏ٓ');
  newText = newText.replaceAll('أ', 'ا͏ٔ͏');
  newText = newText.replaceAll('ؤ', 'و͏ٔ͏');
  newText = newText.replaceAll('ئ', 'ي͏ٔ͏');
  return newText;
}
// qurantext.service.ts : constructor (sura / basmala / sajda detection).
// The Arabic string literals are read from the service source at run time and NOT retyped here:
// the order of combining marks (e.g. shadda + fatha) matters for the regexes and is easily
// destroyed by copy/paste through tools that normalise text.
const SVC = process.argv[4] || path.join(path.dirname(SRC), 'qurantext.service.ts');
const svcSrc = fs.readFileSync(SVC, 'utf8');
function lit(re, what) {
  const m = svcSrc.match(re);
  if (!m) throw new Error('could not extract ' + what + ' from ' + SVC);
  return m[1];
}
const suraWord = lit(/const suraWord = "([^"\\]*)";/, 'suraWord');
const bism = lit(/const bism = "([^"\\]*)";/, 'bism');
const bismAlts = [...svcSrc.matchAll(/\+ "\|" \+ "([^"\\]*)"/g)].map(m => m[1]);
if (bismAlts.length !== 2) throw new Error('expected 2 alternative basmala literals, got ' + bismAlts.length);
const surabismpattern = '^(?<sura>'
  + suraWord + ' .*)|(?<bism>'
  + bism
  + '|' + bismAlts[0]
  + '|' + bismAlts[1] // indopak
  + ')$';
let sajdapatterns = lit(/let sajdapatterns = "([^"\\]*)";/, 'sajdapatterns');
sajdapatterns = adjustText(sajdapatterns);
const sajdaRegExpr = new RegExp(sajdapatterns, 'du');
const regexpr = new RegExp(surabismpattern, 'u');

// ------------------------------------------------------- reference tables
const TRANSLIT = [
  'Al-Fatihah', 'Al-Baqarah', "Ali 'Imran", 'An-Nisa', "Al-Ma'idah", "Al-An'am", "Al-A'raf", 'Al-Anfal',
  'At-Tawbah', 'Yunus', 'Hud', 'Yusuf', "Ar-Ra'd", 'Ibrahim', 'Al-Hijr', 'An-Nahl', 'Al-Isra', 'Al-Kahf',
  'Maryam', 'Taha', 'Al-Anbiya', 'Al-Hajj', "Al-Mu'minun", 'An-Nur', 'Al-Furqan', "Ash-Shu'ara", 'An-Naml',
  'Al-Qasas', "Al-'Ankabut", 'Ar-Rum', 'Luqman', 'As-Sajdah', 'Al-Ahzab', 'Saba', 'Fatir', 'Ya-Sin',
  'As-Saffat', 'Sad', 'Az-Zumar', 'Ghafir', 'Fussilat', 'Ash-Shura', 'Az-Zukhruf', 'Ad-Dukhan',
  'Al-Jathiyah', 'Al-Ahqaf', 'Muhammad', 'Al-Fath', 'Al-Hujurat', 'Qaf', 'Adh-Dhariyat', 'At-Tur',
  'An-Najm', 'Al-Qamar', 'Ar-Rahman', "Al-Waqi'ah", 'Al-Hadid', 'Al-Mujadilah', 'Al-Hashr',
  'Al-Mumtahanah', 'As-Saff', "Al-Jumu'ah", 'Al-Munafiqun', 'At-Taghabun', 'At-Talaq', 'At-Tahrim',
  'Al-Mulk', 'Al-Qalam', 'Al-Haqqah', "Al-Ma'arij", 'Nuh', 'Al-Jinn', 'Al-Muzzammil', 'Al-Muddaththir',
  'Al-Qiyamah', 'Al-Insan', 'Al-Mursalat', 'An-Naba', "An-Nazi'at", "'Abasa", 'At-Takwir', 'Al-Infitar',
  'Al-Mutaffifin', 'Al-Inshiqaq', 'Al-Buruj', 'At-Tariq', "Al-A'la", 'Al-Ghashiyah', 'Al-Fajr', 'Al-Balad',
  'Ash-Shams', 'Al-Layl', 'Ad-Duha', 'Ash-Sharh', 'At-Tin', "Al-'Alaq", 'Al-Qadr', 'Al-Bayyinah',
  'Az-Zalzalah', "Al-'Adiyat", "Al-Qari'ah", 'At-Takathur', "Al-'Asr", 'Al-Humazah', 'Al-Fil', 'Quraysh',
  "Al-Ma'un", 'Al-Kawthar', 'Al-Kafirun', 'An-Nasr', 'Al-Masad', 'Al-Ikhlas', 'Al-Falaq', 'An-Nas',
];
// canonical (Kufan count, Hafs 'an 'Asim) ayah counts
const CANON_AYAHS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118,
  64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18,
  45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40,
  31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3,
  9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];
// standard juz starts (given in the task, = Tanzil "Juz" table)
const STD_JUZ = [
  [1, 1], [2, 142], [2, 253], [3, 93], [4, 24], [4, 148], [5, 82], [6, 111], [7, 88], [8, 41], [9, 93],
  [11, 6], [12, 53], [15, 1], [17, 1], [18, 75], [21, 1], [23, 1], [25, 21], [27, 56], [29, 46], [33, 31],
  [36, 28], [39, 32], [41, 47], [46, 1], [51, 31], [58, 1], [67, 1], [78, 1],
];
// standard hizb-quarter (rub' al-hizb) starts, 240 entries (as in quran_android's
// MadaniDataSource.quartersArray; cross-checked in crosscheck.py).
// Only the 41 entries with ayah == 1 are NOT recoverable from the text (the mushaf prints no
// rub' sign at the head of a sura): the script takes exactly those 41 from this table and all
// other quarter starts from the U+06DE signs in the text, then reports any difference.
const STD_QUARTERS = [
  [1, 1], [2, 26], [2, 44], [2, 60], [2, 75], [2, 92], [2, 106], [2, 124], [2, 142], [2, 158], [2, 177],
  [2, 189], [2, 203], [2, 219], [2, 233], [2, 243], [2, 253], [2, 263], [2, 272], [2, 283], [3, 15],
  [3, 33], [3, 52], [3, 75], [3, 93], [3, 113], [3, 133], [3, 153], [3, 171], [3, 186], [4, 1], [4, 12],
  [4, 24], [4, 36], [4, 58], [4, 74], [4, 88], [4, 100], [4, 114], [4, 135], [4, 148], [4, 163], [5, 1],
  [5, 12], [5, 27], [5, 41], [5, 51], [5, 67], [5, 82], [5, 97], [5, 109], [6, 13], [6, 36], [6, 59],
  [6, 74], [6, 95], [6, 111], [6, 127], [6, 141], [6, 151], [7, 1], [7, 31], [7, 47], [7, 65], [7, 88],
  [7, 117], [7, 142], [7, 156], [7, 171], [7, 189], [8, 1], [8, 22], [8, 41], [8, 61], [9, 1], [9, 19],
  [9, 34], [9, 46], [9, 60], [9, 75], [9, 93], [9, 111], [9, 122], [10, 11], [10, 26], [10, 53], [10, 71],
  [10, 90], [11, 6], [11, 24], [11, 41], [11, 61], [11, 84], [11, 108], [12, 7], [12, 30], [12, 53],
  [12, 77], [12, 101], [13, 5], [13, 19], [13, 35], [14, 10], [14, 28], [15, 1], [15, 49], [16, 1],
  [16, 30], [16, 51], [16, 75], [16, 90], [16, 111], [17, 1], [17, 23], [17, 50], [17, 70], [17, 99],
  [18, 17], [18, 32], [18, 51], [18, 75], [18, 99], [19, 22], [19, 59], [20, 1], [20, 55], [20, 83],
  [20, 111], [21, 1], [21, 29], [21, 51], [21, 83], [22, 1], [22, 19], [22, 38], [22, 60], [23, 1],
  [23, 36], [23, 75], [24, 1], [24, 21], [24, 35], [24, 53], [25, 1], [25, 21], [25, 53], [26, 1],
  [26, 52], [26, 111], [26, 181], [27, 1], [27, 27], [27, 56], [27, 82], [28, 12], [28, 29], [28, 51],
  [28, 76], [29, 1], [29, 26], [29, 46], [30, 1], [30, 31], [30, 54], [31, 22], [32, 11], [33, 1],
  [33, 18], [33, 31], [33, 51], [33, 60], [34, 10], [34, 24], [34, 46], [35, 15], [35, 41], [36, 28],
  [36, 60], [37, 22], [37, 83], [37, 145], [38, 21], [38, 52], [39, 8], [39, 32], [39, 53], [40, 1],
  [40, 21], [40, 41], [40, 66], [41, 9], [41, 25], [41, 47], [42, 13], [42, 27], [42, 51], [43, 24],
  [43, 57], [44, 17], [45, 12], [46, 1], [46, 21], [47, 10], [47, 33], [48, 18], [49, 1], [49, 14],
  [50, 27], [51, 31], [52, 24], [53, 26], [54, 9], [55, 1], [56, 1], [56, 75], [57, 16], [58, 1],
  [58, 14], [59, 11], [60, 7], [62, 1], [63, 4], [65, 1], [66, 1], [67, 1], [68, 1], [69, 1], [70, 19],
  [72, 1], [73, 20], [75, 1], [76, 19], [78, 1], [80, 1], [82, 1], [84, 1], [87, 1], [90, 1], [94, 1],
  [100, 9],
];

// ------------------------------------------------------------------ helpers
const AYA = '۝', RUB = '۞', SAJDA_SIGN = '۩', CGJ = '͏';
const digitsToInt = s => parseInt([...s].map(c => String.fromCharCode(c.charCodeAt(0) - 0x0660 + 48)).join(''), 10);
const stripCGJ = s => s.replace(/͏/g, '');
const plain = s => stripCGJ(s).normalize('NFC');
const isArabicLetter = c => (c >= 'ء' && c <= 'ي') || c === 'ٱ';
const key = (s, a) => s + ':' + a;

// --------------------------------------------------------------------- main
const raw = loadQuranText(SRC);
const text = raw.map(p => p.map(adjustText)); // what the site actually uses
const anomalies = [];
const note = m => { anomalies.push(m); };

let adjustChanged = 0;
raw.forEach((p, pi) => p.forEach((l, li) => { if (l !== text[pi][li]) adjustChanged++; }));

// line classification exactly as the site does it
const LineType = { Content: 0, Sura: 1, Basmala: 2 };
const lineInfo = text.map(p => p.map(line => {
  const m = line.match(regexpr);
  if (m && m.groups.sura) return { type: LineType.Sura, name: m.groups.sura };
  if (m && m.groups.bism) return { type: LineType.Basmala };
  return { type: LineType.Content };
}));

// lines-per-page
const linesHist = {};
const pagesNot15 = [];
text.forEach((p, pi) => {
  linesHist[p.length] = (linesHist[p.length] || 0) + 1;
  if (p.length !== 15) pagesNot15.push({ page: pi + 1, lines: p.length });
});

// walk the text
const suras = [];          // {number, ..., ayahs:[{start:{page,line,word}, end:{...}, rub:bool}]}
const ayahIndex = new Map(); // "s:a" -> ayah record
const rubSigns = [];       // every U+06DE in the text
const sajdaSigns = [];     // every U+06E9 in the text
const basmalaLines = [];
const pages = text.map((_, pi) => ({ page: pi + 1, first_ayah_starting: null, suras_starting: [], ends_with_ayah_end: null, letters: 0 }));
let cur = null;            // current sura
let pendingStart = null;   // start position of the ayah currently being read
let pendingRub = false;
let pendingLetters = 0;
let lastContentTokenIsAyaEnd = false;

text.forEach((page, pi) => {
  page.forEach((line, li) => {
    const info = lineInfo[pi][li];
    if (line !== line.trim() || / {2}/.test(line)) note(`whitespace irregularity at page ${pi + 1} line ${li + 1}`);
    if (info.type === LineType.Sura) {
      if (cur && pendingStart) note(`sura ${cur.number}: text after last ayah marker before next header (page ${pi + 1} line ${li + 1})`);
      const rawLine = raw[pi][li];
      cur = {
        number: suras.length + 1,
        name_ar: rawLine,
        name_site: info.name,
        page: pi + 1,
        line: li + 1,
        basmala: null,
        ayahs: [],
      };
      suras.push(cur);
      pages[pi].suras_starting.push(cur.number);
      pendingStart = null; pendingRub = false; pendingLetters = 0;
      return;
    }
    if (info.type === LineType.Basmala) {
      basmalaLines.push({ page: pi + 1, line: li + 1, sura: cur ? cur.number : null, text: raw[pi][li] });
      if (cur) {
        if (cur.basmala || cur.ayahs.length || pendingStart) note(`unexpected basmala-type line at page ${pi + 1} line ${li + 1} (sura ${cur.number})`);
        else cur.basmala = { page: pi + 1, line: li + 1, text: raw[pi][li] };
      }
      return;
    }
    // content line
    const toks = line.split(' ');
    toks.forEach((tok, ti) => {
      if (tok === '') { note(`empty token at page ${pi + 1} line ${li + 1}`); return; }
      const pos = { page: pi + 1, line: li + 1, word: ti + 1 };
      if (tok[0] === AYA) {
        if (!/^۝[٠-٩]+$/.test(tok)) note(`malformed ayah marker ${JSON.stringify(tok)} at page ${pi + 1} line ${li + 1}`);
        const n = digitsToInt(tok.slice(1));
        if (!cur) { note(`ayah marker before first sura header at page ${pi + 1}`); return; }
        if (n !== cur.ayahs.length + 1) note(`sura ${cur.number}: ayah marker ${n} out of sequence (expected ${cur.ayahs.length + 1}) at page ${pi + 1} line ${li + 1}`);
        if (!pendingStart) note(`sura ${cur.number}: ayah marker ${n} with no preceding text at page ${pi + 1} line ${li + 1}`);
        const rec = { sura: cur.number, ayah: n, start: pendingStart, end: pos, rub: pendingRub, letters: pendingLetters };
        cur.ayahs.push(rec);
        ayahIndex.set(key(cur.number, n), rec);
        if (pendingStart && pages[pendingStart.page - 1].first_ayah_starting === null) {
          pages[pendingStart.page - 1].first_ayah_starting = { sura: cur.number, ayah: n, line: pendingStart.line, word: pendingStart.word };
        }
        pendingStart = null; pendingRub = false; pendingLetters = 0;
        lastContentTokenIsAyaEnd = true;
        return;
      }
      if (tok.includes(AYA)) note(`U+06DD inside a word at page ${pi + 1} line ${li + 1}`);
      lastContentTokenIsAyaEnd = false;
      const nLetters = [...tok].filter(isArabicLetter).length;
      pages[pi].letters += nLetters;
      if (!pendingStart) {
        pendingStart = pos;
        pendingRub = false;
      }
      pendingLetters += nLetters;
      if (tok.includes(RUB)) {
        const atAyahStart = pendingStart === pos && tok[0] === RUB;
        rubSigns.push({ page: pi + 1, line: li + 1, word: ti + 1, sura: cur ? cur.number : null, ayah: cur ? cur.ayahs.length + 1 : null, at_ayah_start: atAyahStart, last_word_of_line: ti === toks.length - 1 });
        if (atAyahStart) pendingRub = true;
        else note(`rub sign U+06DE not at the first word of an ayah: page ${pi + 1} line ${li + 1} word ${ti + 1}`);
      }
      if (tok.includes(SAJDA_SIGN)) {
        sajdaSigns.push({ page: pi + 1, line: li + 1, word: ti + 1, sura: cur ? cur.number : null, ayah: cur ? cur.ayahs.length + 1 : null });
      }
    });
  });
  // does the page end on an ayah end?
  const lastType = lineInfo[pi][page.length - 1].type;
  pages[pi].ends_with_ayah_end = lastType === LineType.Content ? lastContentTokenIsAyaEnd : null; // null = page ends with header/basmala
  pages[pi].last_line_type = ['content', 'sura_header', 'basmala'][lastType];
});
if (pendingStart) note('text after the final ayah marker');

// ---------------------------------------------------------------- suras out
const surasOut = suras.map((s, i) => {
  const first = s.ayahs[0];
  const last = s.ayahs[s.ayahs.length - 1];
  const prefix = suraWord + ' ';
  if (!s.name_ar.startsWith(prefix)) note(`sura ${s.number}: header does not start with the sura word`);
  return {
    number: s.number,
    name_ar: s.name_ar,                                   // exact string in the site text (may contain U+034F)
    name_ar_short: s.name_ar.slice(prefix.length),
    name_ar_plain: plain(s.name_ar),                      // U+034F removed + NFC (for bookmarks / metadata)
    name_ar_short_plain: plain(s.name_ar.slice(prefix.length)),
    name_translit: TRANSLIT[i],
    ayah_count: s.ayahs.length,
    page: s.page,                                         // page of the header line (where the frame is drawn)
    line: s.line,
    basmala: s.basmala ? { page: s.basmala.page, line: s.basmala.line } : null,
    first_ayah_page: first && first.start ? first.start.page : null, // conventional index page ("sura starts on page")
    first_ayah_line: first && first.start ? first.start.line : null,
    last_ayah_page: last ? last.end.page : null,
    header_on_previous_page: !!(first && first.start && first.start.page !== s.page),
  };
});

// ------------------------------------------------------------------- checks
const ayahCountMismatch = [];
suras.forEach((s, i) => { if (s.ayahs.length !== CANON_AYAHS[i]) ayahCountMismatch.push({ sura: s.number, text: s.ayahs.length, canonical: CANON_AYAHS[i] }); });
const totalAyahs = suras.reduce((a, s) => a + s.ayahs.length, 0);
const canonTotal = CANON_AYAHS.reduce((a, b) => a + b, 0);

// juz
function startOf(s, a) {
  const rec = ayahIndex.get(key(s, a));
  return rec && rec.start ? rec : null;
}
const juz = STD_JUZ.map(([s, a], i) => {
  const rec = startOf(s, a);
  if (!rec) { note(`juz ${i + 1}: ayah ${s}:${a} not found`); return { number: i + 1, sura: s, ayah: a, page: null }; }
  const prev = a > 1 ? ayahIndex.get(key(s, a - 1)) : null;
  return {
    number: i + 1, sura: s, ayah: a,
    page: rec.start.page, line: rec.start.line, word: rec.start.word,
    starts_at_top_of_page: rec.start.line === 1 && rec.start.word === 1
      || (a === 1 && rec.start.word === 1 && lineInfo[rec.start.page - 1].slice(0, rec.start.line - 1).every(l => l.type !== LineType.Content)),
    starts_mid_line: rec.start.word !== 1,
    marked_in_text: a === 1 ? 'sura start (no rub sign printed)' : (rec.rub ? 'rub sign U+06DE' : 'NOT MARKED'),
    previous_ayah_end: prev ? { page: prev.end.page, line: prev.end.line } : null,
    sura_header_page: a === 1 ? suras[s - 1].page : undefined,
  };
});
const juzNotMarked = juz.filter(j => j.marked_in_text === 'NOT MARKED').map(j => j.number);

// quarters: text-derived rub signs vs the standard table
const textRubKeys = rubSigns.filter(r => r.at_ayah_start).map(r => key(r.sura, r.ayah));
const stdMid = STD_QUARTERS.filter(([, a]) => a !== 1).map(([s, a]) => key(s, a));
const stdSuraStart = STD_QUARTERS.filter(([, a]) => a === 1).map(([s]) => s);
const missingInText = stdMid.filter(k => !textRubKeys.includes(k));
const extraInText = textRubKeys.filter(k => !stdMid.includes(k));
const rubOrderOk = textRubKeys.join('|') === stdMid.join('|');

// global letter offsets, to test the balance of the quarters (sanity check on the
// sura-start quarter boundaries, which the text itself cannot show)
let acc = 0;
const letterOffset = new Map();
suras.forEach(s => s.ayahs.forEach(a => { letterOffset.set(key(a.sura, a.ayah), acc); acc += a.letters; }));
const totalLetters = acc;
const derivedQuarterStarts = rubSigns.filter(r => r.at_ayah_start).map(r => [r.sura, r.ayah])
  .concat(stdSuraStart.map(sn => [sn, 1]))
  .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
const derivedEqualsStd = derivedQuarterStarts.length === STD_QUARTERS.length
  && derivedQuarterStarts.every(([s, a], i) => STD_QUARTERS[i][0] === s && STD_QUARTERS[i][1] === a);
const quarters = derivedQuarterStarts.map(([s, a], i) => {
  const rec = startOf(s, a);
  const next = derivedQuarterStarts[i + 1];
  const endOff = next ? letterOffset.get(key(next[0], next[1])) : totalLetters;
  return {
    number: i + 1, hizb: Math.floor(i / 4) + 1, quarter_in_hizb: (i % 4) + 1, juz: Math.floor(i / 8) + 1,
    sura: s, ayah: a,
    page: rec ? rec.start.page : null, line: rec ? rec.start.line : null, word: rec ? rec.start.word : null,
    marked_in_text: a === 1 ? 'sura start (no rub sign printed)' : (rec && rec.rub ? 'rub sign U+06DE' : 'NOT MARKED'),
    letters: endOff - letterOffset.get(key(s, a)),
  };
});
const qLetters = quarters.map(q => q.letters);
const qMean = qLetters.reduce((a, b) => a + b, 0) / qLetters.length;
const hizb = [];
for (let h = 0; h < 60; h++) {
  const q = quarters[h * 4];
  const e = { number: h + 1, juz: Math.floor(h / 2) + 1, sura: q.sura, ayah: q.ayah, page: q.page, line: q.line, word: q.word, marked_in_text: q.marked_in_text };
  if (q.ayah === 1) e.sura_header_page = suras[q.sura - 1].page; // may be the previous page (header on line 15)
  hizb.push(e);
}
// juz table must equal every 8th quarter
const juzVsQuarters = quarters.length === 240 && STD_JUZ.every(([s, a], i) => quarters[i * 8].sura === s && quarters[i * 8].ayah === a);

// sajda overlines exactly as computed by the site
const sajdas = [];
text.forEach((page, pageIndex) => page.forEach((line, lineIndex) => {
  const sajdaMatch = line.match(sajdaRegExpr);
  if (!sajdaMatch) return;
  for (let i = 1; i < sajdaMatch.length; i++) {
    if (!sajdaMatch[i]) continue;
    const pos = sajdaMatch.indices[i];
    let startWordIndex = null, endWordIndex = null, currentWordIndex = 0;
    for (let charIndex = 0; charIndex < line.length; charIndex++) {
      const isSpace = line.charAt(charIndex) === ' ';
      if (startWordIndex == null && charIndex >= pos[0]) startWordIndex = currentWordIndex;
      if (charIndex >= pos[1]) { endWordIndex = currentWordIndex; break; }
      if (isSpace) currentWordIndex++;
    }
    // which ayah does the overlined phrase belong to?
    let sura = null, ayah = null;
    for (const s of suras) for (const a of s.ayahs) {
      if (!a.start) continue;
      const afterStart = a.start.page < pageIndex + 1 || (a.start.page === pageIndex + 1 && (a.start.line < lineIndex + 1 || (a.start.line === lineIndex + 1 && a.start.word - 1 <= startWordIndex)));
      const beforeEnd = a.end.page > pageIndex + 1 || (a.end.page === pageIndex + 1 && (a.end.line > lineIndex + 1 || (a.end.line === lineIndex + 1 && a.end.word - 1 > startWordIndex)));
      if (afterStart && beforeEnd) { sura = s.number; ayah = a.ayah; }
    }
    const words = line.split(' ');
    // char index of the first char of the start word (page_view.ts uses wordInfos[startWordIndex].startIndex
    // and tests it for truthiness: an overline whose first word is the first word of the line is NOT drawn)
    let startCharIndex = 0;
    for (let w = 0; w < startWordIndex; w++) startCharIndex += words[w].length + 1;
    sajdas.push({
      page: pageIndex + 1, line: lineIndex + 1,
      sura, ayah,
      start_word: startWordIndex === null ? null : startWordIndex + 1,
      end_word: endWordIndex === null ? null : endWordIndex + 1,
      words_in_line: words.length,
      text: stripCGJ(sajdaMatch[i]),
      regex_group: i,
      start_char_index: startCharIndex,
      static_risk: endWordIndex === null ? 'endWordIndex null (site would throw)' : (startCharIndex === 0 ? 'start index 0 is falsy in page_view.ts: overline not drawn' : null),
    });
  }
}));
// optional: result of browser-check/verify-sajda.cjs (real production build, Playwright) - which of the
// regex matches actually end up as an SVG <line> in the DOM
let sajdaBrowser = null;
const BROWSER_FILE = path.join(__dirname, 'browser-check', 'sajda-browser.json');
if (fs.existsSync(BROWSER_FILE)) {
  sajdaBrowser = JSON.parse(fs.readFileSync(BROWSER_FILE, 'utf8'));
  sajdas.forEach(o => { o.drawn_by_site = sajdaBrowser.overlines_drawn.some(d => d.page === o.page && d.line === o.line); });
}
// where is the sajda sign for each overline, and are all 15 signs covered?
const sajdaSignsOut = sajdaSigns.map(s => {
  const overline = sajdas.find(o => o.sura === s.sura && (o.ayah === s.ayah || o.ayah === s.ayah - 1 || o.ayah === s.ayah - 2));
  return Object.assign({}, s, { overline_page: overline ? overline.page : null, overline_line: overline ? overline.line : null, overline_ayah: overline ? overline.ayah : null });
});

// pages
const pagesOut = pages.map(p => ({
  page: p.page,
  first_ayah_starting: p.first_ayah_starting ? { sura: p.first_ayah_starting.sura, ayah: p.first_ayah_starting.ayah, line: p.first_ayah_starting.line, word: p.first_ayah_starting.word } : null,
  sura_headers: p.suras_starting,
  last_line_type: p.last_line_type,
  ends_with_ayah_end: p.ends_with_ayah_end,
}));
const pagesNotEndingOnAyah = pagesOut.filter(p => p.ends_with_ayah_end === false).map(p => p.page);
const pagesEndingWithHeader = pagesOut.filter(p => p.last_line_type !== 'content').map(p => ({ page: p.page, last_line_type: p.last_line_type }));
// every page should begin (after optional header/basmala) with the first word of an ayah
const pagesNotStartingOnAyah = [];
pagesOut.forEach(p => {
  const firstContentLine = lineInfo[p.page - 1].findIndex(l => l.type === LineType.Content);
  const f = p.first_ayah_starting;
  if (firstContentLine < 0) { pagesNotStartingOnAyah.push({ page: p.page, reason: 'no content line' }); return; }
  if (!f || f.line !== firstContentLine + 1 || f.word !== 1) pagesNotStartingOnAyah.push({ page: p.page, reason: 'first content word is not an ayah start' });
});
// which sura is "current" at the top of each page (for running headers / page labels)
let running = 0;
pagesOut.forEach(p => {
  const f = p.first_ayah_starting;
  p.sura_at_top = f ? f.sura : running; // sura of the first Quran word on the page
  if (f) running = f.sura;
});
// juz / hizb containing each page start
pagesOut.forEach(p => {
  const f = p.first_ayah_starting;
  if (!f) return;
  const off = letterOffset.get(key(f.sura, f.ayah));
  let qi = 0;
  for (let i = 0; i < quarters.length; i++) if (letterOffset.get(key(quarters[i].sura, quarters[i].ayah)) <= off) qi = i;
  p.juz_at_top = Math.floor(qi / 8) + 1;
  p.hizb_at_top = Math.floor(qi / 4) + 1;
});

const out = {
  _about: {
    description: 'Navigation metadata for the digitalkhatt.org "New Madinah" mushaf (default view /digitalmushaf), derived from the site text.',
    source_file: path.relative(path.join(__dirname, '..'), SRC).split(path.sep).join('/'),
    source_sha256: require('crypto').createHash('sha256').update(fs.readFileSync(SRC)).digest('hex'),
    patterns_file: path.relative(path.join(__dirname, '..'), SVC).split(path.sep).join('/'),
    patterns_sha256: require('crypto').createHash('sha256').update(fs.readFileSync(SVC)).digest('hex'),
    generator: path.basename(__filename),
    layout_note: 'Page boundaries are those of this text (the site calls it NewMadinah). When this file was generated for upstream commit f22f364, crosscheck.py found 25 pages (121-123, 145, 532-534, 565, 568, 570, 576, 584, 586, 588-590, 592-600) starting on a different ayah than the classic Madinah index in quran_android MadaniDataSource / fawazahmed0 quran-api, while sura first-ayah pages, juz pages and hizb pages were identical (see crosscheck-report.json).',
    string_warning: 'Arabic strings are byte-exact copies of the source (combining-mark order shadda+vowel, embedded U+034F). Do not retype or normalise name_ar; use name_ar_plain (U+034F removed, NFC) for PDF bookmarks/metadata.',
    conventions: 'page / line / word are all 1-based. "page" of a sura = page of its header line (where the site draws the frame); "first_ayah_page" = page where ayah 1 begins (the conventional index page). Juz/hizb page = page holding the first word of the first ayah.',
    reference_tables_used: 'transliterated names, canonical ayah counts, standard juz starts, standard 240 hizb-quarter starts (only the 41 sura-initial quarters are not verifiable from the text)',
  },
  suras: surasOut,
  juz,
  hizb,
  quarters,
  sajdas: {
    count: sajdas.length,
    count_drawn_by_site: sajdaBrowser ? sajdas.filter(o => o.drawn_by_site).length : null,
    browser_verification: sajdaBrowser ? { source: 'browser-check/sajda-browser.json', mode: sajdaBrowser.mode, pages_checked: sajdaBrowser.pages_checked, overlines_drawn_count: sajdaBrowser.overlines_drawn_count, regex_matches_not_drawn: sajdaBrowser.regex_matches_not_drawn } : 'not run',
    note: 'count = lines where qurantext.service.ts sets lineInfo.sajda (regex match). page_view.ts then draws an SVG <line> (y=1200 font units, stroke black, width 60) over words start_word..end_word, but only if the char index of the first overlined word is non-zero (truthiness test), so a match that starts at the first word of a line gets NO overline on the website; drawn_by_site is the result observed in the real build.',
    overlines: sajdas,
    sajda_signs_in_text: { count: sajdaSignsOut.length, signs: sajdaSignsOut },
  },
  pages: pagesOut,
  integrity: {
    pages: text.length,
    pages_expected: 604,
    lines_per_page_histogram: linesHist,
    pages_without_15_lines: pagesNot15,
    total_lines: text.reduce((a, p) => a + p.length, 0),
    adjustText_changed_lines: adjustChanged,
    sura_headers: suras.length,
    basmala_lines: basmalaLines.length,
    suras_without_basmala_line: suras.filter(s => !s.basmala).map(s => s.number),
    basmala_variants: basmalaLines.reduce((m, b) => { const k = stripCGJ(b.text); m[k] = (m[k] || 0) + 1; return m; }, {}),
    ayah_markers_total: totalAyahs,
    canonical_total: canonTotal,
    ayah_counts_match_canonical: ayahCountMismatch.length === 0 && totalAyahs === canonTotal,
    ayah_count_mismatches: ayahCountMismatch,
    per_sura_ayah_counts: suras.map((s, i) => ({ sura: s.number, text: s.ayahs.length, canonical: CANON_AYAHS[i], ok: s.ayahs.length === CANON_AYAHS[i] })),
    sura_headers_at_bottom_of_previous_page: surasOut.filter(s => s.header_on_previous_page).map(s => ({ sura: s.number, header_page: s.page, header_line: s.line, first_ayah_page: s.first_ayah_page })),
    pages_ending_with_header_or_basmala: pagesEndingWithHeader,
    pages_not_ending_on_ayah_end: pagesNotEndingOnAyah,
    pages_not_starting_on_ayah_start: pagesNotStartingOnAyah,
    rub_signs_in_text: rubSigns.length,
    rub_signs_at_ayah_start: rubSigns.filter(r => r.at_ayah_start).length,
    rub_signs_as_last_word_of_line: rubSigns.filter(r => r.last_word_of_line).map(r => ({ page: r.page, line: r.line, sura: r.sura, ayah: r.ayah })),
    quarters_derived_total: quarters.length,
    quarters_derived_equal_reference_table: derivedEqualsStd,
    std_quarters_total: STD_QUARTERS.length,
    std_quarters_mid_sura: stdMid.length,
    std_quarters_at_sura_start: stdSuraStart,
    rub_signs_equal_std_mid_sura_quarters_in_order: rubOrderOk,
    std_quarters_missing_in_text: missingInText,
    rub_signs_not_in_std_table: extraInText,
    juz_table_equals_every_8th_quarter: juzVsQuarters,
    juz_starts_not_marked_in_text: juzNotMarked,
    quarter_letter_balance: {
      mean_letters: Math.round(qMean),
      min: { letters: Math.min(...qLetters), quarter: quarters[qLetters.indexOf(Math.min(...qLetters))].number },
      max: { letters: Math.max(...qLetters), quarter: quarters[qLetters.indexOf(Math.max(...qLetters))].number },
      note: 'letters of Arabic text per quarter; a wrong/missing sura-initial quarter boundary would show up as a ~2x or ~0.5x outlier',
    },
    sajda_overline_matches: sajdas.length,
    sajda_overlines_drawn_by_site: sajdaBrowser ? sajdas.filter(o => o.drawn_by_site).length : null,
    sajda_matches_not_drawn_by_site: sajdaBrowser ? sajdas.filter(o => !o.drawn_by_site).map(o => ({ page: o.page, line: o.line, sura: o.sura, ayah: o.ayah, reason: o.static_risk })) : null,
    sajda_signs_in_text: sajdaSigns.length,
    anomalies,
  },
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
// compact per-ayah index (used by crosscheck.py; also handy for per-page labels)
const AYAH_OUT = path.join(path.dirname(OUT), 'ayah-index.json');
fs.writeFileSync(AYAH_OUT, JSON.stringify({
  columns: ['sura', 'ayah', 'start_page', 'start_line', 'start_word', 'end_page', 'end_line', 'end_word', 'rub_sign'],
  rows: suras.flatMap(s => s.ayahs.map(a => [a.sura, a.ayah, a.start.page, a.start.line, a.start.word, a.end.page, a.end.line, a.end.word, a.rub ? 1 : 0])),
}) + '\n');
console.log('wrote', AYAH_OUT);
console.log('wrote', OUT);
console.log(JSON.stringify(Object.assign({}, out.integrity, { per_sura_ayah_counts: '(omitted)' }), null, 1));
