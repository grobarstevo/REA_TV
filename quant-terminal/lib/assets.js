// The app's own files at an address that changes with them: /v/<fingerprint>/js/app.js. The browser
// may keep a file from such an address for good without asking, so the phone opens the app from its
// own storage and only asks for the page itself (index.html, checked every time). After an update
// that page names the new fingerprint, and everything loads anew by itself.
//
// The fingerprint covers every file under css, js, lib and vendor. A file is only marked "keep for
// good" when it's exactly the one the fingerprint was made from: a page opened just before an update
// that asks for one after it gets today's file, and doesn't keep it.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIRS = ["css", "js", "lib", "vendor"];
const stamp = (st) => `${st.size}-${st.mtimeMs}`;

function files(root) {
  const out = [];
  const walk = (rel) => {
    for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${d.name}`;
      if (d.isDirectory()) walk(r);
      else if (d.isFile() && /\.(js|css)$/.test(d.name)) out.push(r);
    }
  };
  for (const d of DIRS) if (fs.existsSync(path.join(root, d))) walk(d);
  return out.sort();
}

// Every module the page starts with, so the browser asks for all of them at once instead of finding
// them one after the other. `read(rel)` gives a file's text.
export function modulesOf(start, read) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const m of read(rel).matchAll(/^\s*(?:import|export)\b[^"';]*?["'](\.{1,2}\/[^"']+)["']/gm)) visit(path.posix.join(path.posix.dirname(rel), m[1]));
  };
  visit(start);
  return [...seen];
}

export function assets(root) {
  let now = null; // { sum, version, stamps: Map(rel -> stamp), modules }
  // Looked at whenever the page itself is asked for: only the files' sizes and times, unless one changed.
  function current() {
    const stamps = new Map(files(root).map((r) => [r, stamp(fs.statSync(path.join(root, r)))]));
    const sum = JSON.stringify([...stamps]);
    if (now?.sum === sum) return now;
    const text = new Map();
    const h = crypto.createHash("sha256");
    for (const r of stamps.keys()) {
      const b = fs.readFileSync(path.join(root, r));
      h.update(`${r}\0${b.length}\0`).update(b);
      text.set(r, b);
    }
    // changed while it was being read (an update going on): right again at the next look
    const settled = [...stamps].every(([r, s]) => stamp(fs.statSync(path.join(root, r))) === s);
    const next = { sum: settled ? sum : "", version: h.digest("hex").slice(0, 16), stamps: settled ? stamps : new Map(), modules: modulesOf("js/app.js", (r) => String(text.get(r) || "")) };
    return (now = next);
  }
  return {
    // index.html as it's sent: its files at their versioned addresses
    page(html) {
      const v = current();
      const at = (r) => `/v/${v.version}/${r}`;
      return html
        .replace(/(\s(?:src|href)=")\/?((?:css|js|lib|vendor)\/[^"]+)"/g, (m, a, r) => (v.stamps.has(r) ? `${a}${at(r)}"` : m))
        .replace("</head>", `${v.modules.filter((r) => v.stamps.has(r)).map((r) => `  <link rel="modulepreload" href="${at(r)}" />\n`).join("")}  </head>`);
    },
    // "/v/<fingerprint>/js/app.js" -> { rel, keep }, or null when it isn't one of these
    find(p) {
      const m = /^\/v\/([0-9a-f]{16})\/((?:css|js|lib|vendor)\/[^\\]+)$/.exec(p);
      if (!m || m[2].split("/").includes("..")) return null;
      return { rel: m[2], keep: (st) => !!now && now.version === m[1] && now.stamps.get(m[2]) === stamp(st) };
    },
  };
}
