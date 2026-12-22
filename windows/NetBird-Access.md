# Windows 전용망 연결 점검

서버 PC의 PowerShell 7에서 실행합니다. 아래 예시는 이 폴더에서 실행하며, `$config`에는 서버가 사용하는 로컬 `netbird.json`의 절대 경로를 지정합니다. 실제 설정 파일은 저장소에 올리지 않습니다.

```powershell
$config = Read-Host '설치된 netbird.json의 전체 경로'
pwsh -NoProfile -File .\NetBird-Access.ps1 -ConfigPath $config
```

기본 실행은 설정을 변경하지 않습니다. NetBird의 현재 수신 차단 상태와 승인 목록, 서버의 HTTPS 응답, 기기별 TCP 8443 허용 및 8444·19482 차단을 확인합니다. 색상 코드가 들어간 검사 결과도 판독합니다. 서버 자체 HTTPS 검사에는 주소를 직접 지정하므로 실제 기기의 DNS와 화면 로딩은 기기에서 따로 확인합니다.

## 전체 수신 차단으로 연결이 멈춘 경우

1. [NetBird 정책 화면](https://app.netbird.io/peers)에서 승인 기기와 소유자, 서버의 주소를 로컬 등록 목록과 대조합니다. 서버에 보이는 기기가 승인 목록과 정확히 일치해야 합니다.
2. Access Control → Policies에서 승인 기기 그룹에서 서버 그룹으로 향하는 TCP 8443만 허용합니다. Default 등 더 넓게 허용하는 규칙은 꺼져 있어야 합니다. 점검 스크립트의 포트 세 개 검사만으로 전체 정책을 판단할 수는 없습니다.
3. 이 서버 전용 프로필은 클라이언트·서버 경로와 서버의 DNS 관리, SSH·VNC·원격 작업 기능이 꺼져 있고 IPv6가 켜져 있어야 합니다. 이는 서버에만 적용됩니다. 아이폰 등 접속 기기는 배포받은 전용망 주소 설정을 사용합니다.
4. 정책을 확인하고 서버 전용망의 일시 중단을 승인한 경우에만 아래 명령을 실행합니다.

```powershell
pwsh -NoProfile -File .\NetBird-Access.ps1 -ConfigPath $config -Apply -PolicyConfirmed
```

이미 연결된 상태에서 `up`만 실행하면 수신 차단 설정이 반영되지 않을 수 있습니다. 스크립트는 수신 차단이 켜진 경우에만 `down` 후 `up`으로 재연결합니다. NetBird 정책이나 Windows 방화벽은 변경하지 않습니다. 기기 일치, 접근 규칙, TLS 검증이 실패하면 전체 수신 차단을 복원합니다. 복원에 실패하면 전용망 연결 중단을 시도하고 수동 확인을 요청합니다.

IPv4 보조 주소를 쓰는 경우에는 등록 기기의 IPv4 별칭과 서버의 `go.` 보조 호스트가 필요합니다. 인증서는 두 호스트 이름을 모두 포함해야 합니다. 기기에서 NetBird를 연결한 뒤 Safari로 진단 주소의 `/doctor` 경로를 열어 확인하세요. 인증서 경고가 뜨면 진행하지 마세요.

## 오프라인 회귀 테스트

```powershell
pwsh -NoProfile -File .\NetBird-Access.Tests.ps1
```

모의 장치와 응답만으로 수신 차단 감지, 정책 확인, 기기 불일치 거부, 재연결, IPv4·IPv6 검사, 잘못된 응답 및 광범위한 허용 감지 시 복구를 확인합니다.
