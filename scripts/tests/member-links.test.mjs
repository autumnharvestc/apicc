import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const source=readFileSync(new URL('../member-links.ps1',import.meta.url),'utf8').replaceAll('\r\n','\n');
const start=source.indexOf('function New-MemberLinkStore');
const end=source.indexOf('\n$action = ',start);

test('member links only use a transaction for changes to per-user Classes',()=>{
  assert.ok(start>0 && end>start);
  assert.match(source,/RegCreateKeyTransactedW/);
  assert.match(source,/RegDeleteKeyTransactedW/);
  assert.doesNotMatch(source,/DeleteSubKeyTree|Set-ItemProperty|Remove-Item|Invoke-Expression|Start-Process|reg\.exe/i);
});

test('Windows member links inspect both schemes, refuse conflicts and roll back failed pairs in memory', {skip:process.platform!=='win32'},t=>{
  const root=mkdtempSync(join(tmpdir(),'ApiTern 本地 '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const bundle=join(root,'windows-x64'), desktop=join(bundle,'desktop');
  mkdirSync(desktop,{recursive:true});
  const script=join(bundle,'member-links.ps1');
  // Exercise drive casing and a relative segment even on volumes without 8.3 aliases.
  const exe=desktop.replace(/^[A-Z]:/,drive=>drive.toLowerCase())+'\\.\\ApiTern-Desktop.exe';
  // Never run the production adapter, even for -Status. Compile its declarations separately.
  assert.ok(start>0 && end>start);
  const native=source.slice(start,end).match(/Add-Type -TypeDefinition @'\n[\s\S]+?\n'@/);
  assert.ok(native);
  const isolated=source.slice(0,start)+
    'function New-MemberLinkStore([bool]$Writable) { return [MemoryLinkStore]::new($Writable) }\n'+source.slice(end);
  assert.doesNotMatch(isolated,/ApiTernMemberStore|DllImport|Win32\.Registry\]|RegistryKey|HKCU:|HKLM:/i);
  writeFileSync(script,isolated);
  const harness=join(root,'check.ps1');
  writeFileSync(harness,"$ErrorActionPreference = 'Stop'\n"+native[0]+'\n'+String.raw`
class MemoryLinkKey {
  [hashtable] $Values
  [string[]] $Children
  [string[]] GetSubKeyNames() { return $this.Children }
  [string[]] GetValueNames() { return @($this.Values.Keys) }
  [string] GetValueKind([string]$name) { if ($this.Values[$name] -is [string]) { return 'String' }; return 'ExpandString' }
  [object] GetValue([string]$name) { return $this.Values[$name] }
  [void] Dispose() {}
}
class MemoryLinkStore {
  [hashtable] $Pending
  [bool] $Writable
  MemoryLinkStore([bool]$writable) {
    $this.Writable=$writable
    $this.Pending=$global:links.Clone()
  }
  [object] Open([string]$hive,[string]$view,[string]$name) {
    if ("$hive/$view/$name" -eq $global:blocked) { return [MemoryLinkKey]::new() }
    if ($hive -ne 'CurrentUser' -or $view -ne 'Registry64' -or !$name.StartsWith('Software\Classes\')) { return $null }
    $path=$name.Substring('Software\Classes\'.Length)
    if (!$this.Pending.ContainsKey($path)) { return $null }
    $key=[MemoryLinkKey]::new()
    $key.Values=$this.Pending[$path]
    $key.Children=@($this.Pending.Keys | Where-Object { [IO.Path]::GetDirectoryName($_) -eq $path } | ForEach-Object { [IO.Path]::GetFileName($_) })
    return $key
  }
  [void] Check([string]$path) {
    if (!$this.Writable) { throw 'Read-only operation attempted a change' }
    $global:writes++
    if ($global:fail -eq $path) { throw 'simulated failure' }
  }
  [void] Create([string]$path,[hashtable]$values) {
    $this.Check($path)
    $this.Pending.Add($path,$values.Clone())
  }
  [void] Remove([string]$path) {
    $this.Check($path)
    if ($this.Pending.Keys.Where({$_.StartsWith($path+'\')}).Count) { throw 'Unexpected recursive delete' }
    $this.Pending.Remove($path)
  }
  [void] Commit() {
    if (!$this.Writable -or $global:fail -eq 'commit') { throw 'simulated failure' }
    $global:links=$this.Pending
  }
  [void] Dispose() {}
}
function Assert-Condition($ok) { if (!$ok) { throw "Unexpected result at $((Get-PSCallStack)[1].ScriptLineNumber)" } }
function Assert-Rejected([scriptblock]$call, [string]$reason) {
  try { & $call | Out-Null } catch { if ($_ -match $reason) { return }; throw }
  throw "Expected rejection for $reason"
}
$global:links=@{}; $global:blocked=''; $global:fail=''; $global:writes=0
$script=$env:LINK_SCRIPT; $exe=$env:LINK_EXE
Assert-Rejected { & $script -Register } 'path|file|missing'
[IO.File]::WriteAllText($exe,'')
Assert-Rejected { & $script -Register } 'empty'
[IO.File]::WriteAllText($exe,'fixture')
Assert-Rejected { & $script -Register -Unregister } '.*'
Assert-Rejected { & $script -Register -Status } '.*'
Assert-Rejected { & $script -Register 'external.exe' } '.*'
Assert-Condition (((& $script -Status).State -join ',') -eq 'Absent,Absent')
& $script | Out-Null
& $script -Register:$false | Out-Null
& $script -Unregister | Out-Null
Assert-Condition ($global:writes -eq 0)
foreach ($global:fail in @('apicc\shell','commit')) {
  Assert-Rejected { & $script -Register } 'simulated failure'
  Assert-Condition ($global:links.Count -eq 0)
}
$global:fail=''
& $script -Register | Out-Null
Assert-Condition ($global:links.Count -eq 8)
# Match PowerShell's drive spelling and 8.3 expansion on the independent fixture only.
$expectedExe=[IO.Path]::GetFullPath((Convert-Path -LiteralPath $exe))
$expectedCommand='"'+$expectedExe+'" -- "%1"'
foreach ($scheme in 'apitern','apicc') {
  Assert-Condition ($global:links[$scheme]['URL Protocol'] -ceq '')
  $command=$global:links["$scheme\shell\open\command"]['']
  Assert-Condition ([string]::Equals($command,$expectedCommand,[StringComparison]::Ordinal))
}
$global:writes=0
& $script -Register | Out-Null
Assert-Condition (((& $script -Status).State -join ',') -eq 'Owned,Owned')
Assert-Condition ($global:writes -eq 0)
function Assert-Conflict {
  $global:writes=0
  Assert-Condition ((& $script -Status).State -contains 'Conflict')
  Assert-Rejected { & $script -Unregister } 'conflict'
  Assert-Rejected { & $script -Register } 'conflict'
  Assert-Condition ($global:writes -eq 0)
}
foreach ($global:blocked in @('LocalMachine/Registry32/Software\Classes\apitern','LocalMachine/Registry64/Software\Classes\apicc',
  'CurrentUser/Registry64/Software\Microsoft\Windows\Shell\Associations\UrlAssociations\apitern')) { Assert-Conflict }
$global:blocked=''
foreach ($scheme in 'apitern','apicc') {
  $key="$scheme\shell\open\command"
  $original=$global:links[$key]
  foreach ($value in @('other.exe','"C:\old\desktop\ApiTern-Desktop.exe" -- "%1"',($original['']+' /extra'),123)) {
    $global:links[$key]=@{''=$value}; Assert-Conflict
  }
  $global:links[$key]=$original
  $global:links[$scheme]['extra']='alien'; Assert-Conflict; $global:links[$scheme].Remove('extra')
  $global:links["$scheme\shell\other"]=@{}; Assert-Conflict; $global:links.Remove("$scheme\shell\other")
  $root=$global:links[$scheme]; $global:links[$scheme]=$root.Clone()
  $global:links[$scheme]['URL Protocol']='not empty'; Assert-Conflict; $global:links[$scheme]['URL Protocol']=''
  $global:links[$scheme]['ApiTernOwner']='other'; Assert-Conflict
  $global:links[$scheme].Remove('ApiTernOwner'); Assert-Conflict; $global:links[$scheme]=$root
}
$global:fail='apicc\shell'
Assert-Rejected { & $script -Unregister } 'simulated failure'
Assert-Condition ($global:links.Count -eq 8)
$global:fail=''
foreach ($name in @($global:links.Keys)) { if ($name.StartsWith('apicc')) { $global:links.Remove($name) } }
Assert-Condition (((& $script -Status).State -join ',') -eq 'Owned,Absent')
$global:links['apicc']=@{'URL Protocol'=''}
Assert-Conflict
$global:links.Remove('apicc')
$global:writes=0; & $script -Register | Out-Null
Assert-Condition ($global:writes -eq 4)
& $script -Unregister | Out-Null
Assert-Condition ($global:links.Count -eq 0)
$global:blocked='LocalMachine/Registry64/Software\Classes\apicc'
Assert-Conflict
$global:blocked=''
$global:writes=0; & $script -Unregister | Out-Null
Assert-Condition ($global:writes -eq 0)
foreach ($bad in 'linked','bad%1') {
  $other=Join-Path $PSScriptRoot "$bad\member-links.ps1"
  Assert-Rejected { & $other -Register } 'path|reparse'
}
Assert-Condition ($global:writes -eq 0)
Write-Output 'ISOLATED_REGISTRATION_OK'
`);
  symlinkSync(bundle,join(root,'linked'),'junction');
  const danger=join(root,'bad%1');
  mkdirSync(join(danger,'desktop'),{recursive:true});
  writeFileSync(join(danger,'member-links.ps1'),isolated);
  writeFileSync(join(danger,'desktop','ApiTern-Desktop.exe'),'fixture');
  const run=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',harness],{
    encoding:'utf8',windowsHide:true,env:{...process.env,LINK_SCRIPT:script,LINK_EXE:exe},
  });
  assert.equal(run.status,0,run.stderr+run.stdout);
  assert.match(run.stdout,/ISOLATED_REGISTRATION_OK/);
});
