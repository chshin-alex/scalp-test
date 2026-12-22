#Requires -Version 7
#Requires -RunAsAdministrator
[CmdletBinding(SupportsShouldProcess,PositionalBinding=$false)]
param(
    [Parameter(Mandatory)][ValidateSet('Doctor','Counselor')][string]$Role,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9.-]+$')][string]$Peer,
    [switch]$PolicyConfirmed
)
# Explicit enrollment only. The NetBird group and owner must be verified by the operator.
$ErrorActionPreference='Stop'
$dir=Join-Path $env:ProgramFiles 'LeshineScalpCRM'
$config=Join-Path $dir 'netbird.json'
$nb=Join-Path $env:ProgramFiles 'NetBird\netbird.exe'
$task='LeshineScalpCRM'
$node=Join-Path $env:ProgramFiles 'nodejs\node.exe'
foreach($path in $dir,$config,$node,$nb,"$dir\clinic-install.txt"){
    if((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw '설치 경로를 확인하세요.'}
}
if([IO.File]::ReadAllText("$dir\clinic-install.txt") -ne 'scalp-test-portable-v1'){throw '대상 설치를 확인하세요.'}
$t=Get-ScheduledTask -TaskName $task -TaskPath '\'
if($t.State -ne 'Running' -or @($t.Actions).Count -ne 1 -or $t.Actions.WorkingDirectory -ne $dir -or
    $t.Actions.Execute -ne $node -or $t.Actions.Arguments -ne 'start-network.cjs service'){throw '실행 중인 서버를 확인하세요.'}
$original=[IO.File]::ReadAllBytes($config)
$cfg=[Text.Encoding]::UTF8.GetString($original).TrimStart([char]0xFEFF)|ConvertFrom-Json -AsHashtable
if($cfg.localOnly -or !$cfg.ipv4 -or !$cfg.ip -or !$cfg.name){throw '서버의 전용망과 HTTPS를 먼저 구성하세요.'}
function Get-ApprovedPeer {
    $state=& $nb status --json|ConvertFrom-Json
    if($LASTEXITCODE -or $state.daemonStatus -ne 'Connected' -or ($state.netbirdIp -split '/')[0] -ne $cfg.ipv4 -or
        ($state.netbirdIpv6 -split '/')[0] -ne $cfg.ip){throw '전용망 서버 주소가 다릅니다.'}
    $devices=@($state.peers.details|Where-Object {$_.fqdn -eq $Peer})
    if($devices.Count -ne 1 -or !$devices[0].publicKey -or !$devices[0].netbirdIpv6 -or !$devices[0].netbirdIp){throw '기기 이름, 소유자와 그룹을 확인하세요.'}
    return $devices[0]
}
function Save-File([byte[]]$data){
    $stage=Join-Path $dir ([guid]::NewGuid().ToString()+'.tmp')
    [IO.File]::WriteAllBytes($stage,$data)
    [IO.File]::Move($stage,$config,$true)
}
function Restart-Clinic {
    Stop-ScheduledTask -TaskName $task -TaskPath '\'
    for($i=0;$i -lt 30;$i++){
        Start-Sleep -Milliseconds 400
        if((Get-ScheduledTask -TaskName $task -TaskPath '\').State -eq 'Ready'){break}
    }
    if($i -ge 30){throw '작업 종료를 확인할 수 없습니다.'}
    Start-ScheduledTask -TaskName $task -TaskPath '\'
    for($i=0;$i -lt 25;$i++){
        Start-Sleep -Seconds 1
        try{
            $r=Invoke-RestMethod 'http://127.0.0.1:19482/healthz' -NoProxy -TimeoutSec 2
            if($r.service -eq 'leshine-crm' -and $r.ready){return}
        }catch{continue}
    }
    throw '서버를 재시작하지 못했습니다.'
}
$device=Get-ApprovedPeer
$ip=([ipaddress]($device.netbirdIpv6 -split '/')[0]).ToString()
$ip4=([ipaddress]($device.netbirdIp -split '/')[0]).ToString()
if($ip -in $cfg.clients -or $ip4 -in $cfg.aliases4.ip4 -or $Peer -in $cfg.staffSlots.device){throw '이미 등록된 기기입니다.'}
$cfg.clients=@($cfg.clients)+@($ip)
$cfg.aliases4=@($cfg.aliases4|Where-Object {$_})+@(@{ip=$ip;ip4=$ip4})
if($Role -eq 'Doctor'){
    $cfg.doctorClients=@($cfg.doctorClients|Where-Object {$_})+@($ip)
}else{
    $ids=@(1..10|ForEach-Object {'staff{0:00}' -f $_}|Where-Object {$_ -notin $cfg.staffSlots.id})
    if(!$ids.Count){throw '상담실 계정 10개가 모두 배정되었습니다.'}
    $cfg.staffSlots=@($cfg.staffSlots)+@(@{address=$ip;id=$ids[0];device=$Peer})
}
if(!$PolicyConfirmed){throw '관리자 화면에서 소유자와 두피 진단용 8443 단방향 규칙을 확인한 뒤 -PolicyConfirmed 옵션을 지정하세요.'}
if(!$PSCmdlet.ShouldProcess("$Peer $Role $ip4 $ip",'서버 기기 등록 및 재시작')){return}
$again=Get-ApprovedPeer
if($again.publicKey -cne $device.publicKey -or $again.netbirdIp -ne $device.netbirdIp -or $again.netbirdIpv6 -ne $device.netbirdIpv6 -or
   ![Linq.Enumerable]::SequenceEqual($original,[IO.File]::ReadAllBytes($config))){throw '기기나 설정이 변경됐습니다.'}
$next=[Text.Encoding]::UTF8.GetBytes(($cfg|ConvertTo-Json -Depth 6))
Save-File $next
try{
    & "$PSScriptRoot\NetBird-Access.ps1" -ConfigPath $config
    Restart-Clinic
    & "$PSScriptRoot\NetBird-Access.ps1" -ConfigPath $config
}catch{
    if([Linq.Enumerable]::SequenceEqual($next,[IO.File]::ReadAllBytes($config))){Save-File $original;Restart-Clinic}
    throw
}
if($Role -eq 'Counselor'){Write-Host "배정할 상담 계정 $($ids[0])"; & "$dir\manage.ps1"}
else{Write-Host '원장님 기기 등록 완료. 기존 원장님 계정으로 접속하세요.'}
