// The can't-reach page: it opens your other private link by itself when this device can reach it
// (your laptop's while the PC is off, or the PC's while the laptop is), else the always-on cloud copy
// (delayed data); with none set up, it says what to check. (Scripts must be files: the security policy.)
const note = document.getElementById("note");
document.getElementById("retry").onclick = () => location.reload();
const ok = (u) => /^(https:\/\/[a-z0-9.-]+\.ts\.net|http:\/\/127\.0\.0\.1:\d+)$/.test(u || "") && u !== location.origin;
async function answers(u, copy) {
  try {
    const j = await (await fetch(`${u}/api/here`, { cache: "no-store", signal: AbortSignal.timeout(4000) })).json();
    return !!j && j.ok === true && j.app === "quant-terminal" && j.copy === copy;
  } catch {
    return false;
  }
}
function go(url, title, text) {
  document.getElementById("title").textContent = title;
  const s = document.getElementById("switching");
  s.textContent = text;
  s.hidden = false;
  setTimeout(() => location.replace(url), 900);
}
fetch("/api/peer/public")
  .then((r) => r.json())
  .then(async (j) => {
    j = j || {};
    if (ok(j.primary) && (await answers(j.primary, "pc"))) return go(j.primary, "Opening your PC", "Your PC is on: opening its private link.");
    if (ok(j.laptop) && (await answers(j.laptop, "laptop")))
      return go(j.laptop, "Opening your laptop", "Your PC is off and your laptop is on: opening the laptop's private link. It switches back to your PC by itself when it's on again.");
    if (ok(j.standby))
      return go(j.standby, "Your PC is off", "Opening your always-on copy, with futures about 10 minutes delayed. It switches back to your PC by itself when it's on again.");
    note.hidden = false;
  })
  .catch(() => {
    note.hidden = false;
  });
