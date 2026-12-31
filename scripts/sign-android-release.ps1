# Signs a verified unsigned GitHub Actions Android artifact locally.
# Does not access the network, change the signing key, or upload to Google Play.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BundleZip,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$ZipSha256,
    [Parameter(Mandatory=$true)][ValidateRange(1,2100000000)][int]$ExpectedVersionCode,
    [string]$Keystore = (Join-Path $env:LOCALAPPDATA 'IncomeOptimizer\Signing\income-upload.p12'),
    [string]$KeyAlias = 'income-upload'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!(Test-Path -LiteralPath $Keystore -PathType Leaf)) { throw 'Upload keystore not found. Restore your existing key; do not create a new key for an update.' }
$zip = (Resolve-Path -LiteralPath $BundleZip).Path
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $ZipSha256) {
    throw 'Artifact checksum does not match the verified GitHub Actions artifact. Do not sign it.'
}
$jdkCandidates = @($env:JAVA_HOME, (Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'))
$jarsignerOnPath = Get-Command jarsigner.exe -ErrorAction SilentlyContinue
if ($jarsignerOnPath) { $jdkCandidates += (Split-Path (Split-Path $jarsignerOnPath.Source)) }
$jdk = $jdkCandidates | Where-Object {
    $_ -and (Test-Path (Join-Path $_ 'bin\jarsigner.exe')) -and (Test-Path (Join-Path $_ 'bin\keytool.exe'))
} | Select-Object -First 1
if (!$jdk) { throw 'JDK not found. Install Android Studio or set JAVA_HOME.' }
$jarsigner = Join-Path $jdk 'bin\jarsigner.exe'
$keytool = Join-Path $jdk 'bin\keytool.exe'
$sdkCandidates = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, (Join-Path $env:LOCALAPPDATA 'Android\Sdk'))
$tools = $sdkCandidates | Where-Object { $_ -and (Test-Path (Join-Path $_ 'build-tools')) } |
    ForEach-Object { Get-ChildItem (Join-Path $_ 'build-tools') -Directory } |
    Where-Object {
        (Test-Path (Join-Path $_.FullName 'apksigner.bat')) -and
        (Test-Path (Join-Path $_.FullName 'zipalign.exe')) -and
        (Test-Path (Join-Path $_.FullName 'aapt.exe'))
    } | Sort-Object { try { [version]$_.Name } catch { [version]'0.0' } } -Descending | Select-Object -First 1
if (!$tools) { throw 'Android SDK Build Tools not found. Install them in Android Studio.' }
$apksigner = Join-Path $tools.FullName 'apksigner.bat'
$zipalign = Join-Path $tools.FullName 'zipalign.exe'
$aapt = Join-Path $tools.FullName 'aapt.exe'
$work = Join-Path $env:TEMP ('income-android-sign-' + [guid]::NewGuid().ToString('N'))
$secretName = 'INCOME_SIGN_' + [guid]::NewGuid().ToString('N')
$oldJavaHome = $env:JAVA_HOME
$env:JAVA_HOME = $jdk
try {
    New-Item -Path $work -ItemType Directory | Out-Null
    Expand-Archive -LiteralPath $zip -DestinationPath $work
    $aabs = @(Get-ChildItem -LiteralPath $work -Recurse -File -Filter 'app-release.aab')
    $apks = @(Get-ChildItem -LiteralPath $work -Recurse -File -Filter '*-unsigned.apk')
    if ($aabs.Count -ne 1 -or $apks.Count -ne 1) { throw 'Expected one unsigned AAB and one unsigned APK in the verified artifact.' }
    $badging = @(& $aapt dump badging $apks[0].FullName)
    if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect APK manifest.' }
    $pkg = [regex]::Match(($badging -join "`n"), "package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'")
    if (!$pkg.Success -or $pkg.Groups[1].Value -ne 'com.incomeoptimizer.app' -or [int]$pkg.Groups[2].Value -ne $ExpectedVersionCode) {
        throw 'Unexpected Android package or version code. Do not sign it.'
    }
    $version = $pkg.Groups[3].Value
    if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Unexpected release version name.' }
    $out = Join-Path (Join-Path $env:USERPROFILE 'Downloads') ('IncomeOptimizer-' + $version)
    $finalAab = Join-Path $out ('IncomeOptimizer-' + $version + '.aab')
    $finalApk = Join-Path $out ('IncomeOptimizer-' + $version + '.apk')
    if ((Test-Path -LiteralPath $finalAab) -or (Test-Path -LiteralPath $finalApk)) {
        throw 'Signed output already exists. Move it aside if you deliberately want to sign this exact artifact again.'
    }
    Write-Host "Verified artifact and com.incomeoptimizer.app version $version ($ExpectedVersionCode)."
    $secure = Read-Host 'Existing upload-keystore password' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        [Environment]::SetEnvironmentVariable($secretName, [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr), 'Process')
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); $secure.Dispose() }
    $publicCert = Join-Path $work 'upload-cert.der'
    & $keytool -exportcert -keystore $Keystore -storetype PKCS12 -storepass:env $secretName -alias $KeyAlias -file $publicCert
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the existing upload certificate.' }
    $fingerprint = (Get-FileHash -LiteralPath $publicCert -Algorithm SHA256).Hash
    $signedAab = Join-Path $work 'signed.aab'
    & $jarsigner -keystore $Keystore -storetype PKCS12 -storepass:env $secretName -keypass:env $secretName -signedjar $signedAab $aabs[0].FullName $KeyAlias
    if ($LASTEXITCODE -ne 0) { throw 'AAB signing failed.' }
    & $jarsigner -verify $signedAab
    if ($LASTEXITCODE -ne 0) { throw 'AAB signature did not verify.' }
    $signedCert = @(& $keytool -printcert -jarfile $signedAab)
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the signed AAB certificate.' }
    $aabFingerprint = [regex]::Match(($signedCert -join "`n"), '(?im)^\s*SHA256:\s*([0-9a-f:]+)')
    if (!$aabFingerprint.Success -or ($aabFingerprint.Groups[1].Value -replace ':','') -ne $fingerprint) {
        throw 'AAB signature certificate does not match the existing upload key.'
    }
    $aligned = Join-Path $work 'aligned.apk'
    & $zipalign -P 16 -f 4 $apks[0].FullName $aligned
    if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed; update Android SDK Build Tools.' }
    $signedApk = Join-Path $work 'signed.apk'
    & $apksigner sign --ks $Keystore --ks-key-alias $KeyAlias --ks-pass "env:$secretName" --key-pass "env:$secretName" --out $signedApk $aligned
    if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }
    $apkCert = @(& $apksigner verify --print-certs $signedApk)
    if ($LASTEXITCODE -ne 0) { throw 'APK signature did not verify.' }
    $apkFingerprint = [regex]::Match(($apkCert -join "`n"), '(?im)^Signer #1 certificate SHA-256 digest:\s*([0-9a-f]+)')
    if (!$apkFingerprint.Success -or $apkFingerprint.Groups[1].Value -ne $fingerprint) {
        throw 'APK signature certificate does not match the existing upload key.'
    }
    New-Item -Path $out -ItemType Directory -Force | Out-Null
    Copy-Item -LiteralPath $signedAab -Destination $finalAab
    Copy-Item -LiteralPath $signedApk -Destination $finalApk
    Write-Host "Verified signed AAB (upload to Play Console): $finalAab"
    Write-Host "Verified signed APK (direct device testing): $finalApk"
    Write-Host 'The upload key and password stay on this PC. No app was submitted or uploaded.'
} finally {
    [Environment]::SetEnvironmentVariable($secretName, $null, 'Process')
    $env:JAVA_HOME = $oldJavaHome
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
