$ErrorActionPreference='Stop'
# Build a signed release APK for the DeepSeek chat-demo web build.
# aapt2 cannot open Android res dirs under non-ASCII paths (error: failed to open directory),
# so everything is staged into an ASCII dir first and the APK is copied back here.
$root=$PSScriptRoot
$stage='E:\AndroidToolchain\apkbuild'
$jdk='E:\AndroidToolchain\jdk17\jdk-17.0.21.1+2'
$sdk='E:\AndroidToolchain\sdk'
$bt="$sdk\build-tools\34.0.0"
$aj="$sdk\platforms\android-34\android.jar"
$env:JAVA_HOME=$jdk
$env:PATH="$jdk\bin;$bt;$sdk\platform-tools;"+$env:PATH

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item "$root\dist" "$stage\www" -Recurse -Force
Copy-Item "$root\android" "$stage\android" -Recurse -Force
$out="$stage\out"
New-Item -ItemType Directory -Force -Path "$out\classes","$out\dex","$stage\assets\www" | Out-Null
Copy-Item "$stage\www\*" "$stage\assets\www" -Recurse -Force
Write-Host 'assets ok'

& "$bt\aapt2.exe" compile --dir "$stage\android\res" -o "$out\res.zip"
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }
# -A is intentionally NOT used: on Windows aapt2 writes asset zip entries with
# backslashes, which Android AssetManager cannot resolve (WebView -> ERR_FILE_NOT_FOUND).
& "$bt\aapt2.exe" link -o "$out\unsigned.apk" -I $aj --manifest "$stage\android\AndroidManifest.xml" --min-sdk-version 24 --target-sdk-version 34 "$out\res.zip"
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }
Write-Host 'res linked'

& "$jdk\bin\javac.exe" -nowarn -encoding UTF-8 -source 8 -target 8 -classpath $aj -d "$out\classes" "$stage\android\java\com\deepseek\chatdemo\MainActivity.java"
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
Write-Host 'javac ok'

# pass EVERY compiled .class: javac emits MainActivity$1.class etc. for anonymous inner
# classes, and a dex that only has MainActivity.class dies with NoClassDefFoundError at runtime.
$classFiles = Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& "$bt\d8.bat" --lib $aj --min-api 24 --output "$out\dex" $classFiles
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }
Write-Host 'd8 ok'

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[System.IO.Compression.ZipFile]::Open("$out\unsigned.apk",'Update')
$assetRoot=(Resolve-Path "$stage\assets").Path
Get-ChildItem "$stage\assets" -Recurse -File | ForEach-Object {
  $rel=$_.FullName.Substring($assetRoot.Length+1).Replace('\','/')
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$_.FullName,"assets/$rel",[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
}
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$out\dex\classes.dex",'classes.dex',[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
$zip.Dispose()
Write-Host 'assets + dex injected (forward slashes)'

& "$bt\zipalign.exe" -f 4 "$out\unsigned.apk" "$out\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

# Keystore kept OUTSIDE the wiped stage dir: if it lives in $out it is regenerated on
# every build, the signature changes, and adb install -r fails with
# "signatures do not match newer version" -> you must uninstall -> APIKey + history lost.
$ks='E:\AndroidToolchain\debug.keystore'
if (-not (Test-Path $ks)) {
  $ErrorActionPreference='Continue'
  & "$jdk\bin\keytool.exe" -genkeypair -keystore $ks -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
  $ErrorActionPreference='Stop'
  if (-not (Test-Path $ks)) { throw 'keytool failed' }
  Write-Host 'keystore created'
} else {
  Write-Host 'keystore reused'
}

& "$bt\apksigner.bat" sign --ks $ks --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out "$out\deepseek-chat-demo.apk" "$out\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'apksigner failed' }
& "$bt\apksigner.bat" verify --print-certs "$out\deepseek-chat-demo.apk"

Copy-Item "$out\deepseek-chat-demo.apk" "$root\deepseek-chat-demo-v1.7.apk" -Force
Get-Item "$root\deepseek-chat-demo-v1.7.apk" | Select-Object FullName,Length | Format-List
