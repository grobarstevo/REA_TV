git pull --rebase --autostash 2>$null
if (Test-Path "STATE.md") {
    $state = Get-Content "STATE.md" -Raw
    $payload = @{
        hookSpecificOutput = @{
            additionalContext = "LATEST BRIDGE STATE (STATE.md):`n$state"
        }
    } | ConvertTo-Json -Compress
    Write-Output $payload
}
