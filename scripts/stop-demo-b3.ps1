$ErrorActionPreference = 'Stop'
$pointer = Join-Path (Split-Path -Parent $PSScriptRoot) '.b3-demo.json'
if (-not (Test-Path -LiteralPath $pointer)) { Write-Host 'No demo manifest.'; exit 0 }
$demo = Get-Content -LiteralPath $pointer -Raw | ConvertFrom-Json
$resolved = [IO.Path]::GetFullPath($demo.directory)
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if ((Split-Path -Parent $resolved).TrimEnd('\') -ne $tempRoot -or (Split-Path -Leaf $resolved) -ne ('shhs-b3-demo-' + $demo.nonce)) { throw 'Unsafe demo target.' }
$process = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$demo.pid)
if ($process) {
  if (-not $process.CommandLine.Contains($demo.worker) -or -not $process.CommandLine.Contains($demo.nonce)) { throw 'Process identity mismatch; no action taken.' }
  Set-Content -LiteralPath (Join-Path $resolved 'stop') -Value $demo.nonce -Encoding ASCII
  for ($attempt=0; $attempt -lt 30; $attempt++) { if (-not (Get-Process -Id $demo.pid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 500 }
  if (Get-Process -Id $demo.pid -ErrorAction SilentlyContinue) { throw 'Demo has not stopped; evidence and manifest retained. No force kill.' }
}
Remove-Item -LiteralPath $pointer
Write-Host ('Demo stopped. Synthetic data and logs retained at: ' + $resolved)
