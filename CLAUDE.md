
## Dual-Engine Session Handoff Rule
- Before ending any session, switching engines (Claude ↔ Gemini), or when the user says "handoff" / "wrap up", automatically update `STATE.md` with:
  1. **Completed:** Concrete changes made in this session (files edited, commands run).
  2. **Current Status:** Active branch, running services, or pending blockers.
  3. **Next Step:** The exact next action for the incoming engine or device.
- Keep `STATE.md` concise (under 25 lines) so `SessionStart` hooks inject it cleanly without wasting context tokens.