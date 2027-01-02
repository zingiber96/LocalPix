# Installs the Microsoft Store package on Windows, uses it, removes it, and
# runs Microsoft's certification kit on it.
#
# Runs in CI (.github/workflows/store-package.yml). Don't run it on your own PC:
# it trusts a throwaway certificate and removes the installed Store copy.
#
#   pwsh scripts/test-store-package.ps1 -Package <file.appx>

param([Parameter(Mandatory)] [string] $Package)
$ErrorActionPreference = 'Stop'
$Package = (Resolve-Path $Package).Path
$appx = (Get-Content package.json -Raw | ConvertFrom-Json).build.appx

$script:failed = 0
function Check([string] $name, [bool] $ok, [string] $detail = '') {
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  Write-Host "$tag  $name$(if ($detail) { " - $detail" })"
  if (-not $ok) { $script:failed++ }
}

# Microsoft signs the package when it is published. To install it before that,
# sign it with a throwaway certificate for the same publisher.
$cert = New-SelfSignedCertificate -Type Custom -Subject $appx.publisher -KeyUsage DigitalSignature `
  -CertStoreLocation Cert:\CurrentUser\My -TextExtension '2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}'
$cer = Join-Path $env:TEMP 'store-test.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
foreach ($store in 'TrustedPeople', 'Root') { Import-Certificate $cer -CertStoreLocation "Cert:\LocalMachine\$store" | Out-Null }
$signtool = (Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' | Select-Object -Last 1).FullName
& $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $Package | Out-Null
Check 'signed for testing' ($LASTEXITCODE -eq 0)

Add-AppxPackage $Package
$installed = Get-AppxPackage $appx.identityName
Check 'installs' ($null -ne $installed) $installed.PackageFullName
Check 'has the family name Partner Center shows' ($installed.PackageFamilyName -eq 'JamesFolsom.LocalPixbyJamesFolsom_dbm41sc7svyd2') $installed.PackageFamilyName
Check 'is in the Start menu' ($null -ne (Get-StartApps | Where-Object Name -eq $appx.displayName))

Start-Process "$($installed.InstallLocation)\app\LocalPix.exe" -ArgumentList '--remote-debugging-port=9333'
$window = node scripts/check-store-window.cjs 9333 | ConvertFrom-Json
Check 'knows it is the Store version' ($window.isStoreApp -eq $true)
Check 'has no update button' ($window.updateButtonShown -eq $false) $window.footer
Check 'has the donate link' ($window.donateLinkShown -eq $true) $window.footer

$ids = (Get-Process LocalPix).Id
$port = (Get-NetTCPConnection -State Listen | Where-Object { $ids -contains $_.OwningProcess -and $_.LocalPort -ne 9333 } | Select-Object -First 1).LocalPort
$output = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'LocalPix'
foreach ($format in 'webp', 'avif', 'jpeg') {
  $r = curl.exe -s -F 'image=@build/icon-256.png' -F "targetFormat=$format" "http://127.0.0.1:$port/api/convert" | ConvertFrom-Json
  Check "converts to $format" ($r.convertedName -and (Test-Path (Join-Path $output $r.convertedName))) "$($r.convertedSize) bytes"
}
Get-Process LocalPix | Stop-Process -Force
Start-Sleep 2

# Start the AI app connection with the settings the app tells people to paste.
$env:LOCALPIX_MCP_SETTINGS = $window.aiSettings
node test/mcp.cjs | Out-Host
Check 'AI apps can use it' ($LASTEXITCODE -eq 0) $window.aiSettings
$env:LOCALPIX_MCP_SETTINGS = $null

Remove-AppxPackage $installed.PackageFullName
Check 'uninstalls' ($null -eq (Get-AppxPackage $appx.identityName))
Check 'keeps converted files' ((Get-ChildItem $output).Count -ge 3)

$kit = 'C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe'
$report = Join-Path $env:TEMP 'certification.xml'
& $kit reset | Out-Null
& $kit test -appxpackagepath $Package -reportoutputpath $report | Out-Null
[xml] $xml = Get-Content $report
foreach ($test in $xml.SelectNodes('//TEST')) {
  if ($test.RESULT.InnerText.Trim() -ne 'PASS') { Write-Host "  certification: $($test.NAME) $($test.RESULT.InnerText.Trim()) (optional: $($test.OPTIONAL))" }
}
Check "passes Microsoft's certification kit" ($xml.REPORT.OVERALL_RESULT -eq 'PASS')

exit $script:failed
