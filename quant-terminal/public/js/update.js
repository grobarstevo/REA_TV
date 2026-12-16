// Settings > Updates, the same on every device and link: what's running, what's new on GitHub, and
// a button to update to it (or go back one version). Your PC does it (it has the git copy) and then
// brings the cloud copy (the public link) to the same version; opened on the cloud copy, the page's
// requests go to the PC. After either, this page waits for the new version to answer here before
// saying it's done. Also the switch for updates by themselves (lib/autoupdate.js), with when the
// next one can install and how the last one went.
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
    if (!r.ok) throw Object.assign(new Error(j.error || `Quant Terminal said ${r.status}.`), { status: r.status });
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
    $("autoCloud").textContent = a.cloud && !a.cloud.ok ? `Cloud copy: didn't take version ${a.cloud.sha.slice(0, 7)} (${when(a.cloud.at)}): ${a.cloud.text} To bring it over now, at the PC run: node scripts/cloud.js deploy` : "";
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

  let last = null; // the last answer, to know which link this is
  const short = (sha) => (sha ? sha.slice(0, 7) : "an older version");

  async function load() {
    say("Asking GitHub what's new…");
    for (const b of ["go", "anyway", "again", "back"]) $(b).hidden = true;
    $("newCard").hidden = true;
    let st;
    try {
      st = await api("/api/update");
    } catch (e) {
      say(e.status === 403 ? "Only the owner can update Quant Terminal." : navigator.onLine ? e.message || "Quant Terminal isn't answering. Check that your PC is on." : "This phone is offline.", "bad");
      $("again").hidden = false;
      return;
    }
    last = st;
    const viaCloud = st.via === "cloud";
    // what this link runs: on the cloud copy, its own version (the PC's is in st.current)
    showNow(viaCloud ? st.here || st.current : st.current);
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
    // one version everywhere: your PC and the cloud copy (the public link)
    const pc = st.current?.sha;
    const other = viaCloud ? st.here?.sha : st.cloud?.on ? st.cloud.sha : pc;
    if (!st.behind && pc && other !== pc) {
      $("go").hidden = false;
      return say(
        viaCloud
          ? `Your PC runs ${short(pc)}, and this link still runs ${short(other)}. Update now brings this link to the same version (it restarts for a moment).`
          : `Your public link (the cloud copy) still runs ${short(other)}. Update now brings it to this version (it restarts for a moment).`,
        "wait",
      );
    }
    if (!st.behind) return say("You're up to date.", "good");
    $("anyway").hidden = !st.testsFailed;
    if (st.testsFailed) {
      $("go").hidden = false;
      return say(`${st.testsFailed} Update now tries again. If you know why (say, a test that only fails on your PC), you can install it anyway: it still has to start, or it goes back by itself.`, "bad");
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

  // Until this link answers on version sha (the cloud copy, brought along by the PC), or ms pass.
  async function linkOn(sha, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      await sleep(3000);
      const h = await api("/api/health").catch(() => null);
      if (h?.commit && sha.startsWith(h.commit)) return true;
    }
    return false;
  }
  // On the PC: until the cloud copy says it runs sha, or ms pass.
  async function cloudOn(sha, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      await sleep(10000);
      const st = await api("/api/update").catch(() => null);
      if (st?.cloud?.sha === sha) return true;
    }
    return false;
  }

  async function run(path, busyText, doneText) {
    for (const b of ["go", "anyway", "again", "back"]) $(b).disabled = true;
    say(busyText);
    let result = null;
    const viaCloud = last?.via === "cloud";
    try {
      const before = (await api("/api/health").catch(() => ({}))).started;
      const r = await api(path, "POST");
      if (r.cloudOnly) {
        // nothing new on GitHub: the cloud copy is brought to the version the PC runs
        say(viaCloud ? "Bringing this link up to date. It restarts for a moment (a minute or two)…" : "Bringing your public link up to date (a minute or two)…");
        const ok = viaCloud ? await linkOn(r.sha, 300000) : await cloudOn(r.sha, 300000);
        await load().catch(() => {});
        result = ok ? [`Everything runs ${r.to} now.${viaCloud ? " Reload the charts to see what's new." : ""}`, "good"] : ["It's taking longer than it should. Check again in a few minutes: the line about the cloud copy above says if it didn't take it.", "bad"];
      } else if (viaCloud) {
        // the PC restarts on it, then brings this link along
        say("Your PC is restarting on it, then this link follows (a few minutes)…");
        const ok = await linkOn(r.sha, 360000);
        await load().catch(() => {});
        result = ok ? [doneText(r), "good"] : [`Your PC is on ${r.to}. This link hasn't taken it yet: your PC brings it along once it's back up. Check again in a few minutes.`, "bad"];
      } else {
        say("Restarting Quant Terminal…");
        const h = await restarted(before);
        await load().catch(() => {});
        if (!h) result = ["Quant Terminal hasn't come back yet. If the new version won't start, it goes back to the one before by itself. Try Check again in a minute.", "bad"];
        else if (h.commit && r.sha.startsWith(h.commit)) result = [`${doneText(r)}${last?.cloud?.on ? " Your public link follows in a minute or two." : ""}`, "good"];
        else result = [`The new version (${r.to}) didn't start, so it went back to ${h.commit || "the one before"} and that's running. Nothing was lost.`, "bad"];
      }
    } catch (e) {
      result = [e.message || "Something went wrong.", "bad"];
    }
    say(...result);
    for (const b of ["go", "anyway", "again", "back"]) $(b).disabled = false;
  }

  $("go").onclick = () => run("/api/update", "Getting the new version and running its tests… (a minute or two)", (r) => `Updated to ${r.to}. Reload the charts (pull down, or Ctrl+F5) to see what's new.`);
  $("anyway").onclick = () => {
    if (!confirm("Install the new version without its tests? It still has to start, or it goes back to this one by itself.")) return;
    run("/api/update?skipTests=1", "Getting the new version and checking it starts…", (r) => `Updated to ${r.to} (without its tests). Reload the charts to see what's new.`);
  };
  $("back").onclick = () => {
    if (!confirm("Go back to the version before the last update? Quant Terminal restarts for a moment, on your PC and then your public link.")) return;
    run("/api/update/undo", "Going back…", (r) => `Back on ${r.to}. Reload the charts to see it.`);
  };
  $("again").onclick = load;
  load();
})();
