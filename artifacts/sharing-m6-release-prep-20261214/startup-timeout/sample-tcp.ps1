# Samples the state of this PC's TCP connections while a browser run goes on.
# A diagnosis for the start-up time-outs of the performance runs (plan 5.5b):
# is the PC out of local ports or socket buffers when the app fails to start?
# It only reads; it changes no setting. Stop it by deleting the file named by
# -StopFile, or by stopping the process.
param(
  [Parameter(Mandatory = $true)][string]$OutFile,
  [Parameter(Mandatory = $true)][string]$StopFile,
  [int]$IntervalSeconds = 5,
  [int[]]$Ports = @(4173)
)

$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($StopFile, "delete this file to stop the sampler`n", $utf8)
$header = "time,total,established,timeWait,bound,closeWait,otherStates,dynamicRangeLocalPorts,toWatchedPorts,timeWaitToWatchedPorts"
[IO.File]::WriteAllText($OutFile, "$header`n", $utf8)

while (Test-Path -LiteralPath $StopFile) {
  $all = @(Get-NetTCPConnection -ErrorAction SilentlyContinue)
  $by = @{}
  foreach ($c in $all) { $by["$($c.State)"] = 1 + [int]$by["$($c.State)"] }
  $known = @("Established", "TimeWait", "Bound", "CloseWait", "Listen")
  $other = 0
  foreach ($k in $by.Keys) { if ($known -notcontains $k) { $other += $by[$k] } }
  $dynamic = @($all | Where-Object { $_.LocalPort -ge 49152 } | Select-Object -ExpandProperty LocalPort -Unique).Count
  $watched = @($all | Where-Object { $Ports -contains $_.RemotePort -or $Ports -contains $_.LocalPort })
  $watchedWait = @($watched | Where-Object { "$($_.State)" -eq "TimeWait" }).Count
  $line = "{0},{1},{2},{3},{4},{5},{6},{7},{8},{9}" -f (Get-Date -Format "yyyy-MM-ddTHH:mm:ss"), $all.Count, [int]$by["Established"], [int]$by["TimeWait"], [int]$by["Bound"], [int]$by["CloseWait"], $other, $dynamic, $watched.Count, $watchedWait
  [IO.File]::AppendAllText($OutFile, "$line`n", $utf8)
  Start-Sleep -Seconds $IntervalSeconds
}
