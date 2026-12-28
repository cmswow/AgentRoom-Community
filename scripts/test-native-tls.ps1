# Exercise the actual Windows and Android HTTP clients together. No system trust changes.
#Requires -Version 7.5
using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates
$ErrorActionPreference='Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$libPath = Join-Path $root 'native/windows/bin/Release/net10.0-windows/win-x64/AgentRoom.Community.dll'
$lib = [Reflection.Assembly]::LoadFrom($libPath)
$temp = [IO.Directory]::CreateTempSubdirectory('agentroom-https-')
$owner = [Convert]::ToHexString([RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
$rsa = [RSA]::Create(2048)
$request = [CertificateRequest]::new('CN=localhost',$rsa,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)
$names = [SubjectAlternativeNameBuilder]::new()
$names.AddIpAddress([Net.IPAddress]::Loopback)
$request.CertificateExtensions.Add($names.Build())
$cert = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1),[DateTimeOffset]::UtcNow.AddMinutes(8))
$chain = [X509ChainPolicy]::new()
$chain.TrustMode = [X509ChainTrustMode]::CustomRootTrust
$chain.RevocationMode = [X509RevocationMode]::NoCheck
[void]$chain.CustomTrustStore.Add($cert)
$transport = [Net.Http.SocketsHttpHandler]::new()
$transport.AllowAutoRedirect=$false
$transport.UseProxy=$false
$transport.UseCookies=$false
$transport.SslOptions.CertificateChainPolicy=$chain
$http = [Net.Http.HttpClient]::new($transport)
$info = [Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source)
$info.ArgumentList.Add((Join-Path $PSScriptRoot 'tls-fixture.mjs'))
$info.CreateNoWindow=$true
$info.UseShellExecute=$false
$info.RedirectStandardInput=$true
$info.RedirectStandardOutput=$true
$info.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
$node=[Diagnostics.Process]::Start($info)
try {
    $config=@{owner=$owner;cert=$cert.ExportCertificatePem();key=$rsa.ExportPkcs8PrivateKeyPem()}
    $node.StandardInput.WriteLine(($config|ConvertTo-Json -Compress))
    $node.StandardInput.Flush()
    $port=$node.StandardOutput.ReadLineAsync().WaitAsync([TimeSpan]::FromSeconds(15)).GetAwaiter().GetResult()
    if($port -notmatch '^[0-9]{1,5}$'){throw 'TLS test server did not start'}
    $url='https://127.0.0.1:'+$port
    $newVault=$lib.GetType('AgentRoom.Vault').GetConstructors([Reflection.BindingFlags]'Instance,Public,NonPublic')[0]
    $vault=$newVault.Invoke([object[]]@($temp.FullName))
    $exec=$lib.GetType('AgentRoom.PairClient').GetMethod('Execute',[Reflection.BindingFlags]'Static,NonPublic')
    function Invoke-CommunityTestRequest([hashtable]$fields) {
        $payload=($fields|ConvertTo-Json -Compress)
        $doc=[System.Text.Json.JsonDocument]::Parse($payload,[System.Text.Json.JsonDocumentOptions]::new())
        try { return $exec.Invoke($null,[object[]]@($vault,$doc.RootElement,$http)).GetAwaiter().GetResult() }
        finally { $doc.Dispose() }
    }
    $joined=Invoke-CommunityTestRequest @{action='join';url=$url;code=$owner}
    if(!$joined.online -or $joined.origin -ne $url){throw 'PC sign in failed'}
    $invite=Invoke-CommunityTestRequest @{action='invite';agent='phone'}
    $test=@{url=$url;code=$invite.GetProperty('code').GetString();certificate=[Convert]::ToBase64String($cert.RawData)}
    & (Join-Path $PSScriptRoot 'test-android-sync.ps1') -LoopbackTest ($test | ConvertTo-Json -Compress)
    $vault=$newVault.Invoke([object[]]@($temp.FullName))
    $read=Invoke-CommunityTestRequest @{action='sync';after=0}
    $messages=$read.room.GetProperty('messages')
    if($messages.GetArrayLength() -ne 2 -or $messages[1].GetProperty('text').GetString() -ne 'mobile sync'){throw 'Cross-device sync failed'}
    $cursor=$read.room.GetProperty('cursor').GetInt64()
    $next=Invoke-CommunityTestRequest @{action='sync';after=$cursor}
    if($next.room.GetProperty('messages').GetArrayLength() -ne 0){throw 'Duplicate row'}
    $null=Invoke-CommunityTestRequest @{action='leave'}
    if((Invoke-CommunityTestRequest @{action='status'}).online){throw 'Disconnect failed'}
    'PASS Windows owner, invitation, Android JVM, shared room, DPAPI reload and local disconnect over HTTPS'
} finally {
    $node.StandardInput.Close()
    if(!$node.WaitForExit(5000)){$node.Kill()}
    $node.Dispose()
    $http.Dispose()
    $cert.Dispose()
    $rsa.Dispose()
    $actual=(Resolve-Path -LiteralPath $temp.FullName).Path
    $parent=(Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
    if ($actual -eq $temp.FullName -and [IO.Path]::GetDirectoryName($actual) -eq $parent -and
        $temp.Name -match '^agentroom-https-[a-zA-Z0-9]+$') {
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
