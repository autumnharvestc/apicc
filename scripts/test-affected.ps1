[CmdletBinding()]
param(
  [string]$Base,
  [switch]$Explain,
  [switch]$Fresh,
  [switch]$Quick,
  [switch]$StopOnFailure,
  [switch]$AllAffected,
  [switch]$ReviewBatch,
  [string]$ReviewedInfrastructure,
  [string[]]$ExtraTest = @(),
  [string]$Feedback,
  [string]$ReportId,
  [string[]]$LinkSource = @(),
  [string]$ReusePolicy,
  [string[]]$SourceRun = @(),
  [string]$Supersede,
  [int]$WaitSeconds,
  [switch]$Json
)
$ErrorActionPreference = 'Stop'
$arguments = @((Join-Path $PSScriptRoot 'test-affected.mjs'))
if ($Base) { $arguments += @('--base', $Base) }
if ($Explain) { $arguments += '--explain' }
if ($ReusePolicy) { $arguments += @('--reuse-policy', $ReusePolicy) }
if ($Fresh) { $arguments += '--fresh' }
if ($Quick) { $arguments += '--quick' }
if ($StopOnFailure) { $arguments += '--stop-on-failure' }
if ($AllAffected) { $arguments += '--all-affected' }
if ($ReviewBatch) { $arguments += '--review-batch' }
if ($ReviewedInfrastructure) { $arguments += @('--reviewed-infrastructure', $ReviewedInfrastructure) }
if ($Supersede) { $arguments += @('--supersede', $Supersede) }
if ($PSBoundParameters.ContainsKey('WaitSeconds')) { $arguments += @('--wait-seconds', [string]$WaitSeconds) }
if ($Json) { $arguments += '--json' }
if ($Feedback) { $arguments += @('--feedback', (Resolve-Path -LiteralPath $Feedback).Path) }
if ($ReportId) { $arguments += @('--report-id', $ReportId) }
foreach ($item in $SourceRun) { $arguments += @('--source-run', $item) }
foreach ($path in $LinkSource) { $arguments += @('--link-source', $path) }
foreach ($path in $ExtraTest) { $arguments += @('--extra', $path) }
& node @arguments
exit $LASTEXITCODE
