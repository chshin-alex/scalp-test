#Requires -Version 7
# Status only by default. Apply only on a dedicated NetBird server after verifying the dashboard ACL.
[CmdletBinding(SupportsShouldProcess, PositionalBinding=$false)]
param(
    [Parameter(Mandatory)][string]$ConfigPath,
    [switch]$Apply,
    [switch]$PolicyConfirmed
)
$ErrorActionPreference = 'Stop'
$nb = Join-Path $env:ProgramFiles 'NetBird\netbird.exe'
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'

# Keep CLI output (including private daemon configuration) out of the terminal and logs.
function Invoke-ClinicTool([string]$Exe, [string[]]$Arguments) {
    $info = [Diagnostics.ProcessStartInfo]::new($Exe)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.RedirectStandardInput = $true
    foreach ($value in $Arguments) { $info.ArgumentList.Add($value) }
    $p = [Diagnostics.Process]::Start($info)
    try {
        $p.StandardInput.Close()
        $output = $p.StandardOutput.ReadToEndAsync()
        $errors = $p.StandardError.ReadToEndAsync()
        if (!$p.WaitForExit(45000)) { $p.Kill(); throw '네트워크 점검 명령의 응답 시간이 초과됐습니다.' }
        if ($p.ExitCode) { throw "네트워크 점검 명령이 실패했습니다. 종료 코드 $($p.ExitCode)" }
        return $output.GetAwaiter().GetResult()
    } finally { $p.Dispose() }
}

function Read-ClinicJson([string]$Raw) {
    try { return ($Raw | ConvertFrom-Json -ErrorAction Stop) }
    catch { throw '설정 또는 응답의 JSON 형식을 확인하세요.' }
}

function Get-ClinicBlock {
    $f = Read-ClinicJson (Invoke-ClinicTool $nb @('debug','config'))
    foreach ($key in 'disableClientRoutes','disableServerRoutes','disableDns') {
        if ($f.$key -isnot [bool] -or !$f.$key) { throw "서버의 전용망 제한 설정을 확인하세요. $key" }
    }
    foreach ($key in 'serverSSHAllowed','serverVNCAllowed','remoteJobsAllowed','disableIpv6') {
        if ($f.$key -isnot [bool] -or $f.$key) { throw "서버의 전용망 제한 설정을 확인하세요. $key" }
    }
    if ($f.blockInbound -isnot [bool]) { throw 'NetBird 수신 차단 설정을 확인할 수 없습니다.' }
    return $f.blockInbound
}

function Get-ClinicTraceResult([string]$Text) {
    $plain = $Text -replace '\x1b\[[0-9;]*m',''
    $result = [regex]::Matches($plain,'(?im)^\s*Final disposition:\s*(ALLOWED|ACCEPTED|DELIVERED|PERMITTED|DENIED)\s*$')
    if ($result.Count -ne 1) { throw 'NetBird 방화벽 검사 결과를 판독할 수 없습니다.' }
    return $result[0].Groups[1].Value -ne 'DENIED'
}

function Assert-ClinicPath([string]$From, [string]$To) {
    foreach ($port in 8443,8444,19482) {
        $raw = Invoke-ClinicTool $nb @('debug','trace','in',$From,$To,'-p','tcp','--sport','57922','--dport',"$port",'--syn')
        if ((Get-ClinicTraceResult $raw) -ne ($port -eq 8443)) {
            throw "NetBird 접근 규칙을 확인하세요. TCP $port 검사 실패"
        }
    }
}

function Assert-ClinicPeers([switch]$Wait, [switch]$VerifyRules) {
    for ($i=0; $i -le 25; $i++) {
        $st = Read-ClinicJson (Invoke-ClinicTool $nb @('status','--json'))
        $peers = @($st.peers.details | Where-Object { $_ })
        if ($st.daemonStatus -eq 'Connected' -and $peers.Count -ge $cfg.clients.Count) { break }
        if (!$Wait -or $i -eq 25) { throw 'NetBird 연결과 승인된 기기 목록을 확인하세요.' }
        Start-Sleep -Seconds 1
    }
    if ($peers.Count -ne $cfg.clients.Count -or ($st.netbirdIpv6 -split '/')[0] -ne $cfg.ip -or
        ($cfg.ipv4 -and ($st.netbirdIp -split '/')[0] -ne $cfg.ipv4)) { throw '서버 또는 승인 기기 수가 다릅니다.' }
    foreach ($ip in $cfg.clients) {
        $peer = @($peers | Where-Object { ($_.netbirdIpv6 -split '/')[0] -eq $ip })
        if ($peer.Count -ne 1 -or !$peer[0].publicKey) { throw '승인된 기기를 식별할 수 없습니다.' }
        if ($identities.ContainsKey($ip) -and $identities[$ip] -cne $peer[0].publicKey) { throw '기기가 변경됐습니다.' }
        $identities[$ip] = $peer[0].publicKey
        if ($VerifyRules) { Assert-ClinicPath $ip $cfg.ip }
        if ($aliases.ContainsKey($ip)) {
            if (($peer[0].netbirdIp -split '/')[0] -ne $aliases[$ip]) { throw '승인된 기기의 IPv4가 다릅니다.' }
            if ($VerifyRules) { Assert-ClinicPath $aliases[$ip] $cfg.ipv4 }
        }
    }
}

