$ErrorActionPreference = "SilentlyContinue"
git rev-parse --is-inside-work-tree *>$null
if ($LASTEXITCODE -ne 0) { exit 0 }

git pull --rebase --autostash *>$null

if (Test-Path "STATE.md") {
    $state = Get-Content "STATE.md" -Raw -Encoding UTF8
    $payload = @{
        hookSpecificOutput = @{
            hookEventName = "SessionStart"
            additionalContext = "LATEST BRIDGE STATE (STATE.md):`n$state"
        }
    } | ConvertTo-Json -Depth 5 -Compress
    [Console]::Out.WriteLine($payload)
}
