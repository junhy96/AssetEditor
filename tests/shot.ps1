# 화면 없는 엣지로 툴 화면을 PNG 로 찍는다 (시험·안내용).
# 사용법: powershell -File tests\shot.ps1 -Url "http://127.0.0.1:8790/?open=..." -Out C:\...\shot.png
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Width = 1600,
  [int]$Height = 950,
  [int]$Budget = 25000
)
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edge)) { $edge = "C:\Program Files\Microsoft\Edge\Application\msedge.exe" }
$prof = Join-Path $env:TEMP "assetsorter-shot-profile"
$args = @("--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--user-data-dir=$prof",
  "--window-size=$Width,$Height", "--virtual-time-budget=$Budget", "--screenshot=$Out", $Url)
$p = Start-Process -FilePath $edge -ArgumentList $args -PassThru -Wait -WindowStyle Hidden
if (Test-Path $Out) { "saved $Out" } else { "failed (exit $($p.ExitCode))" }
