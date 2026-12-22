param([Parameter(Mandatory)][string]$d)
$ErrorActionPreference = 'Stop'
if((Split-Path -Leaf $d) -notlike 'leshine-dual-test-*'){throw 'Expected isolated test directory'}
[IO.Directory]::CreateDirectory($d) | Out-Null
$key=[Security.Cryptography.RSA]::Create(2048)
$caKey=[Security.Cryptography.RSA]::Create(2048)
$hash=[Security.Cryptography.HashAlgorithmName]::SHA256
$padding=[Security.Cryptography.RSASignaturePadding]::Pkcs1
$now=[DateTimeOffset]::UtcNow
$req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Temporary Local Test',$caKey,$hash,$padding)
$req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$true,0,$true))
$ca=$req.CreateSelfSigned($now.AddMinutes(-10),$now.AddHours(3))
$request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=127.0.0.1',$key,$hash,$padding)
$san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddIpAddress([ipaddress]'127.0.0.1')
$request.CertificateExtensions.Add($san.Build())
$cert=$request.Create($ca,$now.AddMinutes(-2),$now.AddHours(2),[Guid]::NewGuid().ToByteArray())
[IO.File]::WriteAllText("$d\cert.pem",$cert.ExportCertificatePem())
[IO.File]::WriteAllText("$d\key.pem",$key.ExportPkcs8PrivateKeyPem())
[IO.File]::WriteAllText("$d\ca.pem",$ca.ExportCertificatePem())
$key.Dispose()
$caKey.Dispose()
$cert.Dispose()
$ca.Dispose()
