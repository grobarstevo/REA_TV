#!/usr/bin/env node
// A new password, typed here at the PC, for when one is forgotten and there's no recovery code
// (everyone else uses their recovery code on the sign-in page, without you):
//   node scripts/password.js          your own (the owner's)
//   node scripts/password.js Sam      someone you added: for their next sign-in, where they
//                                     choose their own
// You type the new password yourself; it isn't shown as you type, and it's never written anywhere
// but as a scrambled hash. Whoever it's for is signed out everywhere until they use it.
// It only works on this PC: it needs this folder (the data folder and its key), not a sign-in.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localHeaders } from "./local-key.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const who = process.argv.slice(2).join(" ").trim();
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

if (!process.stdin.isTTY) {
  console.log(
    "Run this yourself in a terminal window at the PC, so only you type the new password:\n" +
      "  open a terminal in the quant-terminal folder, then: node scripts/password.js" +
      (who ? ` ${who}` : "") +
      "\n(Claude Code shouldn't run it for you: it would have to see the password.)",
  );
  process.exit(1);
}

// Typed without showing it (a * for each character).
function ask(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let text = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(text);
        }
        if (ch === "\u0003") {
          process.stdout.write("\n");
          process.exit(130); // Ctrl+C
        }
        if (ch === "\u007f" || ch === "\b") {
          if (text) {
            text = text.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          text += ch;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

// The running Quant Terminal from this folder, if it's on.
async function running() {
  const first = Number(process.env.PORT) || 3777;
  for (let p = first; p < first + 21; p++) {
    try {
      const h = await (await fetch(`http://127.0.0.1:${p}/api/health`, { headers: localHeaders(), signal: AbortSignal.timeout(5000) })).json();
      if (h.app === "quant-terminal" && same(h.root, root)) return p;
    } catch {
      /* nothing here */
    }
  }
  return null;
}

const label = who || "you (the owner)";
const pw = await ask(`New password for ${label} (8 or more characters): `);
if (pw.length < 8) {
  console.log("That's shorter than 8 characters. Nothing changed.");
  process.exit(1);
}
if ((await ask("The same again: ")) !== pw) {
  console.log("Those don't match. Nothing changed.");
  process.exit(1);
}

const port = await running();
try {
  let name;
  if (port) {
    // through the app while it runs, so it and this script don't overwrite each other's sign-ins
    const call = async (method, p, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, {
        method,
        headers: { "Content-Type": "application/json", "x-qt": "1", ...localHeaders() },
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Quant Terminal said ${r.status}.`);
      return j;
    };
    const list = await call("GET", "/api/people");
    const lower = who.toLowerCase();
    if (!who || (list.owner && list.owner.name.toLowerCase() === lower)) {
      if (!list.owner) throw new Error("You haven't set a sign-in yet: Settings > People and sign-in.");
      name = (await call("PUT", "/api/people/owner", { name: list.owner.name, password: pw })).name;
    } else {
      const person = list.people.find((x) => x.name.toLowerCase() === lower);
      if (!person) throw new Error(`No one called ${who}. The names are: ${[list.owner?.name, ...list.people.map((x) => x.name)].filter(Boolean).join(", ")}.`);
      name = (await call("PATCH", `/api/people/${encodeURIComponent(person.id)}`, { password: pw })).name;
    }
  } else {
    const people = await import("../lib/people.js");
    name = people.setPasswordAtPC(who, pw).name;
  }
  console.log(
    who
      ? `Done: ${name} is signed out everywhere, signs in with this password once, then chooses their own.`
      : `Done: you sign in with the new password now. Your other devices sign in again with it.`,
  );
} catch (e) {
  console.log(`${e.message} Nothing changed.`);
  process.exit(1);
}
