# Sends every filled key in apps/web/.env.local to Vercel (production), replacing old values. Values are never printed.
# Left out: the Supabase names Vercel's Supabase link owns, a localhost site address, and a Trigger.dev test key.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\sync-vercel.ps1
# First time only, it asks you to log in to Vercel in the browser.
$web = Join-Path $PSScriptRoot "..\apps\web"
Set-Location $web
# Windows PowerShell pipes to programs as ASCII: a Hebrew company name became ????
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
$skip = @("VERCEL_OIDC_TOKEN", "SUPABASE_SERVICE_ROLE_KEY") # Vercel's Supabase link owns the service key name

npx vercel@latest whoami *> $null
if ($LASTEXITCODE -ne 0) { npx vercel@latest login }
if (-not (Test-Path ".vercel\project.json")) { npx vercel@latest link --yes --project bloxreel | Out-Null }

$have = (npx vercel@latest env ls production 2>$null) | ForEach-Object { ($_ -split "\s+")[1] } | Where-Object { $_ -match "^[A-Z0-9_]+$" }
$script:sent = 0

function Send-Key($Name, $Value) {
  $flags = @("env", "add", $Name, "production")
  if ($Name -notlike "NEXT_PUBLIC_*") { $flags += "--sensitive" } # NEXT_PUBLIC_ values are public anyway
  if ($have -contains $Name) { $flags += "--force" }
  $Value | npx vercel@latest @flags *> $null
  if ($LASTEXITCODE -eq 0) { Write-Host "sent $Name" -ForegroundColor Green; $script:sent++ } else { Write-Host "failed $Name" -ForegroundColor Red }
}

$values = [ordered]@{}
foreach ($line in Get-Content ".env.local" -Encoding utf8) {
  if ($line -notmatch "^([A-Z0-9_]+)=(.+)$") { continue }
  $name = $Matches[1]; $value = $Matches[2].Trim() -replace '^"(.*)"$', '$1'
  if ($value -and -not $value.StartsWith("#")) { $values[$name] = $value }
}
# The service key goes in under the name the site also reads (Vercel's Supabase link keeps its own copy blank).
if ($values["SUPABASE_SERVICE_ROLE_KEY"]) { $values["SUPABASE_ADMIN_KEY"] = $values["SUPABASE_SERVICE_ROLE_KEY"] }
foreach ($name in $values.Keys) {
  $value = $values[$name]
  if ($skip -contains $name -or $name -like "NEXT_PUBLIC_SUPABASE_*") { continue }
  if ($name -eq "NEXT_PUBLIC_SITE_URL" -and $value -like "*localhost*") { continue }
  if ($name -eq "TRIGGER_SECRET_KEY" -and $value.StartsWith("tr_dev_")) { Write-Host "skipped TRIGGER_SECRET_KEY: that is a test key, background jobs need the production one" -ForegroundColor Yellow; continue }
  Send-Key $name $value
}
if ($script:sent -gt 0) {
  Write-Host "Redeploying so the site picks them up..."
  npx vercel@latest redeploy (npx vercel@latest ls --prod 2>$null | Select-String -Pattern "https://\S+" | Select-Object -First 1).Matches.Value *> $null
}
Write-Host "Done: $($script:sent) key(s) sent. Tell Claude: keys are synced." -ForegroundColor Green
