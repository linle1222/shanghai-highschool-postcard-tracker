$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$pointer = Join-Path $project '.b3-demo.json'
if (Test-Path -LiteralPath $pointer) { throw 'Demo manifest already exists. Run stop-demo-b3.ps1 first.' }
if (-not (Test-Path -LiteralPath (Join-Path $project 'dist/index.html'))) { throw 'Run pnpm build first.' }
$nonce = [guid]::NewGuid().ToString()
$demoDir = Join-Path ([IO.Path]::GetTempPath()) ('shhs-b3-demo-' + $nonce)
New-Item -ItemType Directory -Path $demoDir | Out-Null
$node = (Get-Command node -ErrorAction Stop).Source
$worker = Join-Path $PSScriptRoot 'demo-b3.mjs'
$process = Start-Process -FilePath $node -ArgumentList @('"' + $worker + '"', '"' + $demoDir + '"', $nonce) -WorkingDirectory $project -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $demoDir 'stdout.log') -RedirectStandardError (Join-Path $demoDir 'stderr.log')
@{ directory=$demoDir; nonce=$nonce; pid=$process.Id; worker=$worker } | ConvertTo-Json | Set-Content -LiteralPath $pointer -Encoding UTF8
for ($attempt=0; $attempt -lt 30; $attempt++) {
  Start-Sleep -Milliseconds 500
  $process.Refresh()
  if ($process.HasExited) { throw ('Demo failed. Inspect ' + (Join-Path $demoDir 'stderr.log')) }
  if ((Get-Content -LiteralPath (Join-Path $demoDir 'stdout.log') -Raw) -match 'SHHS Post B2:') { Write-Host 'Demo ready: http://127.0.0.1:5187/'; exit 0 }
}
throw 'Demo startup timed out; run stop-demo-b3.ps1 and inspect its retained logs.'
