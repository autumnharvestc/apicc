param([Parameter(Mandatory=$true)][string]$Invocation)
$ErrorActionPreference = 'Stop'
# Enrol the launcher itself before it creates any process. Job accounting
# retains orphaned grandchildren even when the intermediate PID disappears.
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VerificationFamily {
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting result, int bytes, IntPtr returned);
    [StructLayout(LayoutKind.Sequential)]
    public struct Accounting {
        public long user, kernel, periodUser, periodKernel;
        public uint faults, total, active, terminated;
    }
    public static Accounting Read(IntPtr job) {
        Accounting value;
        if (!QueryInformationJobObject(job, 1, out value, Marshal.SizeOf<Accounting>(), IntPtr.Zero))
            throw new System.ComponentModel.Win32Exception();
        return value;
    }
    [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
    static extern bool Ids(IntPtr job, int kind, IntPtr buffer, int bytes, IntPtr returned);
    public static void Observe(IntPtr job, System.Collections.Generic.HashSet<long> seen) {
        int bytes=8+4096*IntPtr.Size;
        IntPtr memory=Marshal.AllocHGlobal(bytes);
        try {
            if (!Ids(job,3,memory,bytes,IntPtr.Zero))
                throw new System.ComponentModel.Win32Exception();
            int count=Marshal.ReadInt32(memory,4);
            for(int i=0;i<count;i++) seen.Add(Marshal.ReadIntPtr(memory,8+i*IntPtr.Size).ToInt64());
        } finally { Marshal.FreeHGlobal(memory); }
    }
}
'@
    $job = [VerificationFamily]::CreateJobObject([IntPtr]::Zero, $null)
    if (!$job -or ![VerificationFamily]::AssignProcessToJobObject($job, [Diagnostics.Process]::GetCurrentProcess().Handle)) {
        throw 'Unable to register verification job'
    }
    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Invocation)) | ConvertFrom-Json
    $start = [Diagnostics.ProcessStartInfo]::new($request.tool)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    foreach ($item in $request.args) { $start.ArgumentList.Add($item) }
    $process = [Diagnostics.Process]::Start($start)
    $seen = [Collections.Generic.HashSet[long]]::new()
    [void]$seen.Add($process.Id)
    while (!$process.WaitForExit(300)) { [VerificationFamily]::Observe($job, $seen) }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while ([VerificationFamily]::Read($job).active -gt 1) {
        [VerificationFamily]::Observe($job, $seen)
        if ($clock.Elapsed.TotalSeconds -gt 30) { throw 'Verification descendants still alive' }
        Start-Sleep -Milliseconds 40
    }
    if ($request.receipt) {
        $account = [VerificationFamily]::Read($job)
        [void]$seen.Remove($PID)
        $record = @{launcher=$PID; child=$process.Id; active=$account.active; total=$account.total;
            code=$process.ExitCode; pids=@($seen)} | ConvertTo-Json -Compress
        $stream = [IO.File]::Open($request.receipt, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try { $stream.Write([Text.Encoding]::UTF8.GetBytes($record)) } finally { $stream.Dispose() }
    }
    exit $process.ExitCode
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 197
}
