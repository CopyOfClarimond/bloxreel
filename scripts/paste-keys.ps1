# Fills apps/web/.env.local from your clipboard, one key at a time.
# For each key: click "copy" on the website, come back here, press Enter. Values are never printed.
$envFile = Join-Path $PSScriptRoot "..\apps\web\.env.local"
if (-not (Test-Path $envFile)) { Write-Host "Missing $envFile" -ForegroundColor Red; exit 1 }

$keys = @(
  @{ Name = "NEXT_PUBLIC_SUPABASE_ANON_KEY"; Where = "Supabase > Settings > API Keys > Publishable key (sb_publishable_...)"; Starts = "sb_publishable_" },
  @{ Name = "SUPABASE_SERVICE_ROLE_KEY";     Where = "Supabase > Settings > API Keys > Secret key (click the eye, then copy; sb_secret_...)"; Starts = "sb_secret_" },
  @{ Name = "STORAGE_S3_ENDPOINT";           Where = "Supabase > Storage > Settings > S3 endpoint (https://...)"; Starts = "https://" },
  @{ Name = "STORAGE_S3_REGION";             Where = "Supabase > Storage > Settings > S3 region (e.g. eu-central-1)"; Starts = "" },
  @{ Name = "R2_ACCESS_KEY_ID";              Where = "Supabase S3 access key ID"; Starts = "" },
  @{ Name = "R2_SECRET_ACCESS_KEY";          Where = "Supabase S3 secret access key"; Starts = "" },
  @{ Name = "TRIGGER_SECRET_KEY";            Where = "Trigger.dev > API Keys > secret key (tr_...)"; Starts = "tr_" },
  @{ Name = "ZERNIO_API_KEY";                Where = "Zernio > Settings > API keys (sk_...)  [optional]"; Starts = "sk_" }
)

$lines = Get-Content $envFile
$last = ""
foreach ($k in $keys) {
  Write-Host ""
  Write-Host $k.Name -ForegroundColor Yellow
  Write-Host "  Copy: $($k.Where)"
  while ($true) {
    $in = Read-Host "  Press Enter when copied (or type s to skip)"
    if ($in -eq "s") { Write-Host "  skipped"; break }
    $v = ((Get-Clipboard -Raw) -as [string])
    if ($v) { $v = $v.Trim() }
    if (-not $v) { Write-Host "  Clipboard is empty, copy it again." -ForegroundColor Red; continue }
    if ($v -eq $last) { Write-Host "  That's the same as the last key, copy the new one." -ForegroundColor Red; continue }
    if ($v -match "\s") { Write-Host "  That has spaces in it, so it's not a key. Copy again." -ForegroundColor Red; continue }
    if ($k.Starts -and -not $v.StartsWith($k.Starts)) { Write-Host "  Should start with $($k.Starts). Copy again (or s to skip)." -ForegroundColor Red; continue }
    $found = $false
    $lines = $lines | ForEach-Object {
      if ($_ -match "^$($k.Name)=") { $found = $true; "$($k.Name)=$v" } else { $_ }
    }
    if (-not $found) { $lines += "$($k.Name)=$v" }
    $last = $v
    Write-Host "  saved ($($v.Length) characters)" -ForegroundColor Green
    break
  }
}
Set-Content -Path $envFile -Value $lines -Encoding utf8
Set-Clipboard -Value " "
Write-Host ""
Write-Host "Done. Keys saved to apps/web/.env.local and clipboard cleared. Tell Claude: keys are in." -ForegroundColor Green
