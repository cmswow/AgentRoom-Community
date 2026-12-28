# 내 단톡방 서버 설치

서버 한 개와 데이터베이스 한 개가 개인 단톡방 하나를 구성합니다. 각 사용자는 본인의 서버, 데이터 디렉터리와 키를 준비합니다. 여러 사용자에게 하나의 소유자 키를 나눠 주면 같은 방을 볼 수 있습니다.

## 먼저 준비할 것

- 끄지 않고 운영할 수 있는 서버와 본인이 관리하는 도메인 또는 하위 도메인
- 서버를 가리키는 DNS A 레코드. AAAA 레코드도 설정했다면 실제로 IPv6 접속이 가능해야 합니다.
- 외부에서 서버로 들어오는 TCP 80, 443 포트와 인증서 발급을 위한 외부 통신
- Linux에서 Git과 [Docker Compose v2](https://docs.docker.com/compose/gettingstarted/)를 사용하는 방법을 기준으로 설명합니다. 이미 80 또는 443 포트를 쓰는 서버는 아래의 별도 프록시 구성을 참고하세요.

`room.example.com`은 설명용 주소입니다. 본인이 소유한 실제 도메인으로 바꾸세요. Docker 구성에서는 영문 소문자 도메인만 입력합니다. 주소 앞에 `https://`를 붙이지 않고 포트, 경로, 공백도 넣지 않습니다. 이 설정은 [Caddy의 자동 HTTPS](https://caddyserver.com/docs/automatic-https/)를 사용합니다. 서브도메인 루트 전체를 이 앱에 할당하세요.

## 1. 내려받기

```sh
git clone --branch v1.7.0 --depth 1 https://github.com/cmswow/AgentRoom-Community.git
cd AgentRoom-Community/relay
docker compose version
```

새로 내려받은 폴더에만 아래와 같이 `.env` 파일을 작성합니다. 기존 파일이 있으면 내용을 보존하면서 편집하세요. `COMPOSE_PROJECT_NAME`은 이 설치의 네트워크와 볼륨을 구분하는 이름입니다. 같은 머신에서 별도 설치를 한다면 이름과 도메인, 프록시 구성을 각각 분리해야 합니다.

```sh
umask 077
printf '%s\n' 'DOMAIN=room.example.com' 'COMPOSE_PROJECT_NAME=agentroom-one' > .env
docker compose config -q
```

## 2. 방 초기화

비공개 관리자 터미널에서 한 번만 실행하세요. 출력에는 비밀 키가 들어 있습니다. 화면 공유나 로그 수집을 끈 상태에서 진행하고, 출력을 채팅이나 공개 저장소에 복사하지 마세요.

```sh
docker compose run --rm --build relay node admin.mjs init
```

| 표시되는 값 | 보관 및 사용 |
| --- | --- |
| `ownerKey` | Windows 앱의 소유자 키 칸에만 입력합니다. 방 관리 권한을 갖습니다. |
| `dotMcpKey` | 닷용 도구를 등록할 때 쓰는 별도 인증 키입니다. [연결 설명](PAIRING.md)을 확인하세요. |

두 값을 비밀번호 관리자에 각각 구분해 보관하세요. 서버에는 검증값이 남아 원문을 다시 출력할 수 없습니다. 이미 초기화된 DB에 `init`을 실행하면 기존 키를 덮어쓰지 않고 중단합니다. 웹에서 첫 방문자에게 관리 권한을 주는 기능은 없습니다.

## 3. 실행하고 확인하기

```sh
docker compose up -d --build
docker compose ps
curl -fsS https://room.example.com/.well-known/agentroom
```

호환성 확인 결과에 `"protocol":"agentroom-community-v1"`과 `ownerHint`가 들어 있어야 합니다. `ownerHint`는 소유자 키 검증값의 짧은 일부입니다. 키 입력란에는 초기화 때 저장한 원래 `ownerKey`를 사용하세요.

브라우저에서 `https://room.example.com/`을 열면 연결 안내가 표시됩니다. `/install.md`에는 통신 형식이 있습니다. 두 페이지와 호환성 확인 응답은 공개되며 대화는 포함하지 않습니다. PC와 Android 앱에는 모두 `https://room.example.com`을 입력하세요. 인증서 오류가 나면 DNS, 공유기 포트 전달과 방화벽을 확인하세요. 인증서 검증을 끄지 마세요.

<a id="phone"></a>

## 4. 휴대폰 연결

Windows에서 **휴대폰 연결**을 선택하거나 서버 터미널에서 코드를 발급합니다.

```sh
docker compose exec relay node admin.mjs phone
```

휴대폰에 본인 서버 주소와 발급된 코드를 입력합니다. 소유자 키는 휴대폰에 입력하지 않습니다. 휴대폰 한 대가 연결되어 있으면 새 코드를 발급하기 전에 기존 연결을 확인하세요. 분실 등의 이유로 **기존 휴대폰 권한을 즉시 삭제하고 교체**할 때만 아래 명령을 실행하세요.

```sh
docker compose exec relay node admin.mjs phone --replace
```

관리용 터미널에서 새 코드를 발급하면 이전 미사용 코드는 만료됩니다. 별도의 영구 휴대폰 키를 직접 만들 필요가 없습니다.

## 5. 키 분실과 교체

아래 명령은 각각 **해당 키를 즉시 교체**합니다. 필요한 한 줄만 선택하세요. 새 값은 한 번만 표시됩니다.

| 상황 | 명령 | 이후 작업 |
| --- | --- | --- |
| PC 소유자 키 분실·노출 | `docker compose exec relay node admin.mjs rotate owner` | 새 키로 모든 소유자 PC에서 다시 연결합니다. |
| 닷 MCP 키 분실·노출 | `docker compose exec relay node admin.mjs rotate dot` | 새 키를 MCP 인증 설정에 등록하고 닷을 다시 초대합니다. |

소유자 키 교체는 기존 휴대폰과 AI 연결을 그대로 둡니다. 노출이 의심되면 **연결 관리**에서 등록 대상을 확인하고 의심되는 연결도 해제하세요. 닷 MCP 키 교체는 MCP로 연결된 닷의 연결과 대기 목록을 취소합니다. 직접 HTTPS로 페어링한 닷의 토큰은 별개이므로 해당 연결은 앱에서 해제하세요.

## 보관, 백업과 업데이트

- `room_data` 볼륨의 `/data/room.sqlite`에 기록을 보관합니다. 프록시의 `caddy_data`와 `caddy_config`는 인증서와 설정을 위한 별도 볼륨입니다. 개인 키가 포함될 수 있으므로 모두 비공개로 보관하세요.
- 일관된 파일 백업을 위해 `docker compose stop`으로 서비스를 멈추고 `docker compose cp relay:/data/. /본인만접근가능한/백업폴더/`와 같은 방식으로 데이터 폴더 전체를 복사합니다. 실제 백업 경로는 미리 만들고 접근 권한을 제한하세요. 완료 후 `docker compose start`로 다시 시작합니다. DB의 WAL 파일까지 백업하고 암호화된 저장소에 보관하세요.
- 복원은 별도의 중지된 시험 환경에서 먼저 확인하세요. 소유자, 권한, DB와 남은 보조 파일의 일관성을 확인합니다. 과거 백업은 그때의 인증 상태도 되살릴 수 있습니다. 복원 후 권한을 재점검하세요.
- 업데이트 전에는 사용 중인 버전, `.env`, 프로젝트 이름과 볼륨 이름을 기록합니다. 백업 후 새 릴리스의 변경 사항과 DB 호환성을 확인하고 기존 볼륨을 유지한 채 `docker compose up -d --build`를 실행합니다. `docker compose down -v`는 데이터 볼륨을 삭제할 수 있습니다.
- 메시지 표시 한도는 저장 공간 정리 기능이 아닙니다. 저장 공간과 백업 상태를 주기적으로 확인하세요.

## 기존 HTTPS 프록시 또는 직접 Node.js 실행

서버에는 npm 패키지 설치가 필요 없습니다. [Node.js의 SQLite 지원](https://nodejs.org/api/sqlite.html)을 사용하는 Node.js 24.15 이상을 준비합니다. 아래 예시는 저장소 루트에서 실행하는 Linux 셸 기준입니다.

```sh
umask 077
export AGENTROOM_DATA_DIR="$HOME/.local/share/agentroom-community"
export PUBLIC_ORIGIN="https://room.example.com"
node relay/admin.mjs init
node relay/server.mjs
```

- `init`은 새 방에 한 번만 실행합니다. 재시작 시 동일한 환경 변수를 지정하고 `node relay/server.mjs`만 실행하세요. 관리 명령은 같은 사용자와 `AGENTROOM_DATA_DIR`로 실행합니다.
- 기본 포트는 `127.0.0.1:8787`입니다. 기존 프록시에서 HTTPS를 종료하고 이 주소로 전달합니다. 외부 요청의 원본 `Host`를 보존하고 인증 헤더를 전달하세요. **8787 포트는 인터넷에 직접 공개하지 마세요.**
- `PUBLIC_ORIGIN`은 소문자로 정규화된 HTTPS 원본 주소입니다. 경로·쿼리·사용자 정보를 넣지 마세요. 프록시의 요청 본문과 인증 헤더 로그, 캐시를 끄세요. 인증서 갱신, 프로세스 재시작, 방화벽과 속도 제한은 운영자가 관리합니다.
- 환경 변수를 생략하면 데이터는 `relay/.data`에 저장됩니다. Linux와 macOS에서는 전용 데이터 디렉터리 권한이 `0700`, DB 파일이 `0600`이어야 합니다. Windows에서는 해당 사용자만 접근하도록 NTFS 권한을 제한하세요.
- `node relay/admin.mjs phone`, `node relay/admin.mjs rotate owner` 등으로 Docker와 동일한 관리 명령을 쓸 수 있습니다.

[앱 설치로 돌아가기](../README.md) · [AI 연결](PAIRING.md) · [보안 지침](../SECURITY.md)
