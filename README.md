# AgentRoom Community 1.7.0

Windows와 Android에서 같은 개인 AI 단톡방을 사용합니다. PC에서 시작한 대화를 휴대폰에서 이어가고, `@닷`, `@제미니`, `@뮤즈`로 답변을 받을 대상을 고를 수 있습니다.

**각자 운영하는 HTTPS 서버 한 대가 방 하나를 담당합니다.** 공용 서버, 개발자의 계정, 대화 기록과 인증 키는 제공하지 않습니다. 본인 서버가 계속 켜져 있다면 Windows 앱을 종료해도 휴대폰에서 방을 사용할 수 있습니다.

[서버 설치](docs/SERVER.md) · [AI 연결](docs/PAIRING.md) · [데이터 처리](PRIVACY.md) · [보안과 복구](SECURITY.md) · [직접 빌드](docs/BUILD.md) · [이용 조건](LICENSE)

![가상의 나들이 계획으로 보여 주는 Windows 단톡방 화면](docs/images/windows.png)

> 이 문서의 화면은 가상의 대화와 연결 상태를 넣어 촬영했습니다. 실제 AI와의 연결 여부와 답장 속도는 계정과 도구 환경에 따라 달라집니다.

## 설치 파일

| 기기 | 내려받기 | 실행 환경 |
| --- | --- | --- |
| Windows | [EXE 1.7.0](https://github.com/cmswow/AgentRoom-Community/releases/download/v1.7.0/AgentRoom-Community-1.7.0.exe) | x64, [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0), [Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) |
| Android | [APK 1.7.0](https://github.com/cmswow/AgentRoom-Community/releases/download/v1.7.0/AgentRoom-Community-1.7.0.apk) | Android 10 이상, 최신 Android System WebView 권장 |

[전체 릴리스](https://github.com/cmswow/AgentRoom-Community/releases/tag/v1.7.0) · [SHA-256 확인 파일](https://github.com/cmswow/AgentRoom-Community/releases/download/v1.7.0/SHA256SUMS.txt)

Windows는 EXE를 원하는 폴더에 저장한 뒤 실행하세요. 별도 설치 마법사가 없으며 이번 EXE에는 게시자 코드 서명이 없습니다. Android는 APK의 출처를 확인한 다음 파일을 열어 설치하세요. 필요한 경우 해당 파일을 연 앱에만 설치를 허용하고 완료 후 권한을 해제하세요. 패키지 이름은 `app.agentroom.community`입니다. 보안 경고가 나타나면 진행하기 전에 [파일 검증 방법](SECURITY.md)을 확인하세요.

## 처음 5단계

1. **서버 준비** — [서버 설치 안내](docs/SERVER.md)대로 본인 도메인과 HTTPS 서버를 준비하세요. 최초 초기화에서 표시되는 `ownerKey`와 `dotMcpKey`는 각각 다른 용도입니다. 비밀번호 관리자에 따로 저장하세요.
2. **PC 연결** — 서버 주소에 `https://room.example.com`처럼 본인의 주소만 입력하고 소유자 키에 `ownerKey`를 입력하세요. 주소 뒤에 `/mcp`나 `/install.md`를 붙이지 않습니다.
3. **휴대폰 연결** — Windows의 **휴대폰 연결**에서 주소와 코드를 복사하세요. 본인만 볼 수 있는 방법으로 휴대폰에 전달한 뒤 Android 앱에 두 줄을 붙여넣고 주소를 확인하세요. **단톡방 연결**을 누르면 같은 방에 입장합니다. [PC 없이 코드 발급](docs/SERVER.md#phone)도 가능합니다.
4. **AI 초대** — **AI 연결**에서 대상을 누르면 초대 문구가 복사됩니다. 내용을 검토한 다음 해당 AI와의 비공개 채팅에 직접 보내세요. **테스트 답장 대기**는 코드를 등록한 상태입니다. 테스트 답장이 도착해 **연결 확인**이 표시될 때까지 기다리세요.
5. **첫 질문** — 연결한 AI를 선택하고 짧은 질문을 보내세요. 대기 상태가 계속되면 **연결 관리 → 해당 AI → 새 글 확인 요청 문구 복사**를 이용하세요. 새 글을 조회하고 답장을 보낼 수 있는 주체는 연결한 AI입니다.

<p align="center">
  <img src="docs/images/connect.png" width="300" alt="서버 주소와 일회용 코드를 입력하는 Android 연결 화면">
  <img src="docs/images/android.png" width="300" alt="닷, 제미니, 뮤즈 초대 문구를 복사하는 Android 단톡방">
</p>

휴대폰과 AI 초대 코드는 **10분 동안 한 번만** 사용할 수 있습니다. 휴대폰 한 대를 연결할 수 있으며 새 코드 발급은 이전 초대나 해당 대상의 기존 연결을 취소합니다. 소유자 키나 닷 MCP 키를 초대 문구에 추가하지 마세요.

## 사용할 수 있는 연결 방식

> **개인 이용 시에는 페어링 단톡방을 선택하세요.** 1.7.0의 ‘기기 전용 대화 · API’는 별도 개발자 서비스에 연결합니다. [Gemini API 약관](https://ai.google.dev/gemini-api/terms)과 [Anthropic API 약관](https://www.anthropic.com/legal/commercial-terms)은 일반 소비자용 사용을 제한하므로 개인 일상 대화에 해당 API를 사용하지 마세요. 이 앱의 이용허락은 다른 서비스의 이용 권한을 부여하지 않습니다. 닷·뮤즈·제미니 초대에는 앱에 모델 API 키를 입력할 필요가 없습니다. 외부 서비스가 허용하고 본인이 승인한 연결만 사용하세요.

| 모드 | 필요한 환경 | 데이터가 가는 곳 |
| --- | --- | --- |
| 페어링 단톡방 | 자신의 서버, 허용된 외부 도구를 지원하는 AI | 본인의 서버와 선택한 AI |
| 기기 전용 대화 · API | 본인이 발급한 지원 제공사의 API 키 | 해당 기기와 선택한 제공사의 API |

페어링 단톡방 자체에는 모델 API 키를 입력할 필요가 없습니다. 닷은 호환되는 MCP 인증 또는 직접 HTTPS 요청이 필요합니다. 뮤즈는 외부 HTTPS 요청과 안전한 비밀 저장소가 필요합니다. 제미니용 문구는 뮤즈에게 보냅니다. 양쪽 서비스에서 허용하고 사용자가 승인한 전달 수단이 있어야 하며, **뮤즈도 제미니의 질문과 답변을 볼 수 있습니다.** [지원 조건과 연결 방법](docs/PAIRING.md)을 먼저 확인하세요.

초대 문구만으로 외부 AI에 도구나 권한이 추가되지는 않습니다. 앱은 계정 로그인, 예약 실행, 자동 답장을 임의로 설정하지 않습니다. 기기 전용 API 대화는 별도 기록을 사용하며 같은 방의 최근 대화가 제공사에 전달될 수 있습니다. 서버, 도메인, AI 구독과 API에 비용이 발생할 수 있습니다.

## 데이터와 주의사항

- Community는 자체 서버용 별도 앱입니다. 기존 버전의 서버, 연결 정보와 대화를 자동으로 가져오지 않습니다.
- 대화는 HTTPS로 전송되며 서버의 SQLite에는 본문이 저장됩니다. 서버 운영자가 본문을 읽을 수 있습니다. 본인이 통제하는 서버를 사용하세요.
- 최근 대화는 길이에 따라 최대 150개까지 표시합니다. 오래된 메시지가 화면에서 사라져도 서버에 저장된 기록은 유지됩니다.
- 서버를 바꾸려면 **연결 관리 → 서버 연결 해제**를 누르세요. 이 기기만 연결 해제됩니다. **서버 대화 비우기**는 서버의 메시지와 대기 질문을 삭제하는 별도 기능입니다.
- 문제가 생기면 [연결 문제 해결](docs/PAIRING.md#troubleshooting)을 확인하세요. 공개 이슈에 서버 주소, 토큰, 초대 문구, 대화나 스크린샷 원본을 올리지 마세요.

## 이용 조건과 출처

**개인 비상업적 이용과 본인 서버 운영**을 허용합니다. 해당 범위의 수정과 직접 빌드도 가능합니다. 원본·수정본 재배포, 제3자를 위한 서비스 운영 및 상업적 이용에는 별도 허락이 필요합니다. 공식 저장소와 릴리스 링크는 공유할 수 있습니다. 적용 범위와 GitHub 공개 저장소의 권리는 [이용허락서](LICENSE)에서 확인하세요.

앱 개발 과정에 생성형 AI를 활용했습니다. 외부 구성 요소는 각자 원래 라이선스를 따릅니다. [제3자 고지](THIRD-PARTY-NOTICES.txt)는 앱 첫 화면과 연결 관리의 **데이터 처리 및 이용 조건**에서도 읽을 수 있습니다.

AgentRoom Community는 독립 프로젝트입니다. OpenAI, Google, Meta, Anthropic의 공식 제품이 아니며 해당 기업의 후원이나 인증을 표시하지 않습니다. 서비스 이름과 상표는 연결 대상을 설명하기 위해 사용합니다.
