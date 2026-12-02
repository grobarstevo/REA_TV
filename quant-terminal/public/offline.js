// The can't-reach-your-PC page: try again, or open the always-on cloud copy (delayed data) when
// there is one. (Scripts must be files: the app's security policy.)
document.getElementById("retry").onclick = () => location.reload();
fetch("/api/peer/public")
  .then((r) => r.json())
  .then((j) => {
    if (!j || !/^https:\/\/[a-z0-9.-]+\.ts\.net$/.test(j.standby || "")) return;
    const a = document.getElementById("standby");
    a.href = j.standby;
    a.hidden = false;
    document.getElementById("standbyNote").hidden = false;
  })
  .catch(() => {});
