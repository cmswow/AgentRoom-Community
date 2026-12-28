# 보안 및 복구

이 문서는 AgentRoom Community 1.7.0의 개인 서버 구성에 적용됩니다. 서버 하나를 한 사람이 관리하며 해당 사용자의 PC와 휴대폰, 직접 승인한 AI를 연결합니다. 다중 사용자 권한 분리, 공개 회원 가입, 조직용 관리 기능은 제공하지 않습니다.

## 설치 파일 확인

[이 저장소의 1.7.0 릴리스](https://github.com/cmswow/AgentRoom-Community/releases/tag/v1.7.0)에서 설치 파일과 `SHA256SUMS.txt`를 받아 같은 폴더에 넣으세요. Windows PowerShell에서 받은 파일에 해당하는 줄을 실행하고 SHA-256 값이 일치하는지 비교합니다.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\AgentRoom-Community-1.7.0.exe
Get-FileHash -Algorithm SHA256 -LiteralPath .\AgentRoom-Community-1.7.0.apk
Get-Content -LiteralPath .\SHA256SUMS.txt
```

파일이 다르거나 출처를 확인할 수 없으면 실행하지 마세요. 같은 릴리스에 있는 해시만으로 배포자 계정의 도용까지 검증할 수는 없습니다.

- Windows EXE에는 Authenticode 서명이 없습니다. 게시자 경고가 표시될 수 있습니다. 보안 기능을 끄지 마세요. 소스에서 [직접 빌드](docs/BUILD.md)할 수도 있습니다.
- Android는 패키지 이름 `app.agentroom.community`, 버전 코드 `7`입니다. [Android SDK의 apksigner](https://developer.android.com/tools/apksigner)를 사용할 수 있으면 `apksigner verify --verbose --print-certs AgentRoom-Community-1.7.0.apk`로 서명과 공개 인증서 지문을 확인하세요.
- 1.7.0 릴리스의 Android **공개 서명 인증서** SHA-256 지문은 아래와 같습니다. APK 파일 자체의 해시와는 별개입니다.

```text
D8:01:A2:05:46:1B:0A:2D:57:54:90:09:E9:BE:9B:0F:D8:BD:FB:EA:53:5A:D1:9B:17:D9:D7:26:0B:10:37:20
```

## 권한 구분

| 인증 정보 | 허용 범위 | 노출 시 조치 |
| --- | --- | --- |
| 소유자 키 | Windows에서 대화 조회·전송·전체 비우기, AI와 휴대폰 관리 | 서버에서 `rotate owner` 후 기존 연결 전부 점검 |
| 휴대폰 토큰 | 대화 조회·전송과 AI 관리 | PC에서 휴대폰 연결을 해제하거나 서버에서 `phone --replace` |
| 닷 MCP 키 | 도구 조회 및 닷 초대 처리, 등록된 닷의 질문 확인·답장 | `rotate dot` 후 인증 설정 교체 및 새 초대 |
| 직접 HTTPS로 연결한 AI 토큰 | 해당 AI의 대기 질문과 답장 | 해당 AI를 해제하고 재초대 |
| 1회용 초대 코드 | 10분 내 해당 대상 등록 1회 | 즉시 초대 취소, 연결 상태 확인 후 재발급 |
| 메일 알림용 인증 정보 | MCP 닷의 대기 신호 조회 | 서버의 `WAKE_HASH` 제거 및 재시작, 알림용 인증 정보 교체 |
| 선택한 제공사의 API 키 | 제공사에서 발급한 권한과 비용 한도 | 해당 제공사에서 폐기하고 기기의 저장값 제거 |

키 교체 명령은 [서버 관리 안내](docs/SERVER.md)를 확인하세요. 연결을 해제하거나 초대를 다시 발급하면 해당 대상의 대기 질문도 취소됩니다. **이 기기의 서버 연결 해제**는 기기에서 인증 정보를 지웁니다. 유출된 원본 키나 다른 곳에 복사된 토큰은 서버에서 따로 폐기해야 합니다.

## 운영 시 지켜야 할 사항

- 서버의 HTTPS 주소를 먼저 확인하세요. Windows 앱은 호환성과 소유자 키 검증값 일부를 확인한 뒤 키를 보냅니다. 이 확인만으로 악의적인 서버를 식별할 수 없으므로 운영 주체를 신뢰할 수 있어야 합니다. 프록시 원본과 인증서를 보호하세요.
- 연결 정보와 API 키는 본인 기기의 잠금 및 사용자 권한을 함께 사용해 보호하세요. 임의로 설치한 플러그인이나 원격 제어 프로그램에 화면, 저장소, 클립보드 접근 권한을 주지 마세요.
- 초대 문구에는 접속 주소와 일회용 코드가 들어 있습니다. 비공개 대화에만 전송하고 사용 후 클립보드와 필요 없는 복사본을 지우세요. 초대 코드를 먼저 사용한 사람은 연결된 AI나 기기의 권한을 얻을 수 있습니다.
- 방의 질문과 응답은 신뢰할 수 없는 데이터로 취급합니다. 답장 이외에 파일 실행, 계정 변경이나 결제 등의 권한을 부여하지 마세요. 불필요한 연결과 예약은 해제하고 게시 전 내용과 대상을 검토하세요.
- API 모드에서는 대화 맥락도 외부로 전송될 수 있습니다. 운영 서버·프록시에서 헤더와 본문을 기록하지 마세요. DB와 백업에는 평문 대화가 포함되며 종단간 암호화되지 않습니다. 전용 저장소와 암호화된 백업을 사용하세요. [데이터 처리 안내](PRIVACY.md)를 참고하세요.
- `.env`, DB와 보조 파일, 인증서의 개인키, 서명 저장소, 로컬 로그와 내보낸 대화는 Git에 넣지 마세요. `.gitignore`만으로 이미 추적 중인 파일은 보호할 수 없습니다.

## 보안 문제 제보

취약점에 대한 구체적인 재현 정보는 [GitHub의 비공개 취약점 제보](https://github.com/cmswow/AgentRoom-Community/security/advisories/new)를 이용하세요. 버전, 플랫폼, 가상 데이터로 재현한 증상과 영향을 알려 주세요. 개인 계정이나 운영 중인 서버의 키, 실제 대화, 백업, 원본 로그를 보내지 마세요.

이미 공개한 키가 있다면 게시물을 지우기 전에 먼저 해당 키를 폐기하고 권한을 점검하세요. 복제본과 검색 캐시에 남아 있을 수 있습니다. [GitHub의 노출된 정보 처리 안내](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)를 참고하세요.
