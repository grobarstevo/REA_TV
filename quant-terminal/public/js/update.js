// Settings > Updates: what this PC runs, what's new on GitHub, and a button to update to it (or go
// back one version). After either, the PC restarts Quant Terminal, and this page waits for the new
// version to answer before saying it's done. Also the switch for updates by themselves
// (lib/autoupdate.js), with when the next one can install and how the last one went.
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

  // "today 5:00 PM", "Friday 5:00 PM", in this device's own time
  const soon = (iso) => {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const day = d.toDateString() === new Date().toDateString() ? "today" : d.toLocaleDateString([], { weekday: "long" });
    return `${day} ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  };
  function showAuto(a) {
    $("autoCard").hidden = !a;
    if (!a) return;
    $("auto").checked = a.on;
    $("autoNext").textContent = !a.on ? "Off: updates install only when you press Update now." : a.quietNow ? "Futures are closed now, so a new version installs within 10 minutes." : `Next chance: ${soon(a.next)} (your time).`;
    $("autoLast").textContent = a.last ? `Last: ${a.last.text} (${when(a.last.at)})` : "";
    $("autoCloud").textContent = a.cloud && !a.cloud.ok ? `Cloud copy: didn't take version ${a.cloud.sha.slice(0, 7)} (${when(a.cloud.at)}): ${a.cloud.text}` : "";
  }
  // NinjaTrader's add-on follows updates by itself (lib/ntaddon.js): what it did last.
  function showAddon(nt) {
    $("autoAddon").textContent = nt?.waiting ? `NinjaTrader add-on: ${nt.waiting} copied in, waiting for NinjaTrader to load it.` : nt?.last ? `NinjaTrader add-on: ${nt.last.text} (${when(nt.last.at)})` : "";
  }
  $("auto").onchange = async () => {
    $("auto").disabled = true;
    try {
      const r = await fetch("/api/update/auto", { method: "POST", headers: { "Content-Type": "application/json", "x-qt": "1" }, body: JSON.stringify({ on: $("auto").checked }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "That didn't save.");
      showAuto(await r.json());
    } catch (e) {
      $("auto").checked = !$("auto").checked;
      say(e.message, "bad");
    }
    $("auto").disabled = false;
  };

  function showNow(c) {
    $("now").textContent = c ? `${c.subject || "This version"}` : "Not a git copy";
    $("nowWhen").textContent = c ? `Version ${c.short}${c.date ? ` · ${when(c.date)}` : ""}` : "";
  }

  async function load() {
    say("Asking GitHub what's new…");
    for (const b of ["go", "anyway", "again", "back"]) $(b).hidden = true;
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
    showAuto(st.auto);
    showAddon(st.addon);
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
    $("anyway").hidden = !st.testsFailed;
    if (st.testsFailed) {
      $("go").hidden = false;
      return say(`${st.testsFailed} Update now tries again. If you know why (say, a test that only fails on this PC), you can install it anyway: it still has to start, or the PC goes back by itself.`, "bad");
    }
    say(st.auto?.on && !st.auto.quietNow ? `A new version is waiting. It installs by itself ${soon(st.auto.next)} (your time), or press Update now.` : "", "wait");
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
    for (const b of ["go", "anyway", "again", "back"]) $(b).disabled = true;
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
    for (const b of ["go", "anyway", "again", "back"]) $(b).disabled = false;
  }

  $("go").onclick = () => run("/api/update", "Getting the new version and running its tests… (a minute or two)", (r) => `Updated to ${r.to}. Reload the charts (pull down, or Ctrl+F5) to see what's new.`);
  $("anyway").onclick = () => {
    if (!confirm("Install the new version without its tests? It still has to start, or the PC goes back to this one by itself.")) return;
    run("/api/update?skipTests=1", "Getting the new version and checking it starts…", (r) => `Updated to ${r.to} (without its tests). Reload the charts to see what's new.`);
  };
  $("back").onclick = () => {
    if (!confirm("Go back to the version before the last update? Quant Terminal restarts on the PC.")) return;
    run("/api/update/undo", "Going back…", (r) => `Back on ${r.to}. Reload the charts to see it.`);
  };
  $("again").onclick = load;
  load();
})();
