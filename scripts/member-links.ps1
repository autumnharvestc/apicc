# Optional Windows portable integration. Pasting a member link always works without registration.
[CmdletBinding(DefaultParameterSetName='Status',PositionalBinding=$false)]
param(
  [Parameter(ParameterSetName='Status')] [switch]$Status,
  [Parameter(ParameterSetName='Register')] [switch]$Register,
  [Parameter(ParameterSetName='Unregister')] [switch]$Unregister
)
$ErrorActionPreference = 'Stop'

function Get-MemberLinkCommand([string]$ScriptFile) {
  if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell 7 on Windows.' }
  $exe = [IO.Path]::Combine([IO.Path]::GetDirectoryName($ScriptFile),'desktop','ApiTern-Desktop.exe')
  foreach ($path in $ScriptFile,$exe) {
    if ($path -notmatch '^[A-Z]:\\' -or $path.Length -ge 260 -or $path.Substring(3) -match '[%!"&|<>:*?^\x00-\x1f]|[. ](\\|$)' -or
        [IO.Path]::GetFullPath($path) -cne $path -or [IO.DriveInfo]::new($path.Substring(0,3)).DriveType -ne 'Fixed') {
      throw 'Unsafe package path. Use an extracted local copy on a fixed drive.'
    }
    $part = $path.Substring(0,3)
    foreach ($name in $path.Substring(3).Split('\')) {
      $part = [IO.Path]::Combine($part,$name)
      try { $attributes = [IO.File]::GetAttributes($part) } catch { throw 'Missing or inaccessible package path.' }
      $directory = [bool]($attributes -band [IO.FileAttributes]::Directory)
      if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or $directory -ne ($part -cne $path)) {
        throw 'Unsafe path. Links and reparse points are not supported.'
      }
    }
  }
  if ([IO.FileInfo]::new($exe).Length -eq 0) { throw 'Empty desktop executable file.' }
  return '"' + $exe + '" -- "%1"'
}

function Get-MemberLinkState($Store,$Scheme,$Nodes) {
  foreach ($view in 'Registry64','Registry32') {
    $system = $Store.Open('LocalMachine',$view,"Software\Classes\$Scheme")
    if ($null -ne $system) { $system.Dispose(); return 'Conflict' }
  }
  $choice = $Store.Open('CurrentUser','Registry64',"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$Scheme")
  if ($null -ne $choice) { $choice.Dispose(); return 'Conflict' }
  foreach ($node in $Nodes) {
    $key = $Store.Open('CurrentUser','Registry64','Software\Classes\' + $node.Path)
    if ($null -eq $key) {
      if ($node.Path -eq $Scheme) { return 'Absent' }
      return 'Conflict'
    }
    try {
      $children = $key.GetSubKeyNames()
      $names = $key.GetValueNames()
      if ($children.Count -ne $node.Children.Count -or ($children.Count -and $children[0] -cne $node.Children[0]) -or
          $names.Count -ne $node.Values.Count) { return 'Conflict' }
      foreach ($name in $node.Values.Keys) {
        if ($names -cnotcontains $name -or $key.GetValueKind($name) -ne 'String' -or
            ![string]::Equals($key.GetValue($name),$node.Values[$name],[StringComparison]::Ordinal)) { return 'Conflict' }
      }
    } finally { $key.Dispose() }
  }
  return 'Owned'
}

function Invoke-MemberLinks($Store,$Action,$Command) {
  try {
    $plans = foreach ($scheme in 'apitern','apicc') {
      $nodes = @(
        @{ Path=$scheme; Children=@('shell'); Values=@{''="URL:ApiTern member link ($scheme)"; 'URL Protocol'=''; ApiTernOwner='ApiTern.MemberLinks.v1'} }
        @{ Path="$scheme\shell"; Children=@('open'); Values=@{} }
        @{ Path="$scheme\shell\open"; Children=@('command'); Values=@{} }
        @{ Path="$scheme\shell\open\command"; Children=@(); Values=@{''=$Command} }
      )
      [pscustomobject]@{ Scheme=$scheme; Nodes=$nodes; State=(Get-MemberLinkState $Store $scheme $nodes) }
    }
    if ($Action -ne 'Status') {
      if ($plans.State -contains 'Conflict') { throw 'Member link conflict. No changes. Use -Status or paste the link in ApiTern.' }
      foreach ($plan in $plans) {
        if ($Action -eq 'Register' -and $plan.State -eq 'Absent') {
          foreach ($node in $plan.Nodes) { $Store.Create($node.Path,$node.Values) }
          $plan.State = 'Owned'
        } elseif ($Action -eq 'Unregister' -and $plan.State -eq 'Owned') {
          for ($i=$plan.Nodes.Count-1; $i -ge 0; $i--) { $Store.Remove($plan.Nodes[$i].Path) }
          $plan.State = 'Absent'
        }
      }
      $Store.Commit()
    }
    $plans | Select-Object Scheme,State
  } finally { $Store.Dispose() }
}

# Windows supplies the registry transaction. Never fall back to non-transactional writes.
function New-MemberLinkStore([bool]$Writable) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]

