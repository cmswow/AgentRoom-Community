#Requires -Version 7.2
# Only fetch packages with the pinned digests. The project uses the installed .NET host.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$deps = Join-Path $root '.native-deps'
[void][IO.Directory]::CreateDirectory($deps)

function Get-VerifiedNugetArchive([string]$Package, [string]$Version, [string]$Name, [string]$Digest) {
    $file = Join-Path $deps $Name
    $url = "https://api.nuget.org/v3-flatcontainer/$Package/$Version/$Package.$Version.nupkg"
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
        Invoke-WebRequest -Uri $url -OutFile $file -MaximumRedirection 0 -TimeoutSec 120
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Digest) {
        throw "Unexpected SHA-256 for $Package. Inspect the archive before continuing."
    }
    return $file
}

$web = Get-VerifiedNugetArchive 'microsoft.web.webview2' '1.0.4443.33' 'webview.zip' 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
$runtime = Get-VerifiedNugetArchive 'microsoft.netcore.app.host.win-x64' '10.0.16' 'dotnet-host.zip' 'D62E00BBC67DCF36519F938FC36CDA246DA8DB8C06AC9DF98F31BAC9B3206555'
$webRoot = Join-Path $deps 'webview'
Expand-Archive -LiteralPath $web -DestinationPath $webRoot -Force
$zip = [IO.Compression.ZipFile]::OpenRead($runtime)
try {
    foreach ($entry in @('LICENSE.TXT','THIRD-PARTY-NOTICES.TXT')) {
        $file = Join-Path $deps "dotnet-$entry"
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry), $file, $true)
    }
} finally {
    $zip.Dispose()
}
'Verified WebView2 SDK and .NET apphost license files.'
