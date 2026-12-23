# Usage: powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1           (prototype keys)
#        powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1 -Launch   (keys bought for launch, see LAUNCH.md)
param([switch]$Launch)
# Fills apps/web/.env.local from your clipboard, one key at a time.
# For each key: click "copy" on the website, come back here, press Enter. Values are never printed.
$envFile = Join-Path $PSScriptRoot "..\apps\web\.env.local"
if (-not (Test-Path $envFile)) { Write-Host "Missing $envFile" -ForegroundColor Red; exit 1 }
$envFile = (Resolve-Path $envFile).Path

# Replaces the NAME= line, or appends it.
function Set-EnvLine($Lines, $Name, $Value) {
  $found = $false
  $Lines | ForEach-Object { if ($_ -match "^$Name=") { $found = $true; "$Name=$Value" } else { $_ } }
  if (-not $found) { "$Name=$Value" }
}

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
    @{ Name = "NEXT_PUBLIC_SITE_URL"; Where = "Your live address, e.g. https://yourdomain.com (copy it from the address bar, without the last /)"; Starts = "https://" },
    @{ Name = "RESEND_API_KEY";                  Where = "Resend > API Keys (re_...)"; Starts = "re_" },
    @{ Name = "EMAIL_FROM"; Where = "An address on your domain, e.g. hello@yourdomain.com"; Starts = "" },
    @{ Name = "SUPPORT_EMAIL"; Where = "The address customers write to for help"; Starts = "" },
    @{ Name = "COMPANY_NAME"; Where = "Registered company name"; Starts = ""; Spaces = $true },
    @{ Name = "COMPANY_ADDRESS"; Where = "Company postal address on one line"; Starts = ""; Spaces = $true },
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
    @{ Name = "ELEVENLABS_API_KEY";              Where = "elevenlabs.io > Developers > API Keys (Starter plan or higher)"; Starts = "" },
    @{ Name = "ELEVENLABS_VOICE_ID";             Where = "elevenlabs.io > Voices > My Voices > ... > Copy voice ID (not a Default voice)"; Starts = "" },
    @{ Name = "HIGGSFIELD_KEY";                  Where = "Higgsfield > API > key"; Starts = "" },
    @{ Name = "HIGGSFIELD_SECRET";               Where = "Higgsfield > API > secret"; Starts = "" },
    @{ Name = "TRIGGER_PROJECT_REF"; Where = "Trigger.dev > Project settings > Project ref (proj_...)"; Starts = "proj_" },
    @{ Name = "OPS_EMAILS"; Where = "Your own email for alerts (more than one: commas, no spaces)"; Starts = "" },
    @{ Name = "TRIGGER_SECRET_KEY"; Where = "Trigger.dev > Production > API Keys > secret key (tr_prod_...)"; Starts = "tr_prod_" },
    @{ Name = "ZERNIO_API_KEY"; Where = "Zernio > Settings > API keys (sk_...)"; Starts = "sk_" },
    @{ Name = "SENTRY_DSN";                      Where = "Sentry > Project > Client Keys (DSN)"; Starts = "https://" },
    @{ Name = "UPSTASH_REDIS_REST_URL";          Where = "Upstash > Redis database > REST URL"; Starts = "https://" },
    @{ Name = "UPSTASH_REDIS_REST_TOKEN";        Where = "Upstash > Redis database > REST token"; Starts = "" },
    @{ Name = "NEXT_PUBLIC_POSTHOG_KEY"; Where = "PostHog > Project settings > Project API key (phc_...)"; Starts = "phc_" },
    @{ Name = "NEXT_PUBLIC_TURNSTILE_SITE_KEY"; Where = "Cloudflare > Turnstile > your site > Site key"; Starts = "" },
    @{ Name = "TURNSTILE_SECRET"; Where = "Cloudflare > Turnstile > your site > Secret key"; Starts = "" },
    @{ Name = "NEXT_PUBLIC_GOOGLE_CLIENT_ID";    Where = "Google Cloud > Clients > Client ID (...apps.googleusercontent.com)"; Starts = "" }
  )
}
$lines = @(Get-Content $envFile -Encoding utf8)
$last = ""
$lastName = ""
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
    # One address may serve as both EMAIL_FROM and SUPPORT_EMAIL.
    if ($v -eq $last -and -not ($k.Name -eq "SUPPORT_EMAIL" -and $lastName -eq "EMAIL_FROM")) { Write-Host "  That's the same as the last key, copy the new one." -ForegroundColor Red; continue }
    if ($k.Spaces) { if ($v -match "[\r\n]") { Write-Host "  That has more than one line. Copy it as one line." -ForegroundColor Red; continue }
      if ($v.Contains('"')) { Write-Host "  Remove the double quote marks and copy it again." -ForegroundColor Red; continue } }
    elseif ($v -match "\s") { Write-Host "  That has spaces in it, so it's not a key. Copy again." -ForegroundColor Red; continue }
    if ($k.Starts -and -not $v.StartsWith($k.Starts)) { Write-Host "  Should start with $($k.Starts). Copy again (or s to skip)." -ForegroundColor Red; continue }
    $saved = if ($k.Spaces) { "`"$v`"" } else { $v } # quoted, so a # or a space survives the .env reader
    $lines = @(Set-EnvLine $lines $k.Name $saved)
    if ($k.Name -eq "SENTRY_DSN") { $lines = @(Set-EnvLine $lines "NEXT_PUBLIC_SENTRY_DSN" $v) }
    if ($Launch -and $k.Name -eq "PADDLE_API_KEY") {
      if ($v.StartsWith("pdl_live_")) { $lines = @(Set-EnvLine $lines "PADDLE_ENV" "production") }
      elseif ($v.StartsWith("pdl_sdbx_")) { $lines = @(Set-EnvLine $lines "PADDLE_ENV" "sandbox") }
    }
    # Saved after every key, so closing the window loses nothing. UTF-8 without BOM: a BOM breaks the first line for readers.
    [IO.File]::WriteAllLines($envFile, [string[]]$lines)
    $last = $v
    $lastName = $k.Name
    Write-Host "  saved ($($v.Length) characters)" -ForegroundColor Green
    break
  }
}
Set-Clipboard -Value " "
Write-Host ""
Write-Host "Done. Keys saved to apps/web/.env.local and clipboard cleared. Tell Claude: keys are in." -ForegroundColor Green