function Assert-ClinicHealth {
    $targets = @($cfg.ip)
    if ($cfg.ipv4) { $targets += $cfg.ipv4 }
    foreach ($addr in $targets) {
        $domain = $cfg.name
        if ($addr -eq $cfg.ipv4) { $domain = "go.$domain" } else { $addr = "[$addr]" }
        $body = Invoke-ClinicTool $curl @('--disable','--silent','--fail','--noproxy','*','--max-time','7',
            '--retry','3','--retry-connrefused','--resolve',"$($domain):8443:$addr","https://$($domain):8443/healthz")
        $health = Read-ClinicJson $body
        if ($health.service -ne 'leshine-crm' -or $health.ready -ne $true) { throw 'HTTPS 서버 응답을 확인하세요.' }
    }
}

function Connect-ClinicProfile([bool]$Block) {
    # A connected profile can return success from "up" before processing its flags.
    $null = Invoke-ClinicTool $nb @('down')
    $null = Invoke-ClinicTool $nb @('up',('--block-inbound='+$Block.ToString().ToLowerInvariant()),
        '--disable-client-routes','--disable-server-routes','--disable-dns',
        '--allow-server-ssh=false','--allow-server-vnc=false','--allow-remote-jobs=false')
    if ((Get-ClinicBlock) -ne $Block) { throw 'NetBird 수신 차단 설정이 반영되지 않았습니다.' }
}

function Assert-ClinicAccess {
    Assert-ClinicPeers -Wait -VerifyRules
    Assert-ClinicHealth
    if (Get-ClinicBlock) { throw 'NetBird 전체 수신 차단이 켜져 있습니다.' }
    if ((Get-FileHash -LiteralPath $ConfigPath).Hash -ne $originalHash) { throw '점검 도중 설정이 변경됐습니다.' }
}

function Test-ClinicAddress([string]$Address, [bool]$IPv4) {
    $ip = $null
    if (![ipaddress]::TryParse($Address,[ref]$ip) -or $ip.ToString() -cne $Address) { return $false }
    $bytes = $ip.GetAddressBytes()
    if ($IPv4) { return $bytes.Length -eq 4 -and $bytes[0] -eq 100 -and $bytes[1] -in 64..127 }
    return $bytes.Length -eq 16 -and $bytes[0] -eq 253 -and !$ip.ScopeId
}

if ($Apply -and !$PolicyConfirmed) { throw '먼저 관리자 화면의 단방향 TCP 8443 전용 정책과 전체 허용 정책 해제를 확인하세요.' }
$originalHash = (Get-FileHash -LiteralPath $ConfigPath).Hash
$cfg = Read-ClinicJson (Get-Content -LiteralPath $ConfigPath -Raw -Encoding utf8)
if ($cfg.name -cnotmatch '\A[a-z0-9-]+(?:\.[a-z0-9-]+)+\z' -or !(Test-ClinicAddress $cfg.ip $false) -or
    ($cfg.ipv4 -and !(Test-ClinicAddress $cfg.ipv4 $true)) -or $cfg.clients -isnot [array] -or
    !$cfg.clients.Count -or ($cfg.clients | Sort-Object -Unique | Measure-Object).Count -ne $cfg.clients.Count) {
    throw '서버의 전용망 설정과 기기 목록을 확인하세요.'
}
$identities = @{}
$aliases = @{}
foreach ($ip in $cfg.clients) {
    if (!(Test-ClinicAddress $ip $false) -or $ip -eq $cfg.ip) { throw '승인된 기기의 IPv6를 확인하세요.' }
}
foreach ($item in $cfg.aliases4) {
    if (!$cfg.ipv4 -or $item.ip -notin $cfg.clients -or !(Test-ClinicAddress $item.ip4 $true) -or
        $item.ip4 -eq $cfg.ipv4 -or $aliases.ContainsKey($item.ip) -or $aliases.ContainsValue($item.ip4)) {
        throw '승인된 기기의 IPv4 연결 정보를 확인하세요.'
    }
    $aliases[$item.ip] = $item.ip4
}
if (Get-ClinicBlock) {
    if (!$Apply) { throw 'NetBird 전체 수신 차단이 켜져 있어 서버 자체 검사에 성공해도 다른 기기는 연결할 수 없습니다.' }
    Assert-ClinicPeers
    Assert-ClinicHealth
    if (!$PSCmdlet.ShouldProcess('NetBird','기존 승인 정책에 따라 수신하도록 서버 전용망을 재연결')) { return }
    if ((Get-FileHash -LiteralPath $ConfigPath).Hash -ne $originalHash -or !(Get-ClinicBlock)) { throw '설정이 변경됐습니다.' }
    try {
        Connect-ClinicProfile $false
        Assert-ClinicAccess
    } catch {
        $failure = $_
        try { Connect-ClinicProfile $true }
        catch {
            try { $null = Invoke-ClinicTool $nb @('down') }
            catch { throw '차단 복구와 연결 중단에 실패했습니다. 서버의 NetBird를 직접 확인하세요.' }
            throw '차단 복구를 확인할 수 없어 NetBird 연결을 중단했습니다. 재연결 전에 차단 설정을 확인하세요.'
        }
        Write-Warning '이전 전체 수신 차단 설정을 복원했습니다.'
        throw $failure
    }
} else { Assert-ClinicAccess }
Write-Output "전용망 기기 $($identities.Count)대 규칙 검사 통과. TCP 8443 허용, 8444 및 19482 차단. 서버 자체 HTTPS 응답 정상."
Write-Output '각 기기의 브라우저에서도 로그인 화면을 확인하세요.'
