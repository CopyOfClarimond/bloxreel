# The weekly batch on a timer. OFF until you run this file once:  powershell -ExecutionPolicy Bypass -File apps\desktop\localtest\schedule-weekly.ps1
# Turn it off again: the same line with -Off. Every Sunday at 10:00 it makes the videos of the newest week file in weeks\ (finished videos are skipped).
# shortcut: it does not film. Filming needs Roblox Studio open and free, so film.mjs stays a step somebody starts.
param([switch]$Run, [switch]$Off)
$ErrorActionPreference = "Stop"
$name = "BloxReel weekly videos"
if ($Run) {
  $week = Get-ChildItem "$PSScriptRoot\weeks\*.json" | Where-Object Name -notlike "pipeline-test*" | Sort-Object LastWriteTime | Select-Object -Last 1
  $logs = Join-Path $env:USERPROFILE "Videos\BloxReel"
  New-Item -ItemType Directory -Force $logs | Out-Null
  Set-Location (Resolve-Path "$PSScriptRoot\..\..\..")
  cmd /c "npm run weekly -- `"$($week.FullName)`" > `"$logs\weekly-schedule.log`" 2>&1"
  exit $LASTEXITCODE
}
if ($Off) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  "Off."
  return
}
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Run"
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 10:00
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 3)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
"On: every Sunday at 10:00."
