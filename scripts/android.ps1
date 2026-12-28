[CmdletBinding()]
param(
    [string]$Sdk = "$env:LOCALAPPDATA\Android\Sdk",
    [string]$Jbr = "$env:ProgramFiles\Android\Android Studio\jbr",
    [string]$BuildTools = '36.1.0',
    [string]$Platform = 'android-36.1',
    [switch]$CheckOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $root 'native\android'
$bundle = Join-Path $root 'native\web\dist'
$release = Join-Path $root 'release'
$tools = Join-Path $Sdk "build-tools\$BuildTools"
$androidJar = Join-Path $Sdk "platforms\$Platform\android.jar"
$java = Join-Path $Jbr 'bin\java.exe'
$aapt = Join-Path $tools 'aapt2.exe'
$zipalign = Join-Path $tools 'zipalign.exe'
$apksigner = Join-Path $tools 'lib\apksigner.jar'
$d8 = Join-Path $tools 'lib\d8.jar'

function Invoke-AndroidCommand([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Android build command failed: $([IO.Path]::GetFileName($Executable)) ($LASTEXITCODE)"
    }
}

function Protect-AndroidSigningDirectory([string]$Directory) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $Directory
    $acl.SetAccessRuleProtection($true, $false)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.SetAccessRule($rule)
    Set-Acl -LiteralPath $Directory -AclObject $acl
}

function Invoke-AndroidSign([string]$InputPath, [string]$OutputPath) {
    # The PKCS12 store stays outside the repository. DPAPI binds its password
    # to the current Windows user. No secret is placed on a process command line.
    $signDir = Join-Path $env:LOCALAPPDATA 'AgentRoomCommunity\android-signing'
    $store = Join-Path $signDir 'release.p12'
    $passwordFile = Join-Path $signDir 'password.dpapi'
    $existing = Test-Path -LiteralPath $store -PathType Leaf
    if ($existing -ne (Test-Path -LiteralPath $passwordFile -PathType Leaf)) {
        throw 'Incomplete Android signing identity. Restore the original pair before rebuilding.'
    }
    if (!$existing -and (Test-Path -LiteralPath $release -PathType Container) -and
        (Get-ChildItem -LiteralPath $release -File -Filter 'AgentRoom*.apk' | Select-Object -First 1)) {
        throw 'The previous APK exists but its signing identity is missing. Restore it before rebuilding.'
    }
    if (!(Test-Path -LiteralPath $signDir -PathType Container)) {
        [void][IO.Directory]::CreateDirectory($signDir)
        Protect-AndroidSigningDirectory $signDir
    }
    $previous = [Environment]::GetEnvironmentVariable('AGENTROOM_BUILD_PASS', 'Process')
    try {
        if (!$existing) {
            $random = [byte[]]::new(32)
            $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $generator.GetBytes($random) } finally { $generator.Dispose() }
            $env:AGENTROOM_BUILD_PASS = [Convert]::ToBase64String($random)
            [Array]::Clear($random, 0, $random.Length)
            $secret = ConvertTo-SecureString -String $env:AGENTROOM_BUILD_PASS -AsPlainText -Force
            [IO.File]::WriteAllText($passwordFile, (ConvertFrom-SecureString -SecureString $secret))
            Invoke-AndroidCommand (Join-Path $Jbr 'bin\keytool.exe') @(
                '-genkeypair', '-noprompt', '-keystore', $store, '-storetype', 'PKCS12',
                '-alias', 'agentroom', '-dname', 'CN=AgentRoom Community', '-validity', '10950',
                '-keyalg', 'RSA', '-keysize', '3072', '-sigalg', 'SHA256withRSA',
                '-storepass:env', 'AGENTROOM_BUILD_PASS')
        } else {
            $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($passwordFile))
            $env:AGENTROOM_BUILD_PASS = [Net.NetworkCredential]::new('', $secret).Password
        }
        Invoke-AndroidCommand $java @(
            '-jar', $apksigner, 'sign', '--ks', $store, '--ks-key-alias', 'agentroom',
            '--ks-pass', 'env:AGENTROOM_BUILD_PASS', '--key-pass', 'env:AGENTROOM_BUILD_PASS',
            '--v4-signing-enabled', 'false', '--out', $OutputPath, $InputPath)
    } finally {
        [Environment]::SetEnvironmentVariable('AGENTROOM_BUILD_PASS', $previous, 'Process')
    }
}

