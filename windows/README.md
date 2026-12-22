# Windows 서버 설치

이 도구는 새 서버를 구성할 때 사용합니다. 기존 병원 서버의 데이터 이전이나 업데이트 기능은 제공하지 않습니다. 실행 중인 기존 서버와 같은 PC에서 동시에 시작하면 포트가 충돌합니다.

## 1. 설치 준비

- Windows의 64비트 PowerShell 7 관리자 창을 사용합니다. Node.js 22.13 이상과 npm을 전체 사용자용 기본 위치인 `%ProgramFiles%\nodejs`에 설치합니다.
- 검토한 저장소의 루트에서 다음 명령을 실행합니다. npm이 잠금 파일에 명시된 운영 패키지를 내려받을 수 있어야 합니다. 계정 발급 전에 터미널 녹화, 출력 리디렉션과 화면 공유를 끕니다.

```powershell
.\windows\Install-Clinic.ps1
```

설치 위치는 `%ProgramFiles%\LeshineScalpCRM`입니다. 서버 코드를 복사하고 설치 폴더에서 `npm ci --omit=dev --ignore-scripts`와 `node init.cjs`를 실행합니다. 초기 비밀번호는 표시될 때 비밀번호 관리 도구에 보관하세요. 설치 폴더에는 관리자 및 SYSTEM이 모든 권한을 가지며 LOCAL SERVICE에는 읽기와 실행 권한을 부여합니다. 데이터가 있는 `private`에는 LOCAL SERVICE에 수정 권한도 부여합니다.

같은 명령을 다시 실행하면 설치된 파일과 계정은 유지되고 지정한 작업만 점검합니다. 초기화 중 오류로 설치 표식이 없는 폴더는 덮어쓰지 않습니다. 설치 도중 중단됐다면 기존 파일의 상태부터 확인하세요.

## 2. 서버 자동 시작 선택

설치 폴더의 `netbird.json`과 계정 설정을 확인합니다. 원격 연결은 저장소 루트의 안내에 따라 병원 전용망, 허용 기기와 HTTPS 인증서를 준비한 뒤 사용하세요. 설치 도구는 VPN 접근 정책이나 방화벽을 변경하지 않습니다.

```powershell
.\windows\Install-Clinic.ps1 -StartAtBoot
```

작업 스케줄러의 `LeshineScalpCRM` 작업이 LOCAL SERVICE로 `node start-network.cjs service`를 실행합니다. 최초 등록 직후에도 서버를 시작합니다. 설치 도구는 로컬 서버의 응답만 검사합니다. 승인한 원격 기기에서도 NetBird 연결 후 원장님 화면이 열리는지 확인합니다. 서버가 절전 상태가 되면 원격 연결이 끊길 수 있습니다.

## 3. 기존 Lancert 인증서의 자동 갱신 선택

이미 Lancert로 인증서를 발급한 경우에만 사용합니다. 설치 폴더에 신뢰할 수 있는 공식 `lancert.exe`와 기존 Lancert 설정 디렉터리를 다음 구조로 준비합니다. 갱신에 필요한 기존 계정 설정과 인증 정보도 이 디렉터리에 있어야 합니다.

```text
LeshineScalpCRM\
  lancert.exe
  certs\lancert\
    certs\<설정된 호스트 이름>\fullchain.pem
    certs\<설정된 호스트 이름>\privkey.pem
```

```powershell
.\windows\Install-Clinic.ps1 -RenewCertificates
```

LOCAL SERVICE가 `certs\lancert`를 수정할 수 있도록 설정하고 매일 오전 4시 30분에 `LeshineScalpCRM-HTTPS` 작업으로 `renew`를 실행합니다. 이 명령은 신규 인증서를 발급하거나 약관을 수락하지 않습니다. 다음 날 작업의 실행 결과와 실제 인증서 만료일을 확인하세요. 예약 작업의 성공만으로 원격 기기의 접속 여부를 판단할 수 없습니다.

## 원장님 아이폰과 상담실 PC

