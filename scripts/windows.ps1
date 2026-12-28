[CmdletBinding()]
param([switch] $SelfTest, [switch] $Fixture)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root 'native\windows'
$build = Join-Path $project 'obj'
$assets = Join-Path $root 'native\web\dist'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_NOLOGO = '1'
$env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = '1'
$null = New-Item -ItemType Directory -Force -Path (Join-Path $build 'offline')
if ($Fixture) {
    # Only test the native bridge. Never publish a fixture as a release.
    $assets = Join-Path $build 'fixture'
    $null = New-Item -ItemType Directory -Force -Path (Join-Path $assets 'icons')
    Set-Content -LiteralPath (Join-Path $assets 'index.html') -Encoding utf8 -Value '<!doctype html><title>AgentRoom</title><main><button>Test</button><textarea></textarea></main>'
    foreach ($file in @('app.js','app.css','font.woff2','font-semibold.woff2','font-bold.woff2')) {
        [IO.File]::WriteAllBytes((Join-Path $assets $file), [byte[]]@())
    }
    foreach ($file in @('brand.svg','192.png','512.png')) {
        Copy-Item -LiteralPath (Join-Path $root "public\icons\$file") -Destination (Join-Path $assets 'icons')
    }
    $SelfTest = $true
}
if (!(Test-Path -LiteralPath (Join-Path $assets 'index.html'))) {
    throw 'Build native/web/dist first.'
}
if (!(Test-Path -LiteralPath (Join-Path $root '.native-deps\webview\runtimes\win-x64\native\WebView2Loader.dll'))) {
    throw 'Unpack the verified Microsoft.Web.WebView2 package in .native-deps/webview first.'
}

# Embed the 192 px PNG as a Windows icon image without re-encoding it.
$png = [IO.File]::ReadAllBytes((Join-Path $root 'public\icons\192.png'))
$writer = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $build 'AgentRoom.ico')))
try {
    $writer.Write([byte[]]@(0,0,1,0,1,0,192,192,0,0,1,0,32,0))
    $writer.Write([int]$png.Length)
    $writer.Write([int]22)
    $writer.Write($png)
} finally { $writer.Dispose() }

$publish = Join-Path $build 'published'
$source = Join-Path $build 'offline'
# No online restore. Resolve only from the installed SDK and reviewed DLLs.
dotnet publish (Join-Path $project 'AgentRoom.csproj') --configuration Release --output $publish --source $source "-p:AssetsDir=$assets"
if ($LASTEXITCODE -ne 0) { throw 'Windows publish failed.' }
$exe = Join-Path $publish 'AgentRoom.Community.exe'
if ($SelfTest) {
    $report = Join-Path $build ("self-test-" + [Guid]::NewGuid().ToString('N') + ".json")
    $process = Start-Process -FilePath $exe -WindowStyle Hidden -ArgumentList @('--self-test', ('"' + $report + '"')) -Wait -PassThru
    if (Test-Path -LiteralPath $report) { Get-Content -LiteralPath $report -Raw -Encoding utf8 }
    if ($process.ExitCode -ne 0 -or !(Test-Path -LiteralPath $report)) { throw 'Windows self-test failed.' }
}
if (!$Fixture) {
    $release = Join-Path $root 'release'
    $null = New-Item -ItemType Directory -Force -Path $release
    Copy-Item -LiteralPath $exe -Destination (Join-Path $release 'AgentRoom-Community-1.7.0.exe') -Force
    Get-Item -LiteralPath (Join-Path $release 'AgentRoom-Community-1.7.0.exe') | Select-Object FullName,Length
}
