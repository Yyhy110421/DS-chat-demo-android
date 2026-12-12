param(
    [string]$StagingRoot = 'E:\DSH\temp'
)

$ErrorActionPreference = 'Stop'
$toolchain = 'E:\AndroidToolchain'
$jdk = Join-Path $toolchain 'jdk17\jdk-17.0.21.1+2'
$tools = Join-Path $toolchain 'sdk\build-tools\34.0.0'
$androidJar = Join-Path $toolchain 'sdk\platforms\android-34\android.jar'
$aapt2 = Join-Path $tools 'aapt2.exe'
$zipalign = Join-Path $tools 'zipalign.exe'
$apksigner = Join-Path $tools 'apksigner.bat'
$dist = Join-Path $PSScriptRoot 'dist'

if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html') -PathType Leaf)) {
    throw 'Build the web app before packaging the APK.'
}

$stagingParent = (Get-Item -LiteralPath $StagingRoot -ErrorAction Stop).FullName
$stage = Join-Path $stagingParent ('chat-demo-apk-' + [guid]::NewGuid().ToString('N'))
if ($stage -match '[^\x00-\x7F]') {
    throw 'Choose an ASCII staging path with -StagingRoot for aapt2 on Windows.'
}
New-Item -ItemType Directory -Path $stage | Out-Null

$originalJavaHome = $env:JAVA_HOME
$originalTemp = $env:TEMP
$originalTmp = $env:TMP
try {
    $env:JAVA_HOME = $jdk
    $env:TEMP = Join-Path $stage 'tmp'
    $env:TMP = $env:TEMP

    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'android') -Destination $stage -Recurse
    $android = Join-Path $stage 'android'
    $manifestPath = Join-Path $android 'AndroidManifest.xml'
    $sourceResources = Join-Path $android 'res'
    $compiledResources = Join-Path $stage 'compiled'
    $linked = Join-Path $stage 'linked'
    $generatedJava = Join-Path $stage 'generated-java'
    $classes = Join-Path $stage 'classes'
    $dex = Join-Path $stage 'dex'
    New-Item -ItemType Directory -Path $env:TEMP, $compiledResources, $linked, $generatedJava, $classes, $dex | Out-Null

    # The Windows tools crash when writing ZIP archives in this environment.
    # Compile individual files and link directly to a directory.
    foreach ($resource in Get-ChildItem -LiteralPath $sourceResources -Recurse -File) {
        & $aapt2 compile -o $compiledResources $resource.FullName
        if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed for $($resource.Name) ($LASTEXITCODE)" }
    }

    $linkedResources = Join-Path $linked 'res'
    New-Item -ItemType Directory -Path $linkedResources | Out-Null
    foreach ($resourceType in Get-ChildItem -LiteralPath $sourceResources -Directory) {
        New-Item -ItemType Directory -Path (Join-Path $linkedResources $resourceType.Name) | Out-Null
    }
    $flatFiles = @(Get-ChildItem -LiteralPath $compiledResources -Filter '*.flat' -File |
        ForEach-Object { $_.FullName })
    & $aapt2 link --output-to-dir -o $linked -I $androidJar --manifest $manifestPath --java $generatedJava @flatFiles
    if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed ($LASTEXITCODE)" }

    $javaSources = @(Get-ChildItem -LiteralPath (Join-Path $android 'java'), $generatedJava -Recurse -Filter '*.java' -File |
        ForEach-Object { $_.FullName })
    & (Join-Path $jdk 'bin\javac.exe') -nowarn -encoding UTF-8 -source 8 -target 8 -classpath $androidJar -d $classes @javaSources
    if ($LASTEXITCODE -ne 0) { throw "javac failed ($LASTEXITCODE)" }

    # Include the inner classes emitted for the Android WebView callbacks.
    $classFiles = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' -File |
        ForEach-Object { $_.FullName })
    & (Join-Path $tools 'd8.bat') --lib $androidJar --min-api 24 --output $dex @classFiles
    if ($LASTEXITCODE -ne 0) { throw "d8 failed ($LASTEXITCODE)" }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $unsigned = Join-Path $stage 'unsigned.apk'
    $resourcesTable = Join-Path $linked 'resources.arsc'
    $zip = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Create)
    try {
        # A first, stored resources.arsc starts at offset 44 (30-byte header + 14-byte name).
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $zip, $resourcesTable, 'resources.arsc', [IO.Compression.CompressionLevel]::NoCompression
        ) | Out-Null
        foreach ($tree in @($linked, $dex, $dist)) {
            $prefix = if ($tree -eq $dist) { 'assets/www/' } else { '' }
            foreach ($file in Get-ChildItem -LiteralPath $tree -Recurse -File) {
                if ($file.FullName -eq $resourcesTable) { continue }
                $entry = $prefix + $file.FullName.Substring($tree.Length + 1).Replace('\', '/')
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal
                ) | Out-Null
            }
        }
    } finally {
        $zip.Dispose()
    }

    # Reuse the signing key so Android can upgrade existing installations.
    $keystore = Join-Path $toolchain 'debug.keystore'
    if (-not (Test-Path -LiteralPath $keystore -PathType Leaf)) {
        & (Join-Path $jdk 'bin\keytool.exe') -genkeypair -keystore $keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=Android,C=US'
        if ($LASTEXITCODE -ne 0) { throw "keytool failed ($LASTEXITCODE)" }
    }

    $signed = Join-Path $stage 'signed.apk'
    & $apksigner sign --ks $keystore --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out $signed $unsigned
    if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed ($LASTEXITCODE)" }
    & $apksigner verify --print-certs $signed
    if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed ($LASTEXITCODE)" }
    & $zipalign -c 4 $signed
    if ($LASTEXITCODE -ne 0) { throw "APK alignment check failed ($LASTEXITCODE)" }

    [xml]$manifest = Get-Content -Raw -LiteralPath $manifestPath
    $version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
    if (-not $version -or $version.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) {
        throw 'The Android manifest must specify a file-safe versionName.'
    }
    $apk = Join-Path $PSScriptRoot "deepseek-chat-demo-v$version.apk"
    Copy-Item -LiteralPath $signed -Destination $apk -Force
    Get-Item -LiteralPath $apk | Select-Object FullName, Length
} finally {
    $env:JAVA_HOME = $originalJavaHome
    $env:TEMP = $originalTemp
    $env:TMP = $originalTmp
    $stageItem = Get-Item -LiteralPath $stage
    if ($stageItem.FullName -eq $stage -and $stageItem.Parent.FullName -eq $stagingParent -and
        -not ($stageItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
