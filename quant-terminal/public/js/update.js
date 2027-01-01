// Settings > Updates, the same on every device and link: what's running, what's new on GitHub, and
// a button to update to it (or go back one version). Your PC does it (it has the git copy), then
// brings the machines you ticked to the same version: the laptop and the cloud copy (the public
// link). Opened on the laptop or the cloud copy, the page's requests go to the PC. After either, this
// page waits for the new version to answer here, and for each machine, before saying it's done. With
// the PC off, the laptop's page does it on the laptop, which passes it to the PC when that's back.
//
// On your private links there's more: an update from a file instead of GitHub, the ticks, and
// Reconnect for when Tailscale is off on the PC (then nothing else can be reached). Also the switch
// for updates by themselves (lib/autoupdate.js), with when the next one can install.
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
  const BUTTONS = ["go", "anyway", "again", "back", "drop", "reconnect"];
  const busy = (on) => {
    for (const b of BUTTONS) $(b).disabled = on;
    $("file").disabled = on;
    $("fileBtn").classList.toggle("busy", on);
  };

  async function api(path, method = "GET", body) {
    const r = await fetch(path, { method, headers: { "x-qt": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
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
  }
  // NinjaTrader's add-on follows updates by itself (lib/ntaddon.js). With more than one computer, each
  // one's is in the list of machines; on a computer by itself it's here, with what it did last.
  function showAddon(nt) {
    const said = nt?.last ? `${nt.last.text} (${when(nt.last.at)})` : "";
    $("autoAddon").textContent = machines.length > 1 ? "" : nt?.state ? [nt.text, said && nt.state === "same" ? `Last: ${said}` : ""].filter(Boolean).join(" ") : said && `NinjaTrader add-on: ${said}`;
    $("addonAgain").hidden = machines.length > 1 || !nt?.button;
    $("addonAgain").textContent = nt?.button || "";
  }
  // Its button: put in now, then followed until NinjaTrader runs it, or the one before goes on.
  $("addonAgain").onclick = async () => {
    $("addonAgain").disabled = true;
    try {
      let nt = (await api("/api/update/addon", "POST", {})).addon;
      for (const until = Date.now() + 9 * 60000; ; ) {
        showAddon(nt);
        if (nt?.state !== "working" || Date.now() > until) break;
        await sleep(4000);
        nt = (await api("/api/update?startup=1").catch(() => null))?.addon || nt;
      }
    } catch (e) {
      $("autoAddon").textContent = e.message;
    }
    $("addonAgain").disabled = false;
  };
  // ...and the same in the list, for the PC or the laptop: the list itself follows how it goes.
  $("machines").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-addon]");
    if (!b) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await api("/api/update/addon", "POST", { machine: b.dataset.addon });
      showMachines((await api("/api/machines")).list, { still: !last.canFile });
    } catch (err) {
      b.previousElementSibling.textContent = err.message;
      b.disabled = false;
    }
  });
  $("auto").onchange = async () => {
    $("auto").disabled = true;
    try {
      showAuto(await api("/api/update/auto", "POST", { on: $("auto").checked }));
    } catch (e) {
      $("auto").checked = !$("auto").checked;
      say(e.message, "bad");
    }
    $("auto").disabled = false;
  };

  // A version in words: its number, or its code from before there were numbers (lib/update.js nameOf)
  const verOf = (v, none = "an older version") => (v?.number ? `version ${v.number}` : v?.short || v?.commit || v?.sha ? `version ${v.short || v.commit || v.sha.slice(0, 7)}` : none);
  function showNow(c) {
    $("now").textContent = c ? cap(verOf(c, "this version")) : "Not a git copy";
    $("nowWhat").textContent = c?.subject || "";
    $("nowWhen").textContent = c ? `${c.date ? `${when(c.date)} · ` : ""}code ${c.short}` : "";
  }

  // ---------- Tailscale's connection ----------
  let hasOthers = false; // your PC, which has other machines to bring along
  // The list follows by itself: every 4 seconds while a machine is being brought along, else every 20.
  // (Not while this page does the following itself, nor while a tick is on its way.)
  let looked = Date.now();
  setInterval(async () => {
    if (!last?.machines || last.via === "cloud" || working || document.hidden || $("fileBtn").classList.contains("busy")) return;
    if (Date.now() - looked < (machines.some((m) => m.state === "working" || m.addon?.state === "working") ? 3500 : 19500)) return;
    looked = Date.now();
    const r = await api("/api/machines").catch(() => null);
    if (!r?.list?.length || working || $("machines").querySelector("input:disabled:not([data-id=pc])")) return;
    if (JSON.stringify(r.list) === JSON.stringify(machines)) return;
    const moved = r.list.some((m) => machines.find((x) => x.id === m.id)?.state !== m.state);
    showMachines(r.list, { still: !last.canFile });
    if (moved) decide();
  }, 1000);
  // While the page says it isn't connected, it looks again: the card goes once it is.
  setInterval(async () => {
    if ($("cutCard").hidden || working || document.hidden) return;
    const ts = await api("/api/tailscale").catch(() => null);
    if (ts?.state === "connected" && !$("cutCard").hidden && !working) load();
  }, 10000);
  function showCut(ts) {
    const cut = !!ts && ts.state !== "connected" && via() !== "cloud";
    $("cutCard").hidden = !cut;
    if (!cut) return;
    $("cutWhy").textContent = `${ts.text} Until it's connected, your phone can't open this computer's private link (PRI), and ${hasOthers ? "updates can't reach your other machines" : "your PC can't bring it updates"}.`;
    $("reconnect").hidden = !["off", "starting", "unknown"].includes(ts.state);
  }
  $("reconnect").onclick = async () => {
    busy(true);
    say("Connecting Tailscale… (up to half a minute)");
    try {
      const ts = await api("/api/tailscale", "POST", {});
      await load();
      if (ts.state === "connected") say("Tailscale is connected again. Machines that were waiting get this version within a few minutes, or press Update now.", "good");
      else say(ts.text, "bad");
    } catch (e) {
      say(e.message, "bad");
    }
    busy(false);
  };

  // ---------- your machines ----------
  const via = () => last?.via; // "cloud", "laptop", or nothing on the PC (or a computer of its own)
  const LABEL = { same: ["Up to date", "good"], behind: ["Older version", "wait"], working: ["Updating…", "wait"], waiting: ["Waiting", "wait"], failed: ["Didn't take it", "bad"], byhand: ["Once by hand", "wait"], newer: ["Newer version", "wait"], other: ["Another version", "bad"] };
  const nameOf = (m) => (m.id === "laptop" ? "laptop" : m.id === "cloud" ? "cloud copy" : "PC");
  const both = (list) => list.map((m) => `your ${nameOf(m)}`).join(" and ");
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const verb = (list, one, many) => (list.length > 1 ? many : one);
  let machines = [];
  function showMachines(list, { still = false } = {}) {
    machines = list || [];
    $("machinesCard").hidden = machines.length < 2;
    if (machines.length < 2) return;
    $("machines").innerHTML = machines
      .map((m) => {
        const next = working && m.want && m.state === "behind";
        const [text, kind] = next ? ["Next", "wait"] : m.fix ? ["Can't reach it", "bad"] : m.want || m.state === "same" || m.state === "working" ? LABEL[m.state] || ["", "off"] : ["Left as it is", "off"];
        const why = m.id === "pc" ? "Goes first: the others get the version it runs." : `${m.text || ""}${m.state === "waiting" && m.want ? " It gets this version by itself once the PC reaches it." : ""}`.trim();
        return `<label class="machine${still ? " still notick" : m.id === "pc" ? " still" : ""}">
          ${still ? "" : `<input type="checkbox" data-id="${m.id}"${m.want ? " checked" : ""}${m.id === "pc" ? " disabled" : ""}>`}
          <span class="who">${esc(m.name)}<span class="ver">${esc(m.short ? cap(verOf(m)) : "Version not known yet")}</span></span>
          <span class="state ${kind}">${text}</span>
          ${why ? `<span class="why">${esc(why)}</span>` : ""}
          ${m.addon ? `<span class="why addon ${m.addon.state}"><span>${esc(m.addon.text)}</span>${m.addon.button ? `<button type="button" class="quiet" data-addon="${m.id}">${esc(m.addon.button)}</button>` : ""}</span>` : ""}
        </label>`;
      })
      .join("");
  }
  $("machines").onchange = async (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    e.target.disabled = true;
    try {
      const r = await api("/api/machines", "POST", { with: { [id]: e.target.checked } });
      showMachines(r.list);
      if (!working) decide();
    } catch (err) {
      e.target.checked = !e.target.checked;
      e.target.disabled = false;
      say(err.message, "bad");
    }
  };
  const ticked = (...states) => machines.filter((m) => m.id !== "pc" && m.want && states.includes(m.state));

  // Watches the ticked machines until each has this version, or says why not. (A failed line from
  // before a new try stands for a few seconds: it's not counted at first.) Resolves [text, kind].
  // sha: on the laptop's page, the version the PC is restarting on: waits for that first.
  async function settle(done, tail = "", sha = "") {
    const t0 = Date.now();
    const until = t0 + 9 * 60000;
    let ts = null;
    while (Date.now() < until) {
      const r = await api("/api/machines").catch(() => null);
      if (r) {
        showMachines(r.list);
        showCut((ts = r.tailscale));
        if (sha && r.running && r.running !== sha) {
          if (!sha.startsWith(machines[0]?.short || "-")) return [`The new version didn't start on your PC, so it went back to ${verOf(machines[0], "the one before")} and that's running. Nothing was lost.`, "bad"];
          await sleep(2000);
          continue; // not restarted yet
        }
        const open = ticked("behind", "working", ...(Date.now() - t0 < 12000 ? ["failed"] : []));
        if (!open.length) break;
        say(`${done} Now ${both(open)}: the list shows how far…`);
      }
      await sleep(3000);
    }
    const failed = ticked("failed");
    const waiting = ticked("waiting");
    const left = ticked("behind", "working");
    const more = [
      failed.length ? `${cap(both(failed))} didn't take it: the reason is in the list.` : "",
      waiting.length ? `${cap(both(waiting))} ${verb(waiting, "gets", "get")} it once the PC reaches ${verb(waiting, "it", "them")}${ts && ts.state !== "connected" ? " (Tailscale isn't connected here)" : waiting.some((m) => m.fix) ? ": what to do is in the list" : ""}.` : "",
      left.length ? `${cap(both(left))} ${verb(left, "is", "are")} taking longer than usual. It carries on by itself: check again in a few minutes.` : "",
      ticked("byhand").length ? "Your laptop needs it once by hand (see the list)." : "",
    ].filter(Boolean);
    const same = ticked("same");
    return [[done, same.length ? `${cap(both(same))} ${verb(same, "runs", "run")} it too.` : "", ...more, tail].filter(Boolean).join(" "), failed.length || left.length ? "bad" : waiting.length ? "wait" : "good"];
  }

  let last = null; // the last answer, to know which link this is
  let working = false;

  async function load() {
    say("Asking GitHub what's new…");
    for (const b of ["go", "anyway", "again", "back", "drop", "fileBtn"]) $(b).hidden = true;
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
    // what this link runs: on the cloud copy and the laptop, their own version (the PC's is in st.current)
    showNow(st.via ? st.here || st.current : st.current);
    showAuto(st.alone ? null : st.auto); // (that switch is the PC's)
    hasOthers = !!st.machines;
    showCut(st.tailscale);
    showMachines(st.machines, { still: viaCloud || !st.canFile });
    showAddon(st.addon);
    $("nowWhen").textContent += st.lastNote ? ` · Last restart ${when(st.lastNote.at)}: ${st.lastNote.text}` : "";
    $("back").hidden = !st.previous;
    $("again").hidden = false;
    $("fileBtn").hidden = !st.canFile || !st.current;
    decide();
  }

  const newest = (label, commits, n) => {
    $("newCard").hidden = false;
    $("newLabel").textContent = label;
    $("list").innerHTML = commits.map((c) => `<li>${esc(c)}</li>`).join("") + (n > commits.length ? `<li class="muted">and ${n - commits.length} more</li>` : "");
  };
  // Whether a file's version is waiting to go in (it goes before GitHub's: you chose it)
  const fromFile = () => (last?.file?.ok && last.file.canUpdate ? last.file : null);

  // On the laptop's page with the PC off: what that means for an update from here.
  const later = () => (last?.alone ? ` ${last.alone} It gets the update when it's back on, then brings your cloud copy along.` : "");
  const alone = () => (last?.alone ? ` ${last.alone} You can still update from here: it goes on your laptop now, and your PC gets it when it's back on.` : "");

  // What to say, and which buttons to offer, from the last answer and the ticks
  function decide() {
    const st = last;
    const viaCloud = st.via === "cloud";
    $("go").hidden = $("anyway").hidden = $("drop").hidden = $("newCard").hidden = true;
    const f = fromFile();
    if (f) {
      newest(`From your file · ${verOf(f.latest)} · ${f.commits.length} change${f.commits.length === 1 ? "" : "s"}`, f.commits, f.commits.length);
      $("drop").hidden = $("go").hidden = false;
      $("anyway").hidden = !f.testsFailed;
      const others = ticked("same", "behind", "failed", "waiting", "working");
      if (f.testsFailed) return say(`${f.testsFailed} Update now tries again. If you know why, you can install it anyway: it still has to start, or it goes back by itself.`, "bad");
      return say(`Ready to install from your file. Update now puts it on ${st.alone ? "your laptop" : st.machines ? "your PC" : "this computer"}${others.length ? `, then on ${both(others)}` : ""}.${later()}`, "wait");
    }
    // the others first when this one has nothing newer to take
    const go = ticked("behind", "failed");
    const waiting = ticked("waiting");
    if (go.length && !(st.ok && st.canUpdate)) $("go").hidden = false;
    if (!st.ok) return say(`${st.reason || "GitHub couldn't be asked."}${go.length ? ` ${cap(both(go))} can still be brought to your PC's version: press Update now.` : ""}${alone()}`, "bad");
    if (st.behind) newest(`New on GitHub · ${st.latest ? `${verOf(st.latest)} · ` : ""}${st.behind} change${st.behind === 1 ? "" : "s"}${st.latest?.date ? ` · ${when(st.latest.date)}` : ""}`, st.commits, st.behind);
    if (st.reason) return say(st.reason, "bad");
    if (!st.behind && !viaCloud && st.machines) {
      if (go.length) return say(`${cap(both(go))} ${verb(go, "runs", "run")} another version than your PC. Update now brings ${verb(go, "it", "them")} to that one (${verb(go, "it restarts", "they restart")} for a moment).`, "wait");
      if (waiting.length) return say(`Your PC is up to date. ${cap(both(waiting))} ${verb(waiting, "gets", "get")} this version once the PC reaches ${verb(waiting, "it", "them")}${waiting.some((m) => m.fix) ? ": what to do is in the list" : ""}.`, "wait");
      if (ticked("working").length) return say(`Your PC is up to date, and is bringing ${both(ticked("working"))} along.`, "wait");
      if (ticked("newer").length) return say(`${cap(both(ticked("newer")))} runs a newer version than your PC: see the list.`, "wait");
      if (ticked("byhand", "other").length) return say("Your PC is up to date. Your laptop isn't yet: see the list.", "wait");
      return say("You're up to date.", "good");
    }
    // the public link: one version there and on your PC
    const pc = st.current?.sha;
    const other = viaCloud ? st.here?.sha : st.cloud?.on ? st.cloud.sha : pc;
    if (!st.behind && pc && other !== pc) {
      $("go").hidden = false;
      return say(
        viaCloud
          ? `Your PC runs ${verOf(st.current)}, and this link still runs ${verOf(st.here)}. Update now brings this link to the same version (it restarts for a moment).`
          : `Your public link (the cloud copy) still runs ${verOf(st.cloud)}. Update now brings it to this version (it restarts for a moment).`,
        "wait",
      );
    }
    if (!st.behind) return say(st.alone ? `Your laptop is up to date.${alone()}` : "You're up to date.", st.alone ? "wait" : "good");
    $("anyway").hidden = !st.testsFailed;
    $("go").hidden = false;
    if (st.testsFailed) return say(`${st.testsFailed} Update now tries again. If you know why (say, a test that only fails on your PC), you can install it anyway: it still has to start, or it goes back by itself.`, "bad");
    say(st.auto?.on && !st.auto.quietNow && !st.alone ? `A new version is waiting. It installs by itself ${soon(st.auto.next)} (your time), or press Update now.` : `A new version is ready. Press Update now.${later()}`, "wait");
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

  // Updated and running: the other machines are followed, with the page itself loaded anew before.
  const KEEP = "qt-updated";
  function keepFor(how) {
    try {
      sessionStorage.setItem(KEEP, JSON.stringify({ ...how, at: Date.now() }));
      return true;
    } catch {
      return false; // (storage blocked)
    }
  }
  function kept() {
    try {
      const how = JSON.parse(sessionStorage.getItem(KEEP));
      sessionStorage.removeItem(KEEP);
      return how && Date.now() - how.at < 120000 ? how : null;
    } catch {
      return null;
    }
  }
  const followOn = async ({ done, tail, many }) => (many && ticked("behind", "working", "failed", "waiting").length ? settle(done, tail) : [`${done} ${tail}`, "good"]);

  // doneText(r): how it went, tail: what to do then
  async function run(path, busyText, doneText, tail) {
    busy((working = true));
    say(busyText);
    let result = null;
    const viaCloud = last?.via === "cloud";
    const viaLaptop = last?.via === "laptop";
    const many = !!last?.machines;
    const byItself = !!last?.alone; // the PC is off: on this laptop only, for now
    if (byItself) path += `${path.includes("?") ? "&" : "?"}here=1`;
    try {
      const before = (await api("/api/health").catch(() => ({}))).started;
      const r = await api(path, "POST");
      if (r.cloudOnly && !viaCloud) result = await settle(`Your PC runs ${r.to}.`);
      else if (r.cloudOnly) {
        // nothing new on GitHub: this link is brought to the version the PC runs
        const here = !r.bringing || r.bringing.includes("cloud");
        say(here ? "Bringing this link up to date. It restarts for a moment (a minute or two)…" : "Your PC is bringing your laptop along…");
        const ok = !here || (await linkOn(r.sha, 300000));
        await load().catch(() => {});
        result = ok ? [here ? `This link runs ${r.to} now. Reload the charts to see what's new.` : "Your PC brings your laptop along by itself. The list on your PC's own link shows how it's doing.", "good"] : ["It's taking longer than it should. On your PC's own link, the list on this page says why if the cloud copy didn't take it.", "bad"];
      } else if (viaLaptop) {
        // the PC restarts on it, then brings this laptop along (this page waits through both)
        say("Your PC is restarting on it…");
        result = await settle(doneText(r), tail, r.sha);
        const was = machines;
        await load().catch(() => {});
        if (!machines.length) showMachines(was);
      } else if (viaCloud) {
        // the PC restarts on it, then brings this link along
        say("Your PC is restarting on it, then this link follows (a few minutes)…");
        const ok = await linkOn(r.sha, 360000);
        await load().catch(() => {});
        result = ok ? [`${doneText(r)} ${tail}`, "good"] : [`Your PC is on ${r.to}. This link hasn't taken it yet: your PC brings it along once it's back up. Check again in a few minutes.`, "bad"];
      } else {
        say("Restarting Quant Terminal…");
        const h = await restarted(before);
        await load().catch(() => {});
        if (!h) result = ["Quant Terminal hasn't come back yet. If the new version won't start, it goes back to the one before by itself. Try Check again in a minute.", "bad"];
        else if (h.commit && r.sha.startsWith(h.commit)) {
          const how = { done: `${doneText(r)}${byItself && !path.includes("undo") ? " Your PC gets it when it's back on." : ""}`, tail, many };
          if (keepFor(how)) return location.reload(); // from here this page is the new version's too (followOn)
          result = await followOn(how);
        }
        else result = [`The new version (${r.to}) didn't start, so it went back to ${verOf(h, "the one before")} and that's running. Nothing was lost.`, "bad"];
      }
    } catch (e) {
      result = [e.message || "Something went wrong.", "bad"];
      // the reason may come with a button (Install anyway, after a failed test)
      await load().catch(() => {});
    }
    working = false;
    if (result[1] === "good") $("go").hidden = true;
    say(...result);
    busy(false);
  }

  const RELOAD = "Reload the charts (pull down, or Ctrl+F5) to see what's new.";
  const route = () => (fromFile() ? "/api/update/file/install" : "/api/update");
  $("go").onclick = () => run(route(), "Getting the new version and running its tests… (a minute or two)", (r) => `Updated to ${r.to}.`, RELOAD);
  $("anyway").onclick = () => {
    if (!confirm("Install the new version without its tests? It still has to start, or it goes back to this one by itself.")) return;
    run(`${route()}?skipTests=1`, "Getting the new version and checking it starts…", (r) => `Updated to ${r.to} (without its tests).`, RELOAD);
  };
  $("back").onclick = () => {
    if (!confirm(last?.alone ? "Go back to the version before the last update, on your laptop only? Your PC brings it to the PC's version again when it's back on." : "Go back to the version before the last update? Quant Terminal restarts for a moment, on your PC and then on the machines you ticked.")) return;
    run("/api/update/undo", "Going back…", (r) => `Back on ${r.to}.`, "Reload the charts to see it.");
  };
  $("again").onclick = load;
  // Back on this page after a while (a phone keeps it as it was, for days): it looks again, so it
  // never shows a version from before. Not over a file you've just chosen.
  let left = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return void (left = Date.now());
    if (left && Date.now() - left > 30000 && !working && !fromFile() && !$("fileBtn").classList.contains("busy")) load().catch(() => {});
    left = 0;
  });

  // ---------- an update from a file ----------
  const here = () => (last?.alone ? "?here=1" : "");
  $("file").onchange = async () => {
    const f = $("file").files[0];
    $("file").value = ""; // so the same file can be chosen again
    if (!f) return;
    if (f.size > 30e6) return say("That file is too big to be a Quant Terminal update (they're called quant-update-….mjs).", "bad");
    busy(true);
    say("Reading the file…");
    try {
      const r = await api(`/api/update/file${here()}`, "POST", { text: await f.text() });
      last = { ...last, file: r };
      if (r.canUpdate) decide();
      else say(r.reason, /already runs/.test(r.reason) ? "good" : "bad");
    } catch (e) {
      say(e.message, "bad");
    }
    busy(false);
  };
  $("drop").onclick = async () => {
    await api(`/api/update/file${here()}`, "DELETE").catch(() => {});
    last = { ...last, file: null };
    decide();
  };

  load().then(async () => {
    const how = kept();
    if (!how || !last) return;
    busy((working = true));
    // (the version before 120 still said the code: this page knows its number)
    const me = last.current;
    if (me?.number && how.done) how.done = how.done.replace(/^(Updated to|Back on) ([0-9a-f]{7})\b/, (all, did, code) => (code === me.short ? `${did} ${verOf(me)}` : all));
    const result = await followOn(how);
    working = false;
    if (result[1] === "good") $("go").hidden = true;
    say(...result);
    busy(false);
  });
})();
