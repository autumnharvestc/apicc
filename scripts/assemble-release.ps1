# Build one private, clean-checkout candidate. Never publish, push a tag, install or replace user data.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$NodeLicense,
  [string]$OutputRoot
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$license = (Resolve-Path -LiteralPath $NodeLicense).Path
if (!$IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
  throw 'The universal execution package must be created on Windows x64.'
}
function Invoke-ReleaseCommand {
  param([string]$Tool, [string[]]$Arguments)
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Release step failed ($Tool, $LASTEXITCODE)" }
}
Push-Location -LiteralPath $repo
try {
  $revision = (Invoke-ReleaseCommand git @('rev-parse','HEAD'))
  if (Invoke-ReleaseCommand git @('status','--porcelain')) { throw 'The release checkout must be clean.' }
  Invoke-ReleaseCommand node @('scripts/release-inventory.mjs','--source')
  if ((Invoke-ReleaseCommand node @('-v')) -ne 'v22.19.0') { throw 'Use the verified Node 22.19.0 x64 distribution.' }
  $version = (Get-Content -Raw -LiteralPath 'packages/cli/package.json' | ConvertFrom-Json).version
  $run = [guid]::NewGuid().ToString('N').Substring(0,10)
  if (!$OutputRoot) { $OutputRoot = Join-Path $repo 'local/release-artifacts' }
  $work = Join-Path ([IO.Path]::GetFullPath($OutputRoot)) "$version-$($revision.Substring(0,12))-$run"
  $bundle = Join-Path $work 'apitern'
  $npm = Join-Path $bundle 'npm'
  $images = Join-Path $bundle 'images'
  $windows = Join-Path $bundle 'windows-x64'
  if (Test-Path -LiteralPath $work) { throw 'Output already exists.' }
  New-Item -ItemType Directory -Path $npm,$images,$windows | Out-Null
  Copy-Item -LiteralPath 'scripts/member-links.ps1' -Destination $windows
  Copy-Item -LiteralPath 'LICENSE','NOTICE','docs/archives/releases/0.1.1-alpha/distribution/README.md' -Destination $bundle
  Invoke-ReleaseCommand node @('scripts/release-inventory.mjs','--stage-deploy',$bundle)
  foreach ($name in @('plugin-sdk','core','execution','cli')) {
    Invoke-ReleaseCommand pnpm @('-C',"packages/$name",'build')
    Invoke-ReleaseCommand pnpm @('-C',"packages/$name",'pack','--pack-destination',$npm)
  }
  Invoke-ReleaseCommand node @('packages/cli/scripts/pack-platform.mjs',$npm)
  # Legacy deploy resolves semver ranges again, even in offline mode.
  Invoke-ReleaseCommand node @('scripts/package-cli.mjs','--workspace',(Join-Path $windows 'cli'),$license)
  Invoke-ReleaseCommand pnpm @('-C','apps/share-viewer','build')
  Invoke-ReleaseCommand pnpm @('-C','apps/desktop','prepare:electron')
  Invoke-ReleaseCommand pnpm @('-C','apps/desktop','build')
  $packed = Join-Path $work 'packed'
  Invoke-ReleaseCommand pnpm @('-C','apps/desktop','exec','electron-builder','--dir',"--config.directories.output=$packed")
  Copy-Item -LiteralPath (Join-Path $packed 'win-unpacked') -Destination (Join-Path $windows 'desktop') -Recurse
  $spec = [ordered]@{ 'apitern-server'='Dockerfile';'apitern-runner-agent'='Dockerfile.agent';'apitern-collaboration'='Dockerfile.collaboration' }
  foreach($name in $spec.Keys) {
    $image = "$name" + ':' + $version
    $prior = Invoke-ReleaseCommand docker @('image','ls','-q','--no-trunc',$image)
    if ($prior) { throw "Existing image tag $image. Use a clean packaging daemon." }
    Invoke-ReleaseCommand docker @('build','--platform','linux/amd64','-f',$spec[$name],'--build-arg',"APICC_REVISION=$revision",'-t',$image,'.')
    Invoke-ReleaseCommand docker @('image','save','-o',(Join-Path $images "$name.tar"),$image)
  }
  if ((Invoke-ReleaseCommand git @('rev-parse','HEAD')) -ne $revision) { throw 'Source changed while building' }
  Invoke-ReleaseCommand node @('scripts/release-inventory.mjs','--seal',$bundle)
  Invoke-ReleaseCommand node @('scripts/release-inventory.mjs','--verify',$bundle)
  Write-Output "Candidate assembled for separate acceptance: $bundle"
} finally {
  Pop-Location
}
