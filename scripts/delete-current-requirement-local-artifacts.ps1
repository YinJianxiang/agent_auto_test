param([string]$PlanPath = '.test-workbench/cleanup/93NwLYZXWyb4R6ZO-delete-plan.json')
$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath((Get-Location).Path).TrimEnd('\')
$plan = Get-Content -LiteralPath $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($plan.workspace -ne $workspacePath) { throw 'WORKSPACE_MISMATCH' }
$workbenchPath = Join-Path $workspacePath '.test-workbench'
$scopePath = Join-Path $workbenchPath 'agent-session\93NwLYZXWyb4R6ZO'
if ([IO.Path]::GetFullPath($plan.scope) -ne $scopePath) { throw 'SCOPE_MISMATCH' }
function Assert-ChildPath([string]$Candidate, [string]$Parent) {
    $absolute = [IO.Path]::GetFullPath($Candidate).TrimEnd('\')
    $prefix = [IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "UNSAFE_TARGET: $absolute" }
    return $absolute
}
$validatedFiles = @()
foreach ($file in $plan.delete_files) {
    $absolute = Assert-ChildPath $file $workspacePath
    if (-not ($absolute.StartsWith($scopePath+'\', [StringComparison]::OrdinalIgnoreCase) -or $absolute.StartsWith((Join-Path $workspacePath 'cases')+'\', [StringComparison]::OrdinalIgnoreCase))) { throw "UNEXPECTED_FILE: $absolute" }
    if ($plan.preserve -contains $absolute) { throw "PRESERVED_TARGET: $absolute" }
    $validatedFiles += $absolute
}
$validatedDirectories = @()
foreach ($dir in $plan.delete_directories) {
    $absolute = Assert-ChildPath $dir $workbenchPath
    $relative = $absolute.Substring($workbenchPath.Length+1)
    $accepted = $relative -match '^(runs|evidence)\\RUN-[0-9]{14}-[a-z0-9]+$' -or $relative -match '^tasks\\[^\\]+$' -or $relative -eq 'archives\93NwLYZXWyb4R6ZO-before-rebuild-20261021' -or $relative -in @('allure\wx-short-final-20261020','allure\manual-postdeploy-20261020','allure\manual-new-template-20261020')
    if (-not $accepted) { throw "UNEXPECTED_DIRECTORY: $absolute" }
    foreach ($keep in $plan.preserve) { if ($keep.StartsWith($absolute+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "PRESERVED_CHILD: $keep" } }
    if (Test-Path -LiteralPath $absolute) {
        $targetItem = Get-Item -LiteralPath $absolute -Force
        if (($targetItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "REPARSE_TARGET: $absolute" }
        if (@(Get-ChildItem -LiteralPath $absolute -Recurse -Force -Attributes ReparsePoint).Count -gt 0) { throw "REPARSE_CHILD: $absolute" }
    }
    $validatedDirectories += $absolute
}
# All paths have now been resolved and validated. Stop only this requirement's report servers.
$stopped = @()
foreach ($proc in Get-CimInstance Win32_Process -Filter "name='node.exe'") {
    $line = [string]$proc.CommandLine
    $normalized = $line.Replace('\','/').ToLowerInvariant()
    $owned = $normalized.Contains('agent-session/93nwlyzxwyb4r6zo/') -or $normalized.Contains('/allure/wx-short-final-20261020/') -or $normalized.Contains('/allure/manual-postdeploy-20261020/') -or $normalized.Contains('/allure/manual-new-template-20261020/')
    if ($owned -and $normalized.Contains('allure-report.js serve')) {
        $stillSame = Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ProcessId)"
        if ($stillSame -and $stillSame.CommandLine -eq $line) { Stop-Process -Id $proc.ProcessId -ErrorAction Stop; $stopped += $proc.ProcessId }
    }
}
$deletedFiles = 0
foreach ($file in $validatedFiles) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force; $deletedFiles++ } }
$deletedDirectories = 0
foreach ($dir in $validatedDirectories) { if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force; $deletedDirectories++ } }
# Remove empty folders only inside the named requirement scope, deepest first.
$folders = @(Get-ChildItem -LiteralPath $scopePath -Directory -Recurse -Force | Sort-Object { $_.FullName.Length } -Descending)
foreach ($folder in $folders) { $absolute = Assert-ChildPath $folder.FullName $scopePath; if (@(Get-ChildItem -LiteralPath $absolute -Force).Count -eq 0) { Remove-Item -LiteralPath $absolute -Force } }
$left = @($validatedFiles + $validatedDirectories | Where-Object { Test-Path -LiteralPath $_ })
$missingPreserved = @($plan.preserve | Where-Object { -not (Test-Path -LiteralPath $_) })
if ($left.Count -gt 0 -or $missingPreserved.Count -gt 0) { throw 'CLEANUP_VERIFICATION_FAILED' }
$receipt = @{ requirement='93NwLYZXWyb4R6ZOUGMbd7mXVkyEqBQm'; completed_at=(Get-Date).ToString('o'); deleted_scope_files=$deletedFiles; deleted_directories=$deletedDirectories; associated_runs=@($plan.run_ids).Count; associated_tasks=@($plan.task_ids).Count; preserved_files=@($plan.preserve).Count; stopped_report_processes=$stopped; leftover_targets=$left.Count; missing_preserved_files=$missingPreserved.Count; business_system_modified=$false }
$receipt | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $workbenchPath 'cleanup\93NwLYZXWyb4R6ZO-delete-receipt.json') -Encoding UTF8
$receipt | ConvertTo-Json -Depth 5
