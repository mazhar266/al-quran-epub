// Build-time stand-in for upstream's './hbmedina.component' (the Angular
// component the fork replaces). page_view.ts imports exactly one thing from
// it, the PageFormat type; the declaration below is copied from upstream
// ClientApp/src/app/components/hbmedina/hbmedina.component.ts.

export interface PageFormat {
  width: number,
  height: number,
  fontSize: number
}
