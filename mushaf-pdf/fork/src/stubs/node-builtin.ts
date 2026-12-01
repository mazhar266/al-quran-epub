// Build-time stand-in for the Node built-ins 'fs' and 'path'. harfbuzzjs/hb.js
// (Emscripten output) requires them only inside its `ENVIRONMENT_IS_NODE`
// branch, which never runs in a browser.
export default {};
