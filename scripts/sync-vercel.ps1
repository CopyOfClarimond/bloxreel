# Copies every filled key in apps/web/.env.local that Vercel (production) doesn't have yet. Values are never printed.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\sync-vercel.ps1
# First time only, it asks you to log in to Vercel in the browser.
$web = Join-Path $PSScriptRoot "..\apps\web"
Set-Location $web
$skip = @("VERCEL_OIDC_TOKEN", "NEXT_PUBLIC_SITE_URL", "SUPABASE_SERVICE_ROLE_KEY") # site URL differs from local; Vercel's Supabase link owns the service key name

npx vercel@latest whoami *> $null
if ($LASTEXITCODE -ne 0) { npx vercel@latest login }
if (-not (Test-Path ".vercel\project.json")) { npx vercel@latest link --yes --project bloxreel | Out-Null }

$have = (npx vercel@latest env ls production 2>$null) | ForEach-Object { ($_ -split "\s+")[1] } | Where-Object { $_ -match "^[A-Z0-9_]+$" }
$added = 0
foreach ($line in Get-Content ".env.local") {
  if ($line -notmatch "^([A-Z0-9_]+)=(.+)$") { continue }
  $name = $Matches[1]; $value = $Matches[2].Trim()
  if (-not $value -or $skip -contains $name -or $have -contains $name) { continue }
  # The service key goes in under the name the site also reads (Vercel's Supabase link keeps its own copy blank).
  $value | npx vercel@latest env add $name production --sensitive *> $null
  if ($LASTEXITCODE -eq 0) { Write-Host "added $name" -ForegroundColor Green; $added++ } else { Write-Host "failed $name" -ForegroundColor Red }
}
if (($have -notcontains "SUPABASE_ADMIN_KEY")) {
  $svc = (Get-Content ".env.local" | Where-Object { $_ -match "^SUPABASE_SERVICE_ROLE_KEY=(.+)$" } | ForEach-Object { $Matches[1].Trim() }) | Select-Object -First 1
  if ($svc) { $svc | npx vercel@latest env add SUPABASE_ADMIN_KEY production --sensitive *> $null; Write-Host "added SUPABASE_ADMIN_KEY" -ForegroundColor Green; $added++ }
}
if ($added -gt 0) {
  Write-Host "Redeploying so the site picks them up..."
  npx vercel@latest redeploy (npx vercel@latest ls --prod 2>$null | Select-String -Pattern "https://\S+" | Select-Object -First 1).Matches.Value *> $null
}
Write-Host "Done: $added key(s) added. Tell Claude: keys are synced." -ForegroundColor Green