foreach ($required in @($androidJar, $java, $aapt, $zipalign, $apksigner, $d8)) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing build tool: $required" }
}
$folder = Join-Path $android 'build'
[void][IO.Directory]::CreateDirectory($folder)
$work = Join-Path $folder ([Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($work)
Push-Location -LiteralPath $work
try {
    foreach ($name in @('classes', 'dex', 'assets\icons')) {
        [void][IO.Directory]::CreateDirectory((Join-Path $work $name))
    }
    # Only the explicit web bundle is allowed in the APK.
    $assets = @('index.html','app.js','app.css','font.woff2','font-semibold.woff2','font-bold.woff2','icons/brand.svg','icons/192.png','icons/512.png')
    foreach ($file in $assets) {
        $from = Join-Path $bundle $file
        if (!(Test-Path -LiteralPath $from -PathType Leaf)) {
            if ($CheckOnly) { continue }
            throw "Missing mobile asset: $file. Build the native web bundle first."
        }
        Copy-Item -LiteralPath $from -Destination (Join-Path $work "assets\$file")
    }
    $sources = @(Get-ChildItem -LiteralPath (Join-Path $android 'src') -Filter '*.java' -File -Recurse | ForEach-Object { $_.FullName })
    Invoke-AndroidCommand (Join-Path $Jbr 'bin\javac.exe') (@('--release','11','-g:none','-encoding','UTF-8','-classpath',$androidJar,'-d','classes') + $sources)
    Invoke-AndroidCommand (Join-Path $Jbr 'bin\jar.exe') @('cf','app.jar','-C','classes','.')
    Invoke-AndroidCommand $java @('-cp',$d8,'com.android.tools.r8.D8','--min-api','29','--release','--lib',$androidJar,'--output','dex','app.jar')
    # aapt2 on Windows requires relative resource paths for a Unicode checkout.
    Invoke-AndroidCommand $aapt @('compile','--dir','..\..\res','-o','resources.zip')
    Invoke-AndroidCommand $aapt @('link','-o','unsigned.apk','-I',$androidJar,'--manifest','..\..\AndroidManifest.xml','resources.zip')
    # jar normalizes Windows separators in nested asset entries.
    Invoke-AndroidCommand (Join-Path $Jbr 'bin\jar.exe') @('uf','unsigned.apk','assets','-C','dex','classes.dex')
    Invoke-AndroidCommand $zipalign @('-f','4','unsigned.apk','aligned.apk')
    if (!$CheckOnly) {
        $entries = Invoke-AndroidCommand (Join-Path $Jbr 'bin\jar.exe') @('tf','aligned.apk')
        foreach ($file in $assets) {
            if ($entries -cnotcontains "assets/$file") { throw "Missing APK entry: $file" }
        }
        Invoke-AndroidSign 'aligned.apk' 'signed.apk'
        Invoke-AndroidCommand $java @('-jar',$apksigner,'verify','--verbose','signed.apk')
        Invoke-AndroidCommand $zipalign @('-c','4','signed.apk')
        [void][IO.Directory]::CreateDirectory($release)
        $artifact = Join-Path $release 'AgentRoom-Community-1.7.0.apk'
        Copy-Item -LiteralPath 'signed.apk' -Destination $artifact -Force
        Invoke-AndroidCommand $java @('-jar',$apksigner,'verify',$artifact)
        Write-Output "Verified APK: $artifact"
    } else {
        Write-Output 'Android compile and packaging check passed without signing.'
    }
} finally {
    Pop-Location
    $actual = (Resolve-Path -LiteralPath $work).Path
    $base = (Resolve-Path -LiteralPath $folder).Path
    if ($actual -eq $work -and [IO.Path]::GetDirectoryName($actual) -eq $base -and
        [IO.Path]::GetFileName($actual) -match '^[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
