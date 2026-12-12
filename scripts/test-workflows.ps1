# Run from the repository root with PowerShell 7. Uses only synthetic data and mocked APIs.
param([string]$Browser = (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'))
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $Browser -PathType Leaf)) { throw 'Set -Browser to a Chromium executable' }
$dirName = 'ds-workflows-' + [guid]::NewGuid().ToString('N')
$temp = [IO.Path]::GetFullPath((Join-Path $PWD 'tmp'))
$folder = (New-Item -ItemType Directory -Path (Join-Path $temp $dirName)).FullName
$profile = Join-Path $folder 'profile'
$testPath = Join-Path $folder 'test.html'
$outPath = Join-Path $folder 'ui.out'
$errPath = Join-Path $folder 'ui.err'
# Keep virtual time from running past IndexedDB callbacks on Windows.
'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="test.css"><div id="root"></div><pre id="result">START</pre><script>window.onerror=function(m){document.querySelector("#result").innerText="ERROR "+m};window.testProfile=true;const ticker=setInterval(()=>{let z=1;for(let i=0;i<600000;i++)z=(z*13+i)%1000000;window.counter=z},25)</script><script src="test.js"></script>' | Set-Content -LiteralPath $testPath -Encoding utf8NoBOM
$script = Join-Path $folder 'test.js'
& .\node_modules\.bin\esbuild.cmd scripts/test-workflows.jsx --bundle --define:__API_ORIGIN__=undefined --format=iife --jsx=automatic "--outfile=$script"
if ($LASTEXITCODE -ne 0) {throw 'fixture build error'}
$uri=[uri]::new($testPath).AbsoluteUri
$proc=Start-Process -FilePath $Browser -WindowStyle Hidden -ArgumentList @('--headless=new','--disable-background-networking','--no-default-browser-check','--no-first-run','--disable-extensions','--disable-gpu','--disable-sync','--disable-features=msEdgeFirstRunExperience','--window-size=390,844','--allow-file-access-from-files','--virtual-time-budget=22000','--dump-dom',('--user-data-dir="' + $profile + '"'),$uri) -PassThru -RedirectStandardOutput $outPath -RedirectStandardError $errPath
if (!$proc.WaitForExit(35000)) {throw 'browser timeout'}
$result=Get-Content -LiteralPath $outPath -Raw -Encoding utf8
$summary=[regex]::Match($result,'(?s)<pre id="result">(.*?)</pre>').Groups[1].Value
Write-Output $summary
if (!$summary.StartsWith('PASS ')) { throw "Workflow test failed. See $outPath" }
# Remove only the new successful test's private directory.
$resolved = (Resolve-Path -LiteralPath $folder).Path
if ($resolved -eq (Join-Path $temp $dirName) -and $dirName -match '^ds-workflows-[0-9a-f]{32}$' -and !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
}
