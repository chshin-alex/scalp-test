#Requires -Version 7
#Requires -RunAsAdministrator
param([switch]$First,[switch]$History)
$ErrorActionPreference='Stop'
$env:NODE_OPTIONS=$null
$env:NODE_PATH=$null
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$node=Join-Path $root 'runtime\node.exe'
$script=Join-Path $PSScriptRoot 'admin.cjs'
function Read-StaffList {
  $out=& $node $script list
  if($LASTEXITCODE){throw '계정 목록을 읽을 수 없습니다.'}
  $out|ConvertFrom-Json
}
function Invoke-StaffChange($payload) {
  $proc=[System.Diagnostics.Process]::new()
  $start=$proc.StartInfo
  $start.FileName=$node
  $start.ArgumentList.Add($script)
  $start.ArgumentList.Add('update')
  $start.UseShellExecute=$false
  $start.CreateNoWindow=$true
  $start.RedirectStandardInput=$true
  $start.RedirectStandardOutput=$true
  $start.StandardInputEncoding=[Text.UTF8Encoding]::new($false)
  $start.StandardOutputEncoding=[Text.UTF8Encoding]::new($false)
  try{
    [void]$proc.Start()
    $proc.StandardInput.Write(($payload|ConvertTo-Json -Compress))
    $proc.StandardInput.Close()
    $out=$proc.StandardOutput.ReadToEnd()|ConvertFrom-Json
    $proc.WaitForExit()
    if($proc.ExitCode -ne 0 -or !$out.success){throw $out.error}
  }finally{$proc.Dispose()}
}
function Show-History {
  $d=Read-Host '확인할 날짜를 입력하세요 (예 2026-12-22). 오늘은 Enter'
  if(!$d){$d=[TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([datetime]::UtcNow,'Korea Standard Time').ToString('yyyy-MM-dd')}
  if($d -notmatch '^\d{4}-\d{2}-\d{2}$'){throw '날짜 형식을 확인하세요.'}
  $out=& $node $script events $d
  if($LASTEXITCODE){throw '기록을 읽을 수 없습니다.'}
  $labels=@{login='로그인';logout='로그아웃';photo='사진 전송';list='목록';case='상세 조회';upload='사진 등록';open='원장 열람';confirm='진단 확정';handoff='상담 인계'}
  $events=@($out|ConvertFrom-Json)
  Write-Host "$d 한국 시간 · 사진 전송은 서버가 해당 기기에 사진을 제공한 기록입니다."
  $events|ForEach-Object{
    [pscustomobject]@{'시간'=$_.time;'계정'=$_.staff;'처리'=$labels[$_.action];'접수번호'=$(if($_.ticket){$_.ticket.Substring(0,8).ToUpperInvariant()});'사진'=$_.photo;'접속 주소'=$_.device}
  }|Format-Table -Wrap
  Write-Host "총 $($events.Count)건"
}
function Initialize-StaffAccount {
  $people=@(Read-StaffList)
  if(!$people.Count){throw '상담용 PC를 등록한 뒤 실행하세요.'}
  $people|Select-Object @{n='아이디';e={$_.id}},@{n='등록 PC';e={$_.device}},@{n='이름';e={$_.name}},@{n='상태';e={if($_.active){'사용 중'}elseif($_.name){'중지'}else{'미배정'}}}|Format-Table
  if($First){$id='staff01'}else{$id=Read-Host '관리할 상담실 아이디를 입력하세요. Enter만 누르면 종료됩니다'}
  if(!$id){return}
  $person=$people|Where-Object {$_.id -eq $id}
  if(!$person){throw '등록된 상담실 아이디를 확인하세요.'}
  $action='activate'
  $name=$person.name
  if($First -and $name){return}
  if($name){
    $answer=Read-Host "$id $name  |  본인 비밀번호 재설정은 1, 계정 사용 중지는 2, 취소는 Enter"
    if($answer -eq '2'){
      if((Read-Host '이 계정의 접속을 중지하려면 아이디를 다시 입력하세요') -eq $id){Invoke-StaffChange @{action='disable';id=$id};Write-Host '사용을 중지했습니다.'}
      return
    }
    if($answer -ne '1'){return}
    $action='reset'
  }else{
    Write-Host "이 PC의 상담실 개인 아이디는 $id 입니다." -ForegroundColor Green
    Write-Host '직원 본인의 이름 또는 병원에서 구분할 수 있는 직원명을 입력하세요. 환자 이름은 입력하지 마세요.'
    while($true){
      $name=(Read-Host '직원 이름 (2~32자, Enter만 누르면 취소)').Trim().Normalize()
      if(!$name){return}
      $existing=$people|Where-Object {$_.name -ceq $name}
      if(!$existing){break}
      Write-Host "이미 등록된 이름입니다. 기존 아이디는 $($existing.id)입니다. 같은 직원이면 Enter로 종료하고 기존 아이디를 사용하세요." -ForegroundColor Yellow
    }
  }
  while($true){
    Write-Host '상담실 직원 본인이 6~100자 비밀번호를 정하세요. 15자 이상을 권장합니다. 아이디는 넣지 마세요. 채팅에 보내지 마세요.'
    $one=Read-Host '새 비밀번호' -AsSecureString
    $two=Read-Host '비밀번호 다시 입력' -AsSecureString
    try{
      $p1=[Net.NetworkCredential]::new('',$one).Password
      $p2=[Net.NetworkCredential]::new('',$two).Password
      if($p1 -cne $p2){
        Write-Host '두 비밀번호가 다릅니다. 다시 입력하세요.' -ForegroundColor Yellow
        continue
      }
      if($p1.Length -lt 6 -or $p1.Length -gt 100 -or $p1 -match $id -or [string]::IsNullOrWhiteSpace($p1)){
        Write-Host '아이디를 포함하지 않는 6~100자 비밀번호를 입력하세요.' -ForegroundColor Yellow
        continue
      }
      Invoke-StaffChange @{id=$id;action=$action;name=$name;password=$p1}
      Write-Host "설정 완료 · $id 계정으로 상담실에 로그인하세요." -ForegroundColor Green
      return
    }finally{$one.Dispose();$two.Dispose();$p1=$p2=$null}
  }
}
try{
  Write-Host '르샤인 두피센터   |   서버 관리자' -ForegroundColor Cyan
  if($History){Show-History}else{Initialize-StaffAccount}
  if(!$First){[void](Read-Host '닫으려면 Enter')}
}catch{Write-Host $_.Exception.Message -ForegroundColor Yellow;[void](Read-Host '닫으려면 Enter');exit 1}
