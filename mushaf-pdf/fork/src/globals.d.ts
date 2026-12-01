// The New-Madinah #ayaGlyph excerpt is bundled as a string (esbuild `text` loader).
declare module '*.ng-template.svg' {
  const text: string;
  export default text;
}
