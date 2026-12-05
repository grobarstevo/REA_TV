if (Test-Path ".\sync-state.ps1") {
    .\sync-state.ps1 *>$null
} else {
    $changes = git status --porcelain
    if ($changes) {
        git add -A
        git commit -m "auto-handoff: $(Get-Date -Format 'yyyy-MM-dd HH:mm')" *>$null
        git push *>$null
    }
}
