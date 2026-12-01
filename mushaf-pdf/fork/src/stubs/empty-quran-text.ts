// Build-time stand-in for upstream's './quran_text_old_madinah' and
// './quran_text_indopak_15' (1.5 MB each, not vendored).
//
// qurantext.service.ts imports all three mushaf texts and instantiates a
// QuranTextService for each at module load. Only NewMadinahQuranTextService
// (quran_text_madina.ts, vendored unmodified) is used by the default view;
// with an empty text the other two services are constructed with zero pages
// and never touched.

const quranText: string[][] = [];
export { quranText };
