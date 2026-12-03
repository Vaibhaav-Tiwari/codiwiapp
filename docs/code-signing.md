# CodeSync — Windows Authenticode Code Signing Guide

This document describes how CodeSync binaries (`CodeSync.exe` and `CodeSync-Setup.exe`) are cryptographically signed using Microsoft Windows Authenticode.

---

## 1. Overview

CodeSync binaries are compiled as native 64-bit Windows PE (`x64`) executables targeting the Windows subsystem. To ensure tamper-resistance, eliminate Windows SmartScreen "Unknown Publisher" warnings, and establish organizational trust, release binaries must be signed with an Authenticode certificate.

---

## 2. Requirements for Production

For production distribution, obtain an Extended Validation (EV) or standard Code Signing Certificate from a Microsoft-trusted Certificate Authority (DigiCert, Sectigo, GlobalSign).

- **Format**: Hardware Token (HSM/YubiKey) or Azure Key Vault / Cloud HSM with `AzureSignTool`.
- **Signature Algorithm**: `SHA256`
- **Timestamp Protocol**: RFC 3161 compliant timestamp authority (e.g. `http://timestamp.digicert.com`).

---

## 3. Local Development & Testing

During local development and testing, you can sign binaries with a self-signed development certificate using the automated script:

```powershell
.\scripts\sign-release.ps1
```

If no certificate path or thumbprint is provided, the script automatically creates and registers a local development code-signing certificate (`CN=CodeSync Development Test Signer`) in `Cert:\CurrentUser\My`, signs `CodeSync.exe` and `CodeSync-Setup.exe`, and regenerates `SHA256SUMS.txt`.

---

## 4. Production CI/CD Usage

### Using a PFX file (with Secret Password):
```powershell
.\scripts\sign-release.ps1 -CertificatePath "C:\secrets\codesync-release.pfx" -CertificatePassword "$env:CODESYNC_CERT_PASSWORD"
```

### Using a Machine Store Certificate (Thumbprint):
```powershell
.\scripts\sign-release.ps1 -Thumbprint "A1B2C3D4E5F6..."
```

---

## 5. Verification

You can verify the signature and integrity of any signed executable with PowerShell:

```powershell
Get-AuthenticodeSignature .\apps\desktop\release\CodeSync.exe
Get-AuthenticodeSignature .\apps\desktop\release\CodeSync-Setup.exe
```

Status should report `Valid` or `UnknownPublisher` (for local self-signed certificates until trusted in the Root store).
