# Sends every filled key in apps/web/.env.local to Vercel (production), replacing old values. Values are never printed.
# Left out: the Supabase names Vercel's Supabase link owns, a localhost site address, and a Trigger.dev test key.
# Then deploys the code of the last git commit (never a redeploy of the old build). -NoDeploy sends the keys only.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\sync-vercel.ps1 [-NoDeploy]
# First time only, it asks you to log in to Vercel in the browser.
param([switch]$NoDeploy)
$root = Join-Path $PSScriptRoot ".."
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
$script:failed = 0

function Send-Key($Name, $Value) {
  $flags = @("env", "add", $Name, "production")
  if ($Name -notlike "NEXT_PUBLIC_*") { $flags += "--sensitive" } # NEXT_PUBLIC_ values are public anyway
  if ($have -contains $Name) { $flags += "--force" }
  $Value | npx vercel@latest @flags *> $null
  if ($LASTEXITCODE -eq 0) { Write-Host "sent $Name" -ForegroundColor Green; $script:sent++ } else { Write-Host "failed $Name" -ForegroundColor Red; $script:failed++ }
}

if (-not (Test-Path ".env.local")) { Write-Host "Missing apps\web\.env.local" -ForegroundColor Red; exit 1 }
$values = [ordered]@{}
foreach ($line in Get-Content ".env.local" -Encoding utf8) {
  if ($line -notmatch "^([A-Z0-9_]+)=(.+)$") { continue }
  $name = $Matches[1]; $value = $Matches[2].Trim() -replace '^"(.*)"$', '$1'
  if ($value -and -not $value.StartsWith("#")) { $values[$name] = $value }
}
# The service key goes in under the name the site also reads (Vercel's Supabase link keeps its own copy blank).
if ($values["SUPABASE_SERVICE_ROLE_KEY"]) { $values["SUPABASE_ADMIN_KEY"] = $values["SUPABASE_SERVICE_ROLE_KEY"] }
$sandbox = $values["PADDLE_ENV"] -cne "production" -or "$($values["PADDLE_API_KEY"])".StartsWith("pdl_sdbx_")
if ($sandbox -and ($values.Keys -like "*PADDLE_*")) { Write-Host "skipped PADDLE_* keys: they are sandbox (PADDLE_ENV must be production, with a live API key)" -ForegroundColor Yellow }
foreach ($name in $values.Keys) {
  if ($sandbox -and $name -like "*PADDLE_*") { continue }
  $value = $values[$name]
  if ($skip -contains $name -or $name -like "NEXT_PUBLIC_SUPABASE_*") { continue }
  if ($name -eq "NEXT_PUBLIC_SITE_URL" -and $value -like "*localhost*") { continue }
  if ($name -eq "TRIGGER_SECRET_KEY" -and $value.StartsWith("tr_dev_")) { Write-Host "skipped TRIGGER_SECRET_KEY: that is a test key, background jobs need the production one" -ForegroundColor Yellow; continue }
  Send-Key $name $value
}
if (-not $NoDeploy) {
  Write-Host "Deploying so the site picks them up..."
  # Vercel's root directory is apps/web, so the deploy starts at the repo root with the project link there (.vercel is git-ignored).
  if (-not (Test-Path ".vercel\project.json")) { Write-Host "failed deploy: this folder is not linked to Vercel" -ForegroundColor Red; exit 1 }
  # Only what is saved in git goes up: this folder also holds private notes, key files and gigabytes of builds.
  $copy = Join-Path ([IO.Path]::GetTempPath()) "bloxreel-deploy-$([guid]::NewGuid())"
  git -C $root archive --format=zip -o "$copy.zip" HEAD
  if ($LASTEXITCODE -ne 0) { Write-Host "failed deploy: git could not pack the code" -ForegroundColor Red; exit 1 }
  Expand-Archive "$copy.zip" $copy
  New-Item -ItemType Directory -Force "$copy\.vercel" | Out-Null
  Copy-Item ".vercel\project.json" "$copy\.vercel\project.json"
  Set-Location $copy
  npx vercel@latest deploy --prod --yes
  $code = $LASTEXITCODE
  Set-Location $root
  Remove-Item "$copy.zip", $copy -Recurse -Force
  if ($code -ne 0) { Write-Host "failed deploy (see above)" -ForegroundColor Red; exit 1 }
}
if ($script:failed -gt 0) { Write-Host "$($script:failed) key(s) failed, $($script:sent) sent. Run it again." -ForegroundColor Red; exit 1 }
Write-Host "Done: $($script:sent) key(s) sent. Tell Claude: keys are synced." -ForegroundColor Green
