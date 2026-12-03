// Settings > Updates: what this PC runs, what's new on GitHub, and a button to update to it (or go
// back one version). After either, the PC restarts Quant Terminal, and this page waits for the new
// version to answer before saying it's done.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const when = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  };
  const say = (text, kind = "wait") => {
    $("msg").className = `msg ${kind}`;
    $("msg").textContent = text;
    $("msg").hidden = !text;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function api(path, method = "GET") {
    const r = await fetch(path, { method, headers: { "x-qt": "1" }, cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.signIn) {
      location.replace("/login.html");
      throw new Error("Sign in first.");
    }
    if (!r.ok) throw Object.assign(new Error(j.error || `The PC said ${r.status}.`), { status: r.status });
    return j;
  }

  function showNow(c) {
    $("now").textContent = c ? `${c.subject || "This version"}` : "Not a git copy";
    $("nowWhen").textContent = c ? `Version ${c.short}${c.date ? ` · ${when(c.date)}` : ""}` : "";
  }

  async function load() {
    say("Asking GitHub what's new…");
    for (const b of ["go", "again", "back"]) $(b).hidden = true;
    $("newCard").hidden = true;
    let st;
    try {
      st = await api("/api/update");
    } catch (e) {
      say(e.status === 403 ? "Only the owner can update Quant Terminal." : navigator.onLine ? e.message || "The PC isn't answering. Check that it's on." : "This phone is offline.", "bad");
      $("again").hidden = false;
      return;
    }
    showNow(st.current);
    $("nowWhen").textContent += st.lastNote ? ` · Last restart ${when(st.lastNote.at)}: ${st.lastNote.text}` : "";
    $("back").hidden = !st.previous;
    $("again").hidden = false;
    if (!st.ok) return say(st.reason, "bad");
    if (st.behind) {
      $("newCard").hidden = false;
      $("newLabel").textContent = `New on GitHub · ${st.behind} change${st.behind === 1 ? "" : "s"}${st.latest?.date ? ` · ${when(st.latest.date)}` : ""}`;
      $("list").innerHTML = st.commits.map((c) => `<li>${esc(c)}</li>`).join("") + (st.behind > st.commits.length ? `<li class="muted">and ${st.behind - st.commits.length} more</li>` : "");
    }
    if (st.reason) return say(st.reason, "bad");
    if (!st.behind) return say("You're up to date.", "good");
    say("");
    $("go").hidden = false;
  }

  // After a restart: wait until the PC answers as a new start, and say which version it's on.
  async function restarted(before) {
    const until = Date.now() + 90000;
    await sleep(1500);
    while (Date.now() < until) {
      try {
        const h = await api("/api/health");
        if (h.started && h.started !== before) return h;
      } catch {
        /* restarting */
      }
      await sleep(1500);
    }
    return null;
  }

  async function run(path, busyText, doneText) {
    for (const b of ["go", "again", "back"]) $(b).disabled = true;
    say(busyText);
    let result = null;
    try {
      const before = (await api("/api/health").catch(() => ({}))).started;
      const r = await api(path, "POST");
      say("Restarting Quant Terminal on the PC…");
      const h = await restarted(before);
      await load().catch(() => {});
      if (!h) result = ["The PC hasn't come back yet. If the new version won't start, the PC goes back to the one before by itself. Try Check again in a minute.", "bad"];
      else if (h.commit && r.sha.startsWith(h.commit)) result = [doneText(r), "good"];
      else result = [`The new version (${r.to}) didn't start on the PC, so it went back to ${h.commit || "the one before"} and that's running. Nothing was lost.`, "bad"];
    } catch (e) {
      result = [e.message || "Something went wrong.", "bad"];
    }
    say(...result);
    for (const b of ["go", "again", "back"]) $(b).disabled = false;
  }

  $("go").onclick = () => run("/api/update", "Getting the new version and checking it starts… (about half a minute)", (r) => `Updated to ${r.to}. Reload the charts (pull down, or Ctrl+F5) to see what's new.`);
  $("back").onclick = () => {
    if (!confirm("Go back to the version before the last update? Quant Terminal restarts on the PC.")) return;
    run("/api/update/undo", "Going back…", (r) => `Back on ${r.to}. Reload the charts to see it.`);
  };
  $("again").onclick = load;
  load();
})();
