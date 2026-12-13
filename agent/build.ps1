# Builds the VinVerdict agent: agent\bin\vinverdict-agent.exe (a tray program: no console window).
# Needs Go (winget install GoLang.Go). Then, once: agent\bin\vinverdict-agent.exe --install
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
go vet ./...
go test ./...
New-Item -ItemType Directory -Force bin | Out-Null
go build -trimpath -ldflags "-s -w -H windowsgui" -o bin\vinverdict-agent.exe .
Write-Output "Built $PSScriptRoot\bin\vinverdict-agent.exe"