1. 서버에는 NetBird를 설치하고 병원의 전용 프로필로 로그인합니다. 승인된 기기 그룹에서 서버 그룹의 TCP 8443으로만 접속하도록 단방향 정책을 지정하고 다른 전체 허용 규칙을 끕니다. 서버의 DNS 관리와 다른 기기 경로 사용·제공, 원격 SSH·VNC·작업은 꺼 둡니다. 만료, 전원과 부팅 후 연결 상태도 확인합니다.
2. 원장님이 아이폰에 NetBird를 설치하고 본인 초대를 수락한 뒤 VPN을 연결합니다. 관리자가 소유자와 기기명을 대조하고 승인한 기기만 해당 그룹에 추가합니다.
3. [설정 예시](netbird.example.json)의 주소를 서버와 아이폰에 배정된 실제 NetBird 주소로 바꿔 설치 폴더의 `netbird.json`에 기록합니다. `ip`와 `ipv4`는 서버 주소입니다. `clients`는 허용한 IPv6 목록이고 `aliases4`는 각 기기의 IPv6와 IPv4를 연결합니다. 원장님 기기 IPv6는 `doctorClients`에도 등록합니다. `staffSlots`에는 상담실 기기만 넣습니다. 모든 주소는 접두사 길이를 빼고 기록합니다. 다른 기기로 대체할 때는 폐기 기기를 모든 목록에서 제거하세요.
4. Lancert에 등록한 도메인을 `name`에 입력하고 위 구조로 인증서를 배치합니다. 기본 주소와 `go.`로 시작하는 보조 주소 양쪽에 유효한 인증서가 필요합니다. 이 서비스는 NetBird의 `wt0` 인터페이스에서만 원격 요청을 받습니다.
5. NetBird의 DNS Zones에서 기본 도메인에 대해 승인된 기기 그룹에만 DNS 영역을 배포합니다. 기본 도메인에 A와 AAAA, `go`에 A를 추가합니다. A는 전용망 서버 IPv4, AAAA는 서버 IPv6입니다. 서버에 접속하는 단말은 전용망 DNS를 사용합니다. 인터넷 공유기 포트를 열지 마세요.
6. 준비가 끝나면 `localOnly`를 `false`로 바꾸고 서버 작업을 시작합니다. 이미 실행 중이면 접수 작업을 마친 후 서버 작업을 중지하고 다시 시작합니다. [접근 점검 절차](NetBird-Access.md)로 수신 차단과 TCP 규칙을 확인합니다.
7. 아이폰 Safari에서 `https://go.<등록한 도메인>:8443/doctor`를 엽니다. 기본 주소는 `https://<등록한 도메인>:8443/doctor`입니다. 인증서 경고가 표시되면 진행하지 마세요. 앱 알림을 사용하려면 홈 화면에 추가한 다음 원장 계정으로 로그인하고 모바일 설정에서 테스트합니다.

### 추가 기기

초기 구성이 끝난 뒤 새 기기를 한 대씩 추가합니다. 먼저 관리자 화면에서 해당 기기의 소유자, 정확한 전체 기기 이름, 두피 진단 전용 정책을 확인합니다. 아래 명령에서 예시 이름을 실제 기기 이름으로 바꾸고 사용할 한 줄만 실행합니다.

```powershell
.\windows\Add-Device.ps1 -Role Doctor -Peer 'example-mac.netbird.cloud' -PolicyConfirmed -Confirm
.\windows\Add-Device.ps1 -Role Counselor -Peer 'example-pc.netbird.cloud' -PolicyConfirmed -Confirm
```

기존 주소를 유지하면서 서버를 잠시 재시작합니다. 원장 기기에는 상담실 계정을 배정하지 않습니다. 상담용 PC 등록 후에는 별도 직원의 이름과 비밀번호를 설정합니다.

### QR 안내서

Python 3과 reportlab을 설치한 관리자 환경에서 아래 명령을 실행하면 아이폰 설치 및 원장 화면 링크를 담은 안내서가 생성됩니다. 실제 주소가 포함되므로 병원 내부에만 배포합니다.

```powershell
python .\tools\build_guide.py "$env:ProgramFiles\LeshineScalpCRM\netbird.json" --output "$env:ProgramFiles\LeshineScalpCRM\private\guide.html"
```

## 데이터 보존

`private` 전체와 `netbird.json`, `certs`는 외부에 공개하거나 저장소에 커밋하지 마세요. 데이터베이스와 암호화 키를 함께 복구할 수 있도록 접근을 제한한 별도의 안전한 위치에 백업합니다. 이미 사용 중인 설치의 계정이나 키를 새로 생성하면 보관 중인 기록에 접근하지 못할 수 있습니다.
