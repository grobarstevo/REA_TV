// Full screen: the charts alone, on a computer and on a phone. The rows above and below them and the side
// panel go away, and the browser's own bars too where it lets a page do that (an iPhone's Safari doesn't:
// there it takes the app on the home screen). Shift+F or Escape on a computer, the button on both.
const TIP = "qt-full-tip";

export function initFull(app, doc = document) {
  const root = doc.documentElement;
  const F = { on: false };
  let browser = false; // the browser went full screen with it
  const filled = () => doc.fullscreenElement || doc.webkitFullscreenElement || null;

  const paint = () => {
    doc.body.classList.toggle("full", F.on);
    doc.querySelector("#fullBar").hidden = !F.on;
    doc.querySelector("#fullBtn").setAttribute("aria-pressed", String(F.on));
    app.placePill?.(); // what isn't live says so here too
  };
  F.enter = async () => {
    if (F.on) return;
    F.on = true;
    app.panels?.fold(true);
    paint();
    const ask = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!ask) return tip();
    try {
      await ask.call(root, { navigationUI: "hide" });
      browser = !!filled();
      if (!F.on && browser) (doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc); // left again meanwhile
    } catch {
      /* it won't: the charts still have the whole page */
    }
  };
  F.leave = () => {
    if (!F.on) return;
    F.on = false;
    browser = false;
    app.panels?.fold(false);
    paint();
    if (filled()) Promise.resolve((doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc)).catch(() => {});
  };
  F.toggle = () => (F.on ? F.leave() : F.enter());

  // Escape, a phone's Back or a swipe takes the browser out of it: the rest is back as well
  const changed = () => (filled() ? (browser = F.on) : browser && F.leave());
  doc.addEventListener("fullscreenchange", changed);
  doc.addEventListener("webkitfullscreenchange", changed);

  // said once, on an iPhone in the browser
  function tip() {
    if (!app.phone?.on || globalThis.navigator?.standalone) return;
    try {
      if (localStorage.getItem(TIP)) return;
      localStorage.setItem(TIP, "1");
    } catch {
      return;
    }
    app.toast("Safari keeps its own bars. Without them: Share, Add to Home Screen, and open Quant from there.", "", 9000);
  }

  doc.querySelector("#fullBtn").onclick = F.toggle;
  doc.querySelector("#fullExit").onclick = F.leave;
  return F;
}
