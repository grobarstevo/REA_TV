// The sign-in page: a name and password, then on to the charts. Already signed in (or nobody needs
// to sign in yet)? Straight to the charts. Also here: choosing your own password after signing in
// with one you were given, setting a new one with your recovery code, and seeing a new recovery
// code once.
(() => {
  const $ = (id) => document.getElementById(id);
  const toApp = () => location.replace("/");
  const views = ["signIn", "choose", "forgot", "code"];
  const show = (id, focus) => {
    for (const v of views) $(v).hidden = v !== id;
    for (const e of document.querySelectorAll(".err")) e.textContent = "";
    if (focus) $(focus).focus();
  };
  let ticket = null;

  fetch("/api/me", { headers: { "x-qt": "1" } })
    .then((r) => (r.ok ? toApp() : location.hash === "#forgot" ? show("forgot", "fName") : $("name").focus()))
    .catch(() => $("name").focus());

  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "x-qt": "1" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "That didn't work. Try again.");
    return j;
  }

  // Run a form's sending: its button waits, and any problem shows under it.
  function onSubmit(form, fn) {
    $(form).addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $(form).querySelector("button[type=submit]");
      const err = $(form).querySelector(".err");
      btn.disabled = true;
      err.textContent = "";
      try {
        await fn(err);
      } catch (x) {
        err.textContent = navigator.onLine === false ? "This device is offline." : x.message === "Failed to fetch" ? "Quant Terminal isn't answering. Check that the PC is on." : x.message;
      }
      btn.disabled = false;
    });
  }

  // Signed in: show a new recovery code first if there is one, else straight to the charts.
  function signedIn(j) {
    if (!j.recoveryCode) return toApp();
    $("codeText").textContent = j.recoveryCode;
    show("code", "codeText");
  }

  const twoMatch = (a, b, err) => {
    if ($(a).value.length < 8) return !(err.textContent = "Use 8 or more characters.");
    if ($(a).value !== $(b).value) return !(err.textContent = "The two passwords don't match.");
    return true;
  };

  onSubmit("signIn", async () => {
    try {
      const j = await post("/api/login", { name: $("name").value.trim(), password: $("password").value });
      if (j.mustChange) {
        ticket = j.ticket;
        $("chooseName").textContent = j.name;
        $("chooseUser").value = j.name;
        return show("choose", "choosePw");
      }
      signedIn(j);
    } catch (x) {
      $("password").select();
      throw x;
    }
  });

  onSubmit("choose", async (err) => {
    if (!twoMatch("choosePw", "chooseAgain", err)) return;
    try {
      signedIn(await post("/api/login/new-password", { ticket, password: $("choosePw").value }));
    } catch (x) {
      if (/took too long/.test(x.message)) {
        show("signIn", "password");
        $("signIn").querySelector(".err").textContent = x.message;
        return;
      }
      throw x;
    }
  });

  onSubmit("forgot", async (err) => {
    if (!twoMatch("fPw", "fAgain", err)) return;
    signedIn(await post("/api/login/recover", { name: $("fName").value.trim(), code: $("fCode").value, password: $("fPw").value }));
  });

  $("toForgot").onclick = (e) => {
    e.preventDefault();
    $("fName").value = $("name").value.trim();
    show("forgot", $("fName").value ? "fCode" : "fName");
  };
  $("backToSignIn").onclick = (e) => {
    e.preventDefault();
    show("signIn", "name");
  };
  $("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("codeText").textContent);
      $("copy").textContent = "Copied";
    } catch {
      getSelection().selectAllChildren($("codeText")); // copy it by hand
      $("copy").textContent = "Selected: copy it with your device's Copy";
    }
  };
  $("saved").onclick = toApp;
})();
