#Requires -Version 7
# Offline tests. Replace the native process boundary in memory before evaluating any command.
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'NetBird-Access.ps1')
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($source,[ref]$null,[ref]$parseErrors)
if ($parseErrors) { throw $parseErrors[0] }
$process = $ast.Find({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-ClinicTool'
},$true)
if (!$process) { throw 'Missing native process boundary' }
$testSource = $source.Replace($process.Extent.Text,'')
$testSource = $testSource.Replace('Get-Content -LiteralPath $ConfigPath -Raw -Encoding utf8','Read-ClinicFixture')
$testRoot = $PSScriptRoot
$testSource = $testSource.Replace('$env:ProgramFiles','$testRoot').Replace('$env:SystemRoot','$testRoot')
if ($testSource -match '::Start\(') { throw 'Unexpected process invocation' }
$run = [scriptblock]::Create($testSource)
function Read-ClinicFixture {
    return '{"name":"demo.invalid","ip":"fd00::1","ipv4":"100.64.0.1","clients":["fd00::2"],"aliases4":[{"ip":"fd00::2","ip4":"100.64.0.2"}]}'
}
function Invoke-ClinicTool([string]$Exe, [string[]]$Arguments) {
    if ($Exe.EndsWith('curl.exe')) { return '{"service":"leshine-crm","ready":true}' }
    switch ($Arguments[0]) {
        'status' {
            $address = if ($mock.BadAddress) { 'fd00::3' } else { 'fd00::2' }
            return '{"daemonStatus":"Connected","netbirdIp":"100.64.0.1/16","netbirdIpv6":"fd00::1/64","peers":{"details":[{"netbirdIpv6":"' +
                $address + '","netbirdIp":"100.64.0.2","publicKey":"test"}]}}'
        }
        'debug' {
            if ($Arguments[1] -eq 'config') {
                return (@{blockInbound=$mock.Block;disableClientRoutes=$true;disableServerRoutes=$true;disableDns=$true
                    serverSSHAllowed=$false;serverVNCAllowed=$false;remoteJobsAllowed=$false;disableIpv6=$false} | ConvertTo-Json)
            }
            $mock.TraceCount++
            $verdict = if ($mock.Unknown) { 'UNKNOWN' } elseif ('8443' -in $Arguments -or $mock.Wide) { 'ALLOWED' } else { 'DENIED' }
            return "trace output varied`nFinal disposition: `e[32m$verdict`e[0m`r`n"
        }
        'down' { $mock.Actions += 'down' }
        'up' {
            if ('--disable-client-routes' -notin $Arguments -or '--disable-dns' -notin $Arguments) { throw 'Dropped restrictions' }
            $mock.Block = '--block-inbound=true' -in $Arguments
            $mock.Actions += "up:$($mock.Block)"
        }
        default { throw 'Unexpected CLI invocation' }
    }
}

function Assert-Case([string]$Name, [hashtable]$Options, [bool]$Success, [string]$Actions) {
    $ok = $false
    try { $null = & $run -ConfigPath $PSCommandPath @Options -WarningAction SilentlyContinue; $ok = $true }
    catch { if ($Success) { throw } }
    if ($ok -ne $Success -or ($mock.Actions -join ',') -ne $Actions) { throw "Failed $Name" }
    Write-Output "PASS $Name"
}
$mock = @{Block=$true;Actions=@();TraceCount=0}
$apply = @{Apply=$true;PolicyConfirmed=$true}
Assert-Case 'blocked status' @{} $false ''
Assert-Case 'no policy confirmation' @{Apply=$true} $false ''
$mock.BadAddress=$true
Assert-Case 'unknown device' $apply $false ''
$mock.BadAddress=$false
Assert-Case 'explicit reconnect' $apply $true 'down,up:False'
if ($mock.TraceCount -ne 6) { throw 'Expected 3 checks per IP family' }
$mock.Actions=@()
Assert-Case 'status validates ANSI output' @{} $true ''
Assert-Case 'already configured' $apply $true ''
$mock.Unknown=$true
Assert-Case 'unrecognized trace' @{} $false ''
$mock.Unknown=$false
$mock.Block=$true
$mock.Wide=$true
Assert-Case 'rollback on broad rule' $apply $false 'down,up:False,down,up:True'
if (!$mock.Block) { throw 'Restore failed' }
