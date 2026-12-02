// The can't-reach-your-PC page: with an always-on cloud copy set up, it opens that by itself
// (delayed data); otherwise it says what to check. (Scripts must be files: the security policy.)
const note = document.getElementById("note");
document.getElementById("retry").onclick = () => location.reload();
fetch("/api/peer/public")
  .then((r) => r.json())
  .then((j) => {
    const url = j && j.standby;
    if (!/^(https:\/\/[a-z0-9.-]+\.ts\.net|http:\/\/127\.0\.0\.1:\d+)$/.test(url || "")) {
      note.hidden = false;
      return;
    }
    document.getElementById("title").textContent = "Your PC is off";
    document.getElementById("switching").hidden = false;
    setTimeout(() => location.replace(url), 900);
  })
  .catch(() => {
    note.hidden = false;
  });
