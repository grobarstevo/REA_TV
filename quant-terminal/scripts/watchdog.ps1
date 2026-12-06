$portOpen = (Test-NetConnection -ComputerName 127.0.0.1 -Port 3777 -WarningAction SilentlyContinue).TcpTestSucceeded
if (-not $portOpen) {
    Set-Location "C:\Users\kezma\REA_TV\quant-terminal"
    Start-Process -FilePath "node" -ArgumentList "scripts/launch.js" -WindowStyle Hidden
}
