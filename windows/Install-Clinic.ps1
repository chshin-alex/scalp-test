#Requires -Version 7
#Requires -RunAsAdministrator
[CmdletBinding()]
param([switch]$StartAtBoot,[switch]$RenewCertificates)
$ErrorActionPreference='Stop'
$env:NODE_OPTIONS=$null
$env:NODE_PATH=$null
$source=Split-Path -Parent $PSScriptRoot
$pf=[Environment]::GetFolderPath('ProgramFiles')
$root=Join-Path $pf 'LeshineScalpCRM'
$node=Join-Path $pf 'nodejs\node.exe'
$npm=Join-Path $pf 'nodejs\node_modules\npm\bin\npm-cli.js'
$taskName='LeshineScalpCRM'
$marker=Join-Path $root 'clinic-install.txt'
$identity='scalp-test-portable-v1'
$issuer=Join-Path $root 'lancert.exe'
$certHome=Join-Path $root 'certs\lancert'
function Assert-RegularPath([string]$target){
    if((Get-Item -Force -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint){throw "연결된 파일 또는 폴더는 사용할 수 없습니다. $target"}
}
function Protect-ClinicFolder([string]$folder,[ValidateSet('ReadAndExecute','Modify')][string]$access){
    Assert-RegularPath $folder
    $security=[Security.AccessControl.DirectorySecurity]::new()
    $security.SetAccessRuleProtection($true,$false)
    $rights=@{'S-1-5-18'='FullControl';'S-1-5-32-544'='FullControl';'S-1-5-19'=$access}
    foreach($sid in $rights.Keys){
        $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
          [Security.Principal.SecurityIdentifier]::new($sid),$rights[$sid],'ContainerInherit, ObjectInherit','None','Allow'))
    }
    Set-Acl -LiteralPath $folder -AclObject $security
}
function Install-ClinicFiles {
    Assert-RegularPath $npm
    $files=@('package.json','package-lock.json','server.cjs','start-network.cjs','init.cjs','admin.cjs','manage.ps1',
             'index.html','doctor.html','mobile-settings.html','styles.css','app.js','reference-model.js','scalp-classifier.js',
             'review\manifest.webmanifest','review\review.css','assets\crm-192.png','assets\crm-512.png',
             'assets\healthy-comparison.jpg','assets\severe-comparison.jpg')
    foreach($subdir in @('','review')){
        $folder=if($subdir){Join-Path $source $subdir}else{$source}
        Assert-RegularPath $folder
        foreach($file in Get-ChildItem -LiteralPath $folder -File){
            if(($file.Extension -eq '.cjs' -or ($subdir -and $file.Extension -in '.js','.css')) -and
                $file.Name -notmatch '(^|[._-])(test[s]?|qa|check|spec|smoke)([._-]|$)'){
                $files+=[IO.Path]::GetRelativePath($source,$file.FullName)
            }
        }
    }
    Assert-RegularPath "$source\assets"
    foreach($stage in '0','1','1-plus','2','2-plus','3','3-plus','4','4-plus'){
        $files+=@("assets\stage-$stage.jpg","assets\reference-$stage.jpg")
    }
    $files=@($files | Sort-Object -Unique)
    foreach($f in $files){Assert-RegularPath (Join-Path $source $f)}
    New-Item -ItemType Directory -Path $root | Out-Null
    Protect-ClinicFolder $root ReadAndExecute
    New-Item -ItemType Directory -Path "$root\assets","$root\review","$root\private","$root\certs" | Out-Null
    Protect-ClinicFolder "$root\private" Modify
    foreach($f in $files){[IO.File]::Copy((Join-Path $source $f),(Join-Path $root $f),$false)}
    Push-Location -LiteralPath $root
    try{
        & $node $npm ci --omit=dev --ignore-scripts --no-audit --no-fund
        if($LASTEXITCODE){throw '잠금 파일에 지정된 운영 의존성을 설치하지 못했습니다.'}
        & $node -e "require('node:sqlite'); require('web-push')"
        if($LASTEXITCODE){throw 'Node.js 및 모듈 설치 상태를 확인하세요.'}
        # Equivalent to npm run init. Do not pipe output or store credentials in logs.
        & $node init.cjs
        if($LASTEXITCODE){throw '초기 계정과 설정 생성이 완료되지 않았습니다.'}
        foreach($f in 'netbird.json','private\accounts.json'){Assert-RegularPath (Join-Path $root $f)}
        [IO.File]::WriteAllText($marker,$identity)
    }finally{Pop-Location}
}
function Get-ClinicTask([string]$name,[string]$exe,[string]$arguments){
    $tasks=@(Get-ScheduledTask -TaskPath '\'|Where-Object TaskName -eq $name)
    if(!$tasks.Count){return}
    $t=$tasks[0]
    if(@($t.Actions).Count -ne 1 -or $t.Actions.Execute -ne $exe -or $t.Actions.Arguments -ne $arguments -or
       $t.Actions.WorkingDirectory -ne $root -or $t.Principal.UserId -notin 'S-1-5-19','LOCAL SERVICE','NT AUTHORITY\LOCAL SERVICE','LocalService'){
        throw "다른 예약 작업과 이름이 겹칩니다. $name"
    }
    return $t
}
Assert-RegularPath $node
$ok=& $node -p "Number(process.versions.node.split('.')[0])>22 || (process.versions.node.split('.')[0]==='22' && Number(process.versions.node.split('.')[1])>=13)"
if($LASTEXITCODE -or $ok -ne 'true'){throw 'Node.js 22.13 이상이 필요합니다.'}
if(!(Test-Path -LiteralPath $root)){
    if(Get-ScheduledTask -TaskPath '\'|Where-Object TaskName -in @($taskName,"$taskName-HTTPS")){throw '기존 예약 작업이 있습니다. 설치를 중단합니다.'}
    Install-ClinicFiles
}else{
    Assert-RegularPath $root
    Assert-RegularPath $marker
    if([IO.File]::ReadAllText($marker) -ne $identity){throw '다른 설치 폴더입니다. 기존 파일을 변경하지 않습니다.'}
    Write-Host '설치된 코드를 유지하고 요청한 작업만 확인합니다.'
}
foreach($f in 'start-network.cjs','private','private\accounts.json','netbird.json','certs'){Assert-RegularPath (Join-Path $root $f)}
$principal=New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
if($StartAtBoot){
    $arg='start-network.cjs service'
    $task=Get-ClinicTask $taskName $node $arg
    if(!$task -or $task.State -ne 'Running'){
        $listeners=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if($listeners.Port -contains 19482 -or $listeners.Port -contains 8443){throw '포트가 이미 사용 중입니다. 다른 서버를 자동으로 중단하지 않습니다.'}
        if(!$task){
            $action=New-ScheduledTaskAction -Execute $node -Argument $arg -WorkingDirectory $root
            $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
            Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Principal $principal -Action $action -Settings $settings -Trigger (New-ScheduledTaskTrigger -AtStartup) | Out-Null
        }
        Start-ScheduledTask -TaskPath '\' -TaskName $taskName
    }
    $ready=$false
    for($i=0;$i -lt 20;$i++){
        Start-Sleep -Milliseconds 600
        try{
            $health=Invoke-RestMethod -Uri 'http://127.0.0.1:19482/healthz' -NoProxy -MaximumRedirection 0 -TimeoutSec 2
            if($health.ready -and $health.service -eq 'leshine-crm' -and (Get-ScheduledTask -TaskName $taskName -TaskPath '\').State -eq 'Running'){$ready=$true;break}
        }catch{continue}
    }
    if(!$ready){throw '로컬 응답을 확인하지 못했습니다. 작업 스케줄러에서 실행 결과를 확인하세요.'}
    Write-Host '로컬 서버 응답 정상. 원격 기기에서 접속을 별도로 확인하세요.'
}
if($RenewCertificates){
    Assert-RegularPath $issuer
    $dns=(Get-Content -LiteralPath "$root\netbird.json" -Raw|ConvertFrom-Json).name
    if($dns -notmatch '^[a-z0-9-]+\.lancert\.dev$'){throw '기존 Lancert 주소를 확인하세요.'}
    foreach($p in @($certHome,"$certHome\certs","$certHome\certs\$dns","$certHome\certs\$dns\fullchain.pem","$certHome\certs\$dns\privkey.pem")){Assert-RegularPath $p}
    $arg='--config-dir "'+$certHome+'" renew'
    if(!(Get-ClinicTask "$taskName-HTTPS" $issuer $arg)){
        Protect-ClinicFolder $certHome Modify
        $action=New-ScheduledTaskAction -Execute $issuer -Argument $arg -WorkingDirectory $root
        $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew -StartWhenAvailable
        Register-ScheduledTask -TaskName "$taskName-HTTPS" -TaskPath '\' -Action $action -Principal $principal -Trigger (New-ScheduledTaskTrigger -Daily -At '04:30') -Settings $settings | Out-Null
    }
    Write-Host '매일 04시 30분에 기존 인증서 갱신을 확인하도록 등록했습니다.'
}
Write-Host "설치 위치 $root"
