# For disposable Windows test profiles only. Never replace an existing installation.
param(
  [Parameter(Mandatory)][string]$Installer,
  [ValidateSet('10','11','CI')][string]$ExpectedOS = 'CI'
)
$ErrorActionPreference = 'Stop'
$os = Get-CimInstance Win32_OperatingSystem
Write-Host "OS $($os.Caption) build $($os.BuildNumber), product type $($os.ProductType)"
if ($ExpectedOS -eq 'CI' -and $env:GITHUB_ACTIONS -ne 'true') { throw 'Specify -ExpectedOS 10 or 11 on a disposable client VM' }
if ($ExpectedOS -ne 'CI') {
  if ($os.ProductType -ne 1 -or [int]$os.BuildNumber -lt 10240 -or (([int]$os.BuildNumber -ge 22000) -ne ($ExpectedOS -eq '11'))) { throw 'Windows client version mismatch' }
}
$roots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
if ((Get-ItemProperty $roots -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'EvoWork*' }) -or (Get-Process EvoWork -ErrorAction SilentlyContinue)) {
  throw 'EvoWork already installed or running. Use a clean Windows test account.'
}
$Installer = (Resolve-Path -LiteralPath $Installer).Path
Write-Host "Installer SHA256 $((Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash)"
$installDir = Join-Path $env:LOCALAPPDATA ("EvoWork-test-" + [guid]::NewGuid().ToString('N'))
$app = Join-Path $installDir 'EvoWork.exe'
function Invoke-Setup([string]$file, [string[]]$options) {
  $p = Start-Process -FilePath $file -ArgumentList $options -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Setup exit code $($p.ExitCode)" }
}
Invoke-Setup $Installer @('/S', '/currentuser', "/D=$installDir")
if (!(Test-Path -LiteralPath $app)) { throw 'Installer did not use the isolated target path' }
try {
  foreach ($file in 'app.asar','kernel/codex-app-server.exe','gateway/main.js','office/runtime') {
    if (!(Test-Path -LiteralPath (Join-Path $installDir "resources/$file"))) { throw "Missing $file" }
  }
  Write-Host 'NSIS install passed'
  node "$PSScriptRoot/../apps/desktop/test/windows-installed.mjs" "$app"
  if ($LASTEXITCODE -ne 0) { throw 'Installed app regression failed' }
} finally {
  $uninstaller = @(Get-ChildItem -LiteralPath $installDir -Filter 'Uninstall*.exe')
  if ($uninstaller.Count -ne 1) { throw 'Uninstaller missing' }
  Invoke-Setup $uninstaller[0].FullName @('/S','/currentuser')
  if (Test-Path -LiteralPath $app) { throw 'Executable still installed' }
  Write-Host 'NSIS uninstall passed'
}
