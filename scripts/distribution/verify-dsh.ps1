param(
    [Parameter(Mandatory=$true)][string]$Dsh,
    [Parameter(Mandatory=$true)][string]$Archive
)
$ErrorActionPreference = 'Stop'
$sourceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$testRoot = Join-Path $sourceRoot ('.test-workbench/dsh-install-check-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
$profileName = 'auto-test-install-check-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$oldDshHome = $env:DSH_HOME
$job = $null
New-Item -ItemType Directory -Path $testRoot | Out-Null
try {
    $env:DSH_HOME = $testRoot
    $resolvedDsh = (Resolve-Path -LiteralPath $Dsh).Path
    $resolvedArchive = (Resolve-Path -LiteralPath $Archive).Path
    & $resolvedDsh --profile $profileName --from-default-profile web --dump-config > (Join-Path $testRoot 'before.yml')
    if ($LASTEXITCODE -ne 0) { throw 'Native Profile initialization failed' }
    & $resolvedDsh plugin --profile $profileName add $resolvedArchive > (Join-Path $testRoot 'install.log')
    if ($LASTEXITCODE -ne 0) { throw 'Native plugin installation failed' }
    & $resolvedDsh --profile $profileName --dump-config > (Join-Path $testRoot 'after.yml')
    if ($LASTEXITCODE -ne 0) { throw 'Native bundle composition failed' }
    $probeRoot = Join-Path $testRoot ('profiles/' + $profileName + '/node_modules/@agent-auto-test/install-probe')
    New-Item -ItemType Directory -Path $probeRoot -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-probe.mjs') -Destination (Join-Path $probeRoot 'index.mjs')
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $probeRoot 'package.json'), (@{ name='@agent-auto-test/install-probe'; type='module'; main='./index.mjs' } | ConvertTo-Json), $utf8)
    $workspace = Join-Path $testRoot 'workspace with spaces'
    New-Item -ItemType Directory -Path $workspace | Out-Null
    $resultFile = Join-Path $testRoot 'result.json'
    # JSON is valid YAML. Structured arguments avoid shell-string interpolation.
    $patch = @(@{ insert=@(@{ id='auto-test-install-probe'; name='@agent-auto-test/install-probe'; config=@{ workspace=$workspace; resultFile=$resultFile } }) })
    $patchFile = Join-Path $testRoot 'probe.patch.json'
    [IO.File]::WriteAllText($patchFile, (ConvertTo-Json -InputObject $patch -Depth 8), $utf8)
    $logFile = Join-Path $testRoot 'host.log'
    $job = Start-Job -ScriptBlock {
        param($launcher,$nativeHome,$profile,$overlay,$log)
        $env:DSH_HOME=$nativeHome
        & $launcher --profile $profile --patch $overlay --no-open --port 0 *> $log
    } -ArgumentList $resolvedDsh,$testRoot,$profileName,$patchFile,$logFile
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    while (!(Test-Path -LiteralPath $resultFile) -and [DateTime]::UtcNow -lt $deadline) {
        if ($job.State -eq 'Failed' -or $job.State -eq 'Completed') { throw ('Native host stopped; inspect ' + $logFile) }
        Start-Sleep -Milliseconds 500
    }
    if (!(Test-Path -LiteralPath $resultFile)) { throw ('Native verification timed out; inspect ' + $logFile) }
    $result = Get-Content -Raw -Encoding UTF8 -LiteralPath $resultFile | ConvertFrom-Json
    if (!$result.ok) { throw $result.error }
    $result | Add-Member -NotePropertyName verification_directory -NotePropertyValue $testRoot
    $result | ConvertTo-Json -Depth 8
} finally {
    # Stop only this isolated helper, never the user's managed desktop Profile.
    $owned = Get-CimInstance Win32_Process -Filter "Name='DeepSeek Harness.exe'" | Where-Object { $_.CommandLine -like "*--profile $profileName *" }
    foreach ($process in $owned) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($job) { Stop-Job -Job $job -ErrorAction SilentlyContinue; Remove-Job -Job $job -Force -ErrorAction SilentlyContinue }
    $env:DSH_HOME = $oldDshHome
}
