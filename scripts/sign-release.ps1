param(
    [string]$CertificatePath,
    [string]$CertificatePassword,
    [string]$Thumbprint,
    [string]$TimestampServer = "http://timestamp.digicert.com"
)

$releaseDir = Resolve-Path "$PSScriptRoot\..\apps\desktop\release"
$binaries = @(
    "$releaseDir\CodeSync.exe",
    "$releaseDir\CodeSync-Setup.exe"
)

# 1. Certificate Resolution
$cert = $null
if ($CertificatePath) {
    $secPass = $null
    if ($CertificatePassword) {
        $secPass = ConvertTo-SecureString $CertificatePassword -AsPlainText -Force
    }
    $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertificatePath, $secPass)
} elseif ($Thumbprint) {
    $cert = Get-Item "Cert:\CurrentUser\My\$Thumbprint" -ErrorAction SilentlyContinue
    if (-not $cert) {
        $cert = Get-Item "Cert:\LocalMachine\My\$Thumbprint" -ErrorAction SilentlyContinue
    }
} else {
    $devCertName = "CN=CodeSync Development Test Signer"
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $devCertName } | Select-Object -First 1
    if (-not $cert) {
        $cert = New-SelfSignedCertificate -Subject $devCertName -Type CodeSigningCert -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(3)
    }
}

# 2. Signing
foreach ($bin in $binaries) {
    if (Test-Path $bin) {
        $leaf = Split-Path $bin -Leaf
        Write-Host "Signing $leaf with $($cert.Subject)..."
        Set-AuthenticodeSignature -FilePath $bin -Certificate $cert -HashAlgorithm SHA256
    }
}

# 3. Checksums
$checksumFile = "$releaseDir\SHA256SUMS.txt"
$lines = @()
foreach ($bin in $binaries) {
    if (Test-Path $bin) {
        $hash = (Get-FileHash -Path $bin -Algorithm SHA256).Hash.ToLowerInvariant()
        $leaf = Split-Path $bin -Leaf
        $lines += "$hash  $leaf"
    }
}
$lines | Out-File -FilePath $checksumFile -Encoding utf8
Write-Host "Code signing complete. Updated SHA256SUMS.txt"