public sealed class ApiTernMemberStore : IDisposable {
    static readonly IntPtr User = new IntPtr((int)RegistryHive.CurrentUser);
    const string Classes = @"Software\Classes\";
    const int Read = 0x20019, SetValue = 2, View64 = 0x100, OpenLink = 8;
    readonly SafeFileHandle tx;
    [DllImport("KtmW32.dll", SetLastError=true, ExactSpelling=true)]
    static extern SafeFileHandle CreateTransaction(IntPtr a, IntPtr b, int c, int d, int e, int timeout, IntPtr description);
    [DllImport("KtmW32.dll", SetLastError=true, ExactSpelling=true)]
    static extern bool CommitTransaction(SafeFileHandle tx);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int RegOpenKeyExW(IntPtr hive, string name, int options, int access, out SafeRegistryHandle key);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int RegOpenKeyTransactedW(IntPtr hive, string name, int options, int access, out SafeRegistryHandle key, SafeFileHandle tx, IntPtr reserved);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int RegCreateKeyTransactedW(IntPtr hive, string name, int reserved, IntPtr cls, int options, int access, IntPtr attrs, out SafeRegistryHandle key, out int disposition, SafeFileHandle tx, IntPtr ext);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int RegDeleteKeyTransactedW(IntPtr hive, string name, int view, int reserved, SafeFileHandle tx, IntPtr ext);

    public ApiTernMemberStore(bool writable) {
        if (!writable) return;
        tx = CreateTransaction(IntPtr.Zero, IntPtr.Zero, 0, 0, 0, 0, IntPtr.Zero);
        if (tx.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    public RegistryKey Open(RegistryHive hive, RegistryView view, string name) {
        var root = new IntPtr((int)hive);
        SafeRegistryHandle key;
        int result = tx == null ? RegOpenKeyExW(root, name, OpenLink, Read | (int)view, out key)
          : RegOpenKeyTransactedW(root, name, OpenLink, Read | (int)view, out key, tx, IntPtr.Zero);
        if (result == 2) return null;
        if (result != 0) throw new Win32Exception(result);
        return RegistryKey.FromHandle(key, view);
    }
    public void Create(string name, IDictionary values) {
        SafeRegistryHandle handle;
        int disposition;
        int result = RegCreateKeyTransactedW(User, Classes + name, 0, IntPtr.Zero, 0, SetValue | View64,
            IntPtr.Zero, out handle, out disposition, tx, IntPtr.Zero);
        if (result != 0) throw new Win32Exception(result);
        using (var key = RegistryKey.FromHandle(handle, RegistryView.Registry64)) {
            if (disposition != 1) throw new InvalidOperationException("Registration conflict.");
            foreach (DictionaryEntry v in values) key.SetValue((string)v.Key, v.Value, RegistryValueKind.String);
        }
    }
    public void Remove(string name) {
        int result = RegDeleteKeyTransactedW(User, Classes + name, View64, 0, tx, IntPtr.Zero);
        if (result != 0) throw new Win32Exception(result);
    }
    public void Commit() {
        if (!CommitTransaction(tx)) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    // Closing the last handle rolls back an uncommitted transaction.
    public void Dispose() { if (tx != null) tx.Dispose(); }
}
'@
  return [ApiTernMemberStore]::new($Writable)
}

$action = if ($Register) { 'Register' } elseif ($Unregister) { 'Unregister' } else { 'Status' }
$command = Get-MemberLinkCommand $PSCommandPath
Invoke-MemberLinks (New-MemberLinkStore ($action -ne 'Status')) $action $command
