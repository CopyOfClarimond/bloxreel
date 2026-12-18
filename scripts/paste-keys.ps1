# Usage: powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1           (prototype keys)
#        powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1 -Launch   (keys bought for launch, see LAUNCH.md)
param([switch]$Launch)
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

if ($Launch) {
  $keys = @(
    @{ Name = "RESEND_API_KEY";                  Where = "Resend > API Keys (re_...)"; Starts = "re_" },
    @{ Name = "PADDLE_API_KEY";                  Where = "Paddle (live) > Developer Tools > Authentication > API key"; Starts = "" },
    @{ Name = "NEXT_PUBLIC_PADDLE_CLIENT_TOKEN"; Where = "Paddle > Developer Tools > Authentication > Client-side token"; Starts = "" },
    @{ Name = "PADDLE_WEBHOOK_SECRET";           Where = "Paddle > Developer Tools > Notifications > your destination > secret"; Starts = "" },
    @{ Name = "PADDLE_PRICE_CHEAP_MONTHLY";      Where = "Paddle > Catalog > Starter monthly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_CHEAP_YEARLY";       Where = "Paddle > Catalog > Starter yearly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_PRO_MONTHLY";        Where = "Paddle > Catalog > Pro monthly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_PRO_YEARLY";         Where = "Paddle > Catalog > Pro yearly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_STUDIO_MONTHLY";     Where = "Paddle > Catalog > Studio monthly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_STUDIO_YEARLY";      Where = "Paddle > Catalog > Studio yearly price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_PACK10";             Where = "Paddle > Catalog > 10-video pack price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_PACK30";             Where = "Paddle > Catalog > 30-video pack price id"; Starts = "pri_" },
    @{ Name = "PADDLE_PRICE_PACK90";             Where = "Paddle > Catalog > 90-video pack price id"; Starts = "pri_" },
    @{ Name = "ANTHROPIC_API_KEY";               Where = "console.anthropic.com > API Keys (sk-ant-...)"; Starts = "sk-ant-" },
    @{ Name = "HIGGSFIELD_KEY";                  Where = "Higgsfield > API > key"; Starts = "" },
    @{ Name = "HIGGSFIELD_SECRET";               Where = "Higgsfield > API > secret"; Starts = "" },
    @{ Name = "SENTRY_DSN";                      Where = "Sentry > Project > Client Keys (DSN)"; Starts = "https://" },
    @{ Name = "NEXT_PUBLIC_SENTRY_DSN";          Where = "Same Sentry DSN again"; Starts = "https://" },
    @{ Name = "UPSTASH_REDIS_REST_URL";          Where = "Upstash > Redis database > REST URL"; Starts = "https://" },
    @{ Name = "UPSTASH_REDIS_REST_TOKEN";        Where = "Upstash > Redis database > REST token"; Starts = "" },
    @{ Name = "NEXT_PUBLIC_GOOGLE_CLIENT_ID";    Where = "Google Cloud > Clients > Client ID (...apps.googleusercontent.com)"; Starts = "" }
  )
}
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
