<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: 구독료 없는 프로급 AI 비디오 캔버스. 생성된 6개 샷이 담긴 Nomi 캔버스." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — 구독료 없는 프로급 AI 비디오 캔버스</h1>

<p align="center">
  내 릴레이, API 키 또는 로컬 ComfyUI를 연결하세요. 대본부터 최종 컷까지 한곳에서 완성하고, 선택한 모델 채널에만 비용을 지불합니다.<br />
  오픈소스(AGPL-3.0), 로컬 우선, macOS 및 Windows 지원.
</p>

<p align="center">
  <a href="#다운로드"><b>다운로드</b></a> ·
  <a href="https://nomiaqm.com/en/">웹사이트</a> ·
  <a href="https://nomiaqm.com/en/features">기능</a> ·
  <a href="https://nomiaqm.com/en/models">모델</a> ·
  <a href="https://nomiaqm.com/en/pricing">가격 정책</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">빠른 시작</a> ·
  <a href="https://nomiaqm.com/en/docs">문서</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">릴리스 노트</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit 미러</a> ·
  <a href="#커뮤니티">커뮤니티</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="최신 릴리스" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="플랫폼" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="라이선스" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90초 전체 소개 영상 보기 (01:30 · 사운드 포함)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 바로 보기</a> ·
  <a href="https://nomiaqm.com/?film=1#film">중국어판 (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## 한눈에 보기

- **소개:** 데스크톱용 프로급 AI 비디오 캔버스입니다. 스토리를 샷 단위로 나누고, 샷마다 키프레임과 영상을 생성해 실제 타임라인에 배치한 뒤 MP4로 내보냅니다.
- **가격:** Nomi 자체는 무료입니다. Nomi 계정도, 구독료도 없습니다. 내 API 키(BYOK) 또는 종량제 충전 계정(내장 APIMart 등)을 연결하고, 생성 버튼을 누르기 전에 예상 비용을 미리 확인한 뒤 선택한 모델 채널에만 직접 결제하세요.
- **연결:** 내장 APIMart, Kie.ai, Volcengine, ModelScope, RunningHub, OpenAI 호환 엔드포인트 및 릴레이, 로컬·클라우드 ComfyUI 워크플로 원클릭 가져오기를 지원합니다.
- **에이전트:** 캔버스 내 에이전트 오케스트레이션과 내장 MCP 서버를 통해 Claude Code, Codex, Cursor에서 Nomi를 제어할 수 있습니다.
- **로컬 우선:** 프로젝트는 디스크 위의 일반 폴더로 저장되며, 키는 내 컴퓨터에 암호화되어 보관됩니다.
- **플랫폼:** macOS(Apple Silicon 및 Intel)와 Windows.
- **라이선스:** 2026-08-01부터 AGPL-3.0-only입니다. v0.18.1 이하 릴리스는 Apache-2.0으로 배포되었으며 해당 라이선스를 유지합니다.
- **이름 안내:** 이 Nomi는 AI 비디오 앱이며, nomi.ai의 AI 동반자 챗봇 Nomi와는 무관합니다.
- **nomiaqm.com 둘러보기:** [기능](https://nomiaqm.com/en/features) · [모델](https://nomiaqm.com/en/models) · [프롬프트](https://nomiaqm.com/en/prompts) · [스킬](https://nomiaqm.com/en/skills) · [가격 정책](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [빠른 시작](https://nomiaqm.com/en/quickstart) · [문서](https://nomiaqm.com/en/docs) · [릴리스 노트](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## 다운로드

| 운영체제 | 빌드 | 다운로드 |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

지원되는 릴리스 대상은 macOS arm64/x64 및 Windows x64입니다. Linux, Windows arm64, macOS 유니버설 설치 파일은 현재 배포하지 않습니다.

<details>
<summary><b>macOS에서 처음 실행할 때</b></summary>

현재 macOS 빌드는 **Apple Developer ID 서명 및 공증(Notarization)이 되어 있지 않아** 처음 실행 시 macOS가 차단할 수 있습니다. 위 직접 다운로드나 공식 Nomi 웹사이트 및 GitHub 저장소의 링크만 사용하세요.

1. 맞는 DMG를 내려받아 열고 창 안의 **Nomi**를 **Applications** 폴더로 드래그합니다.
2. Applications에서 Nomi를 엽니다. macOS가 **“Nomi” Not Opened**라고 표시하면 **Done**을 누르고, **System Settings → Privacy & Security**를 열어 **Security**로 스크롤한 뒤 Nomi 안내 옆의 **Open Anyway**를 클릭해 승인하세요. macOS 15부터는 오른쪽 클릭 후 **Open**을 선택해도 이 경고를 통과할 수 없습니다(macOS 14 이하에서는 계속 동작합니다).

macOS가 Nomi가 “손상됨”이라고 표시하는 경우에 한해, 먼저 설치 파일이 공식 Nomi 링크에서 받은 것인지 확인한 뒤 아래 명령을 실행하세요.

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Gatekeeper를 전역으로 비활성화하지 마세요. 업데이트할 때는 맞는 DMG를 내려받고 Nomi를 종료한 뒤 새 Nomi를 Applications로 드래그해 **Replace**를 선택하세요.
</details>

<details>
<summary><b>Windows에서 처음 실행할 때</b></summary>

설치 파일에는 Authenticode 서명이 없습니다. SmartScreen 창에서 **More info** → **Run anyway**를 선택하세요.
</details>

## 빠른 시작

1. **모델 연결하기.** 내장 APIMart를 골라 키 하나만 붙여 넣거나, 내 릴레이·OpenAI 호환 엔드포인트·로컬 또는 클라우드 ComfyUI를 추가하세요. 직접 설정하기 번거롭다면 [AI로 Nomi 연결하기](docs/integrate-with-your-agent-en.md)를 Claude Code나 Codex에 전달하세요.
2. **만들고 싶은 영상 말하기.** 에이전트 패널에 입력하거나 스토리보드에서 스토리로 시작하세요.
3. **연출하고 내보내기.** 마음에 드는 테이크를 남기고 타임라인을 다듬어 MP4로 내보내세요.

> **안내:** APIMart 링크에는 추천 코드가 포함되어 있습니다. 언제나 자신의 키로 제공사에 직접 결제합니다. Nomi는 추론을 프록시하거나 재판매하지 않으며, 모든 제공사는 원하는 엔드포인트로 교체할 수 있습니다.

더 보기: [빠른 시작](https://nomiaqm.com/en/quickstart) · [기능](https://nomiaqm.com/en/features) · [모델](https://nomiaqm.com/en/models) · [프롬프트](https://nomiaqm.com/en/prompts) · [스킬](https://nomiaqm.com/en/skills) · [가격 정책](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [첫 모델 연결하기(영어)](docs/guide/model-connection-en.md) · [사용자 가이드](docs/user-guide.md) · [제공사 연동](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## 스폰서

스폰서의 후원으로 Nomi는 무료 오픈소스로 유지됩니다. 스폰서십이 기본 배치나 강제 경로를 사는 일은 없습니다. 사용자가 직접 선택한 것만 자신의 키로 연결하고 직접 결제합니다. [여기에 소개되고 싶으신가요?](#커뮤니티)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 하나의 API로 400개 이상의 주요 AI 모델(Seedance, Kling, MiniMax, Nano Banana, Veo 등 8,000개 이상 버전)에 접근하며, 높은 동시성, 종량제 탄력 과금, 종단 간 암호화, 무료 API 테스트를 지원합니다. Nomi에는 이미 선택형 제공사로 내장되어 있어 본인의 Enterprise-Shared API 키를 붙여 넣기만 하면 바로 쓸 수 있습니다. <b><a href="https://www.runninghub.ai/call-api?source=github">무료 API 테스트 →</a></b> (할인 및 무료 테스트 문의: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Nomi를 후원해 준 RunningHub에 감사드립니다!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 비디오 및 멀티 이미지 레퍼런스 생성에 특화된 API 플랫폼입니다. Seedance 2.0 / 2.5, Wan 3, MiniMax 등 주요 모델을 OpenAI 호환 종량제 방식으로 제공합니다. Nomi에는 아직 내장 프리셋이 없지만, <b>Let AI connect it for me</b>를 클릭하면 Claude Code 또는 Codex가 내 키로 연결해 줍니다. Nomi를 후원해 준 Gway에 감사드립니다! <i>(Gway 링크에는 추천 코드가 포함되어 있습니다.)</i></td>
</tr>
</table>

## 할 수 있는 일

### 스토리를 샷으로 나누고, 한 줄에 한 샷씩 관리

<img src="docs/assets/readme/en/storyboard.webp" alt="스토리보드 표: 한 줄에 한 샷씩 프롬프트, 모델, 길이를 배치하고 상단에 레퍼런스 바를 둠" width="100%" />

스토리보드 표는 각 샷을 한 줄에 보여 줍니다(설명, 모델, 길이, 화면비 설정 후 일괄 생성). 상단의 "Keep consistent across shots" 바에는 캐릭터·배경·소품 레퍼런스 카드를 보관하며, 하나를 고정하면 해당 카드를 쓰는 모든 샷이 이를 참조합니다.

### 캔버스와 리스트: 같은 샷을 두 가지 시선으로

<img src="docs/assets/readme/en/canvas.webp" alt="6개의 샷 노드가 있는 생성 캔버스" width="100%" />

캔버스에서 노드를 자유롭게 연결하고 분기하며 그룹으로 묶으세요. 노드를 다시 생성해도 이전 버전이 모두 유지되므로 뒤로 돌아가 대표 이미지를 바꿀 수 있습니다.

<img src="docs/assets/readme/en/list.webp" alt="리스트 뷰: 같은 샷을 카드로 정렬하고 Generate all 제공" width="100%" />

상단 바의 "Generate" 옆 아이콘을 누르면 리스트 뷰로 전환됩니다. 같은 샷들을 한눈에 훑고, 하나를 열어 큰 이미지로 보며 그 자리에서 바로 생성할 수 있습니다.

### 에이전트에게 맡기고, 비용 지출 시점은 직접 결정

<img src="docs/assets/readme/en/agent.webp" alt="에이전트 권한 메뉴: Ask first 및 Auto-run" width="100%" />

에이전트가 대본과 캔버스를 읽고 샷 분할, 생성, 타임라인 배치를 수행합니다. 두 가지 모드가 있습니다.

- **Ask first** (기본값). 텍스트 수정이나 노드 배치처럼 되돌릴 수 있는 편집은 바로 진행합니다. 생성이 발생하거나 되돌릴 수 없는 작업은 먼저 사용자의 확인을 기다립니다.
- **Auto-run**. 매번 확인하지 않고 즉시 생성을 시작합니다. 한 샷이 계속 실패하거나 계획 밖의 생성이 발생하면 멈추고 사용자에게 묻습니다. 언제든 Stop을 누를 수 있습니다. 문서의 스토리보드 계획에서 생성할 때는 배치당 한 번씩 확인합니다. 이 모드에서도 되돌릴 수 없는 작업은 매번 확인합니다.

에이전트가 확신이 없으면 질문하거나 실행 전 계획을 보여 주어 확인을 받습니다.

### 생성하기 전에 예상 비용 확인

<img src="docs/assets/readme/en/price.webp" alt="전송 버튼 옆 예상 비용 칩과 툴팁" width="100%" />

전송 버튼 옆에는 곧 생성할 샷의 예상 비용이 표시됩니다(지원되는 경우 크레딧·위안화·달러 단위 전환 가능). 이 금액은 APIMart 공개 요금 기준으로 계산된 예상치이며, 작업 완료 후 실제 APIMart 청구 금액으로 기록됩니다.

### 이미 사용 중인 환경을 그대로 연결

<img src="docs/assets/readme/en/comfyui.webp" alt="설정: 로컬 또는 클라우드 ComfyUI 및 커스텀 워크플로 가져오기" width="100%" />

- **APIMart** (내장): 키 하나로 주요 비디오·이미지·오디오 모델을 이용할 수 있습니다.
- **OpenAI 호환 엔드포인트 및 릴레이.** 새 모델이 나왔나요? **Let AI connect it for me**를 클릭하면 Claude Code나 Codex가 엔드포인트, 파라미터, 모델 ID를 찾아줍니다. 키는 Nomi 자체 페이지에 붙여 넣으므로 어시스턴트가 볼 수 없으며, 실제 테스트를 한 번 통과하면 목록에 등록됩니다.
- **ComfyUI** (로컬, LAN 또는 클라우드, 키 불필요). `workflow.json`(또는 내보낸 `workflow_api.json`)을 붙여 넣으면 Nomi가 해당 머신의 `/object_info`와 대조해 빠진 노드나 모델을 즉시 알려줍니다. 설치되지 않은 커스텀 노드가 필요한 워크플로는 실행되지 않습니다.

### 더 많은 기능

- **샘플 모드(Sample mode):** 먼저 저렴한 480p 샘플(예: Seedance 2.5 샘플 모드)을 뽑아 움직임과 구도를 확인한 뒤, 마음에 들면 한 번의 클릭으로 1080p HD 정식 버전을 생성하세요.
- **레이어 분리(Layer split):** 생성된 이미지를 배경과 투명 레이어로 분리해 화이트보드에서 이동, 크기 조절, 삭제, 덧그리기를 할 수 있습니다.
- **@ 레퍼런스 및 `/` 프리셋:** 프롬프트에서 `@`로 에셋을 언급하거나 에이전트 입력창에서 `/`로 스킬과 프롬프트 프리셋을 불러와 생성에 직접 참조하세요.
- **타임라인:** 생성한 이미지, 클립, 오디오, 자막을 원클릭으로 타임라인에 보내 편집하고 MP4로 내보냅니다.
- **내 에이전트 활용:** 내장 MCP 서버를 통해 Claude Code, Codex, Cursor가 Nomi를 제어하며 기존 에이전트 구독 크레딧을 그대로 재사용할 수 있습니다. [AI로 Nomi 연결하기](docs/integrate-with-your-agent-en.md)를 참고하세요.
- **온전히 내 것:** 프로젝트는 디스크 위의 일반 폴더(캔버스, 스토리보드, 타임라인, 생성된 모든 파일, 내보낸 영상)입니다. 계정 없음. 데이터 피드백은 무언가를 전송하기 전에 앱 내에서 먼저 고지합니다. 지역에 따라 기본값이 켜짐 또는 꺼짐으로 시작하며, Settings → Privacy & diagnostics에서 언제든 끌 수 있습니다. API 키, 파일, 이미지, 동영상은 절대 수집하지 않습니다.

## APIMart 참고 가격

아래 금액은 2026-12-07 기준 [APIMart 가격 페이지](https://apimart.ai/pricing)에서 확인한 예상 단가와 같은 페이지에 나란히 표시된 「공식 가격」입니다. 요금은 변동되므로 본인 계정과 앱 내 예상 금액을 기준으로 합니다. 더 많은 플래그십 모델과 출처는 [투명한 가격 페이지](https://nomiaqm.com/en/pricing)에서 확인하세요.

| 모델 · 사양 | APIMart 가격 | 공식 가격 (APIMart 가격 페이지 표기) |
|---|---|---|
| Kling 3.0 · 720p 무음 | $0.0672 / 초 | $0.084 / 초 |
| Kling 3.0 · 1080p 무음 | $0.0896 / 초 | $0.112 / 초 |
| Nano Banana Pro · 1K / 2K | $0.1072 / 장 | $0.134 / 장 |
| Nano Banana Pro · 4K | $0.192 / 장 | $0.24 / 장 |
| GPT Image 2 (공식 채널) · 이미지 출력 | $24 / 100만 토큰 | $30 / 100만 토큰 |

## 커뮤니티

- 질문, 워크플로우, 다음 계획: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- 버그 및 기능 요청: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- 릴리스 노트 및 짧은 데모: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat 사용자는 왼쪽 QR 코드를 스캔해 사용자 그룹에 참여할 수 있습니다. 그룹 코드가 만료된 경우 오른쪽 메인테이너를 **TZ857886159**로 추가하세요.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg" alt="Nomi 사용자 그룹 WeChat QR 코드" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="Nomi 메인테이너 WeChat QR 코드" width="180" /></a>
</p>

버그를 발견했나요? 코드는 공개되어 있습니다 — 오류 메시지와 [이슈 수정 프롬프트](docs/guide/codex-issue-fix-prompt-en.md)를 Claude Code 또는 Codex에 보내면 많은 경우 자동으로 패치를 만들어 줍니다. 모두가 겪는 문제라면 알려주세요. 메인라인에 반영합니다.

## 팀을 위한 서비스

실제 프로덕션 워크플로우에 Nomi를 도입하려는 팀을 위해 **맞춤 빌드**, **통합**, **AGPL 준수 배포**, **지속적인 개선**을 지원합니다. [프로젝트 상담하기](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — 양식은 공개되어 있으므로 기밀이 아닌 요약만 공유하고, 인증 정보·개인 연락처·예산 세부 사항·NDA 보호 정보는 절대 올리지 마세요.

## 개발자

Node.js 22+ 및 pnpm이 필요합니다.

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

```text
electron/    Electron main process, local runtime, storage, and model calls
src/         React + Vite + Tailwind workbench
skills/      Skill Pack v2; see docs/skill-pack-format.md
```

유용한 검사: `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

리서치 도구(Douyin / Xiaohongshu / Bilibili / X에서 크리에이터 의견을 검색)는 `TIKHUB_API_KEY` 환경 변수에서만 키를 읽습니다 — [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md)를 참고하세요.

## 기여하기

버그 보고, 기능 제안, 문서 및 코드 기여를 환영합니다. 기여자는 CLA에 서명할 필요가 없으며, 기여는 AGPL-3.0-only로 수락됩니다.

- [버그 제보하기](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [기능 요청하기](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [질문하거나 아이디어 나누기](https://github.com/aqm857886159/Nomi/discussions)

## 라이선스

현재 릴리스는 AGPL-3.0-only로 배포되며, Apache-2.0으로 공개된 과거 릴리스는 기존 라이선스를 유지합니다.

[LICENSE](LICENSE)를 참고하세요. 유료 서비스에는 AGPL을 준수하는 맞춤 개발, 통합, 배포, 교육 및 지속적인 개선이 포함될 수 있습니다. Nomi는 해당 소스 코드를 제공하지 않는 비공개 소스 배포판을 제공하지 않습니다.
