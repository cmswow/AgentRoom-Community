[CmdletBinding()]
param(
    [string]$Sdk = "$env:LOCALAPPDATA\Android\Sdk",
    [string]$Jbr = "$env:ProgramFiles\Android\Android Studio\jbr",
    [string]$Platform = 'android-36.1',
    [string]$LoopbackTest = ''
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$source = Join-Path $Sdk "sources\$Platform\org\json"
$client = Join-Path $root 'native\android\src\app\agentroom\community\PairClient.java'
$test = Join-Path $root 'tests\android\PairClientProbe.java'
if (!(Test-Path -LiteralPath (Join-Path $source 'JSONObject.java'))) {
    throw "The Android SDK Sources for $Platform are required."
}

# Compile the unmodified phone client against SDK JSON sources and test doubles.
# Remove Android-only annotations from temporary JSON copies, never the SDK.
$dir = [IO.Directory]::CreateTempSubdirectory('agentroom-sync-')
try {
    $files = foreach ($file in Get-ChildItem -LiteralPath $source -Filter '*.java' -File) {
        $copy = Join-Path $dir.FullName $file.Name
        $code = [IO.File]::ReadAllText($file.FullName)
        $code = $code -creplace '(?m)^import (?:static )?(?:android|libcore)\.[^;]+;', ''
        $code = $code -creplace '@(?:UnsupportedAppUsage|Nullable|NonNull)\b|@SystemApi\(client = MODULE_LIBRARIES\)', ''
        [IO.File]::WriteAllText($copy, $code)
        $copy
    }
    & (Join-Path $Jbr 'bin\javac.exe') --release 11 -encoding UTF-8 -d $dir.FullName $files $client $test
    if ($LASTEXITCODE -ne 0) { throw 'Android sync probe compilation failed.' }
    if ($LoopbackTest) {
        $LoopbackTest | & (Join-Path $Jbr 'bin\java.exe') -ea -cp $dir.FullName app.agentroom.community.PairClientProbe --loopback
    } else {
        & (Join-Path $Jbr 'bin\java.exe') -ea -cp $dir.FullName app.agentroom.community.PairClientProbe
    }
    if ($LASTEXITCODE -ne 0) { throw 'Android sync probe failed.' }
} finally {
    $actual = (Resolve-Path -LiteralPath $dir.FullName).Path
    $temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
    if ($actual -eq $dir.FullName -and [IO.Path]::GetDirectoryName($actual) -eq $temp -and
        $dir.Name -match '^agentroom-sync-[a-zA-Z0-9]+$') {
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
