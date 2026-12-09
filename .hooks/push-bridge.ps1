# Session end (Claude Code or Gemini on the PC): saves STATE.md, the handoff note, to GitHub.
# Only that file: this repository is public, so nothing else is swept in by itself (the data
# folder, Pine scripts, half-done work). Code changes are committed on purpose, with a message.
if (Test-Path ".\sync-state.ps1") {
    .\sync-state.ps1 *>$null
} else {
    git rev-parse --is-inside-work-tree *>$null
    if ($LASTEXITCODE -ne 0) { exit 0 }
    $changes = git status --porcelain -- STATE.md
    if ($changes) {
        git add -- STATE.md
        git commit -m "auto-handoff: $(Get-Date -Format 'yyyy-MM-dd HH:mm')" -- STATE.md *>$null
        git push *>$null
    }
}
