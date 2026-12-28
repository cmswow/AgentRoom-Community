# 소스에서 직접 빌드

모든 명령은 별도 작업 폴더의 저장소 루트에서 실행합니다. 앱을 사용하기만 할 때는 [릴리스 파일](https://github.com/cmswow/AgentRoom-Community/releases/tag/v1.7.0)을 받고 [서버](SERVER.md)만 준비하면 됩니다.

## 준비

- Windows x64, Git, PowerShell 7.6 이상, Node.js 24.15 이상 및 npm
- Windows 빌드에는 [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)와 Windows Desktop Runtime, [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)이 필요합니다. SDK에 Windows x64 앱 호스트와 .NET 10 대상 팩이 설치되어 있어야 합니다.
- Android 빌드에는 [Android Studio와 SDK](https://developer.android.com/studio), JBR 21, Android SDK Platform `android-36.1` 및 Build Tools `36.1.0`이 필요합니다. JVM 테스트에는 같은 버전의 SDK Sources도 설치하세요.
- 브라우저 UI 테스트는 설치된 Chrome을 별도 테스트 프로필로 실행합니다. 개인 브라우저 로그인이나 연결된 휴대폰은 필요하지 않습니다.

## 공통 번들

```powershell
git clone --branch v1.7.0 https://github.com/cmswow/AgentRoom-Community.git
Set-Location AgentRoom-Community
npm.cmd ci --ignore-scripts
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:ui
```

`npm ci`는 잠금 파일을 사용합니다. 설치된 의존성과 내려받은 SDK 파일을 신뢰할 수 있는지 확인한 후 빌드하세요. 빌드 도구는 React 화면, 스타일, 로컬 글꼴과 아이콘을 `native/web/dist`에 묶습니다. 두 앱은 같은 화면 번들과 이용 조건, 데이터 처리 안내 및 제3자 고지를 포함합니다.

## Windows

```powershell
.\scripts\prepare-webview.ps1
node.exe scripts/notices.mjs
npm.cmd run build
.\scripts\windows.ps1 -SelfTest
```

`prepare-webview.ps1`은 공식 NuGet의 [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33) 및 [.NET 앱 호스트](https://www.nuget.org/packages/Microsoft.NETCore.App.Host.win-x64/10.0.16) 패키지 SHA-256을 확인합니다. WebView2 SDK와 고지 작성에 필요한 파일은 `.native-deps`에만 풀립니다. Windows 빌드는 로컬 .NET SDK와 WebView2를 참조합니다. 버전을 변경하면 검증값과 고지를 함께 재검토하세요.

결과물은 `release/AgentRoom-Community-1.7.0.exe`입니다. `-SelfTest`는 임시 저장소에서 네이티브 화면과 브리지, 사용자별 저장을 확인합니다. 실제 AI 서비스에 요청하지 않습니다.

## Android

```powershell
.\scripts\android.ps1 -CheckOnly
.\scripts\android.ps1
.\scripts\test-android-sync.ps1
.\scripts\test-native-tls.ps1
```

- 기본 SDK 위치는 `%LOCALAPPDATA%\Android\Sdk`이고 JBR은 `%ProgramFiles%\Android\Android Studio\jbr`입니다. 다른 위치를 쓰면 빌드 스크립트의 `-Sdk`, `-Jbr`을 지정하세요. 교차 플랫폼 테스트는 기본 경로와 앞 단계의 Windows 빌드 결과를 사용합니다.
- `-CheckOnly`는 서명 없이 컴파일과 패키징을 확인합니다. 일반 실행에서는 첫 빌드 때 해당 Windows 사용자 전용 서명 키를 만들고 `release/AgentRoom-Community-1.7.0.apk`를 생성합니다. 서명과 정렬까지 검사하며 기기에는 설치하지 않습니다.
- 키와 DPAPI로 보호된 암호는 프로젝트 바깥의 `%LOCALAPPDATA%\AgentRoomCommunity\android-signing`에 있습니다. Git, 클라우드 공유 폴더 또는 공개 릴리스에 복사하지 마세요. DPAPI 파일만으로 다른 사용자나 새 PC에서 복구할 수 있다고 가정하면 안 됩니다.
- 직접 빌드한 APK는 배포자의 서명 키를 사용하지 않습니다. 서명 키가 다르면 기존 앱에 덮어쓸 수 없습니다. 설치된 앱을 지우면 기기 전용 데이터가 유실될 수 있습니다. 업데이트를 계획한다면 [Android 앱 서명 안내](https://developer.android.com/studio/publish/app-signing)를 확인하세요.

## 테스트의 범위

| 검사 | 확인하는 내용 |
| --- | --- |
| `npm test` | 대화 처리, 멘션과 답장, 한 번만 쓰는 초대, 권한 분리, 증분 동기화, SQLite 재시작, 키 교체, 모의 메일 알림 |
| `npm run test:ui` | 실제 웹 번들에 테스트용 기기 브리지를 연결하여 데스크톱 키보드와 모바일 터치 흐름, 초대 문구, 오류·연결 해제, 중복 방지와 스크롤 검사 |
| `test-android-sync.ps1` | Java 환경에서 Android 통신 코드와 SDK의 JSON 구현 사용. 기기 저장소는 테스트용 대체 구현 사용 |
| `test-native-tls.ps1` | 임시 인증서와 로컬 HTTPS 서버로 Windows 소유자 접속, Android JVM 초대 수락, 전송, PC 재접속과 증분 조회 확인 |
| `docker compose -f relay/compose.yaml config -q` | `DOMAIN`이 설정된 환경에서 Compose 설정 유효성 확인 |

실제 제공사 요청, 휴대폰의 하드웨어 키 저장소, 공인 인증서 발급 및 Docker 컨테이너 실행 여부는 각각 별도로 검증해야 합니다.

## 변경 사항 검수

Git 체크아웃에서 제출하려는 파일만 스테이징한 뒤 실행합니다. 배포 전에는 [사용 범위](../LICENSE)도 확인하세요.

```powershell
git diff --cached --name-status
git diff --cached --check
npm.cmd run check:public
npm.cmd audit --ignore-scripts
```

`check:public`은 인덱스 전체의 파일 종류와 노출 가능성이 있는 문자열 및 PNG 메타데이터를 검사합니다. 검사 결과가 비어 있어도 파일과 Git 이력, 실제 빌드 결과를 직접 확인해야 합니다. 개인 환경과 연결 정보를 배제하고, 공개 버전에는 예시 데이터로 만든 화면만 사용하세요.

공개 고지의 출처는 `package-lock.json`, `src/components/ui/LICENSE` 및 검증된 Microsoft 배포 패키지입니다. Pretendard는 원본 패키지의 정적 부분 글꼴 세 개를 그대로 포함합니다. 저장소의 `THIRD-PARTY-NOTICES.txt`는 `node scripts/notices.mjs`로 생성됩니다. 글꼴·코드·라이브러리 버전을 바꾸면 고지를 갱신하고 앱을 다시 빌드하세요.
