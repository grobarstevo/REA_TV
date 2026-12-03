// The sign-in page: a name and password, then on to the charts. Already signed in (or nobody needs
// to sign in yet)? Straight to the charts.
(() => {
  const $ = (id) => document.getElementById(id);
  const toApp = () => location.replace("/");

  fetch("/api/me", { headers: { "x-qt": "1" } })
    .then((r) => (r.ok ? toApp() : $("name").focus()))
    .catch(() => $("name").focus());

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const go = $("go");
    go.disabled = true;
    $("err").textContent = "";
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-qt": "1" },
        body: JSON.stringify({ name: $("name").value.trim(), password: $("password").value }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return toApp();
      $("err").textContent = j.error || "Couldn't sign in. Try again.";
      $("password").select();
    } catch {
      $("err").textContent = "Quant Terminal isn't answering. Check that the PC is on.";
    }
    go.disabled = false;
  });
})();
