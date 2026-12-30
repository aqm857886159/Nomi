<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="../../docs/assets/readme/en/hero.webp" alt="Nomi: 구독료 없는 프로급 AI 비디오 캔버스." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — 구독료 없는 프로급 AI 비디오 캔버스</h1>

<p align="center">
  내 릴레이, API 키 또는 로컬 ComfyUI를 연결하세요. 대본부터 최종 컷까지 한곳에서 완성하고, 선택한 모델 채널에만 비용을 지불합니다.<br />
  오픈소스(AGPL-3.0-only), 로컬 우선, macOS 및 Windows 지원.
</p>

<p align="center">
  <a href="#다운로드"><b>다운로드</b></a> ·
  <a href="#할-수-있는-일">v0.25.0 주요 기능</a> ·
  <a href="#mcp-및-개발자-빠른-시작">MCP &amp; CLI</a> ·
  <a href="https://nomiaqm.com/en/">웹사이트</a> ·
  <a href="https://nomiaqm.com/en/features">기능</a> ·
  <a href="https://nomiaqm.com/en/models">모델</a> ·
  <a href="https://nomiaqm.com/en/pricing">가격 정책</a> ·
  <a href="https://nomiaqm.com/en/quickstart">빠른 시작</a> ·
  <a href="https://nomiaqm.com/en/docs">문서</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">릴리스 노트</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit 미러</a> ·
  <a href="#커뮤니티">커뮤니티</a>
  <br />
  <a href="../../README.md">English</a> ·
  <a href="../../README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="최신 릴리스" /></a>
  <a href="../../docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/highlight-v0.25.0-1a1816" alt="v0.25.0 하이라이트" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="플랫폼" />
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="라이선스" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90초 전체 소개 영상 보기 (01:30 · 사운드 포함)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 바로 보기</a> ·
  <a href="https://nomiaqm.com/?film=1#film">중국어판 (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film">
    <img src="../../docs/assets/nomi-overview-en.gif" alt="Nomi v0.25.0 애니메이션 개요: 모델 가격 비교, 전송 버튼 옆 샷별 예상 비용, 캔버스 워크플로 및 타임라인" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 한눈에 보기</b> — 클릭해서 <a href="https://nomiaqm.com/en/?film=1#film">사운드 포함 90초 전체 영상</a>을 보거나 <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4를 바로 스트리밍</a>하세요.</sub>
</p>

## 한눈에 보기

- **소개:** 데스크톱용 프로급 AI 비디오 캔버스입니다. 스토리를 샷 단위로 나누고, 3D 카메라 워킹을 연출한 뒤, 샷마다 키프레임과 영상을 생성해 멀티트랙 타임라인에 배치하고 MP4로 내보냅니다.
- **가격:** Nomi 자체는 무료입니다. Nomi 계정도, 구독료도 없습니다. 내 API 키(BYOK) 또는 종량제 계정(내장 APIMart 등)을 연결하고, 비용을 지불하기 *전*에 예상 비용을 미리 확인한 뒤 선택한 모델 채널에만 결제하세요. 비용이 드는 작업은 매번 승인을 받으며, 승인한 내용이 그대로 전송됩니다.
- **120개 이상의 모델 및 맞춤 라우팅:** Seedance 2.5, Kling 3.0 / 4.0, Veo 3.1, Wan 3.0, MiniMax H3 / H3 Max, MAGI-2, HappyWan, Nano Banana 3 & 2, GPT Image 2.6, Seedream 5.0 / 5.5, Suno V6을 포함한 125개 내장 모델을 지원합니다. 내장 APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub, 모든 OpenAI 호환 릴레이, 로컬 및 클라우드 ComfyUI 워크플로 가져오기로 연결할 수 있습니다.
- **에이전트 & MCP:** 내장 캔버스 에이전트 오케스트레이션과 로컬 MCP 서버를 통해 Claude Code, Codex, Cursor, Claude Desktop, WorkBuddy가 배치별 승인 하에 안전하게 샷을 구성하고, 프로젝트를 점검하며, 워크플로를 실행할 수 있습니다.
- **로컬 우선 및 투명한 진단:** Nomi 계정이 필요 없으며 프로젝트, 프롬프트, 암호화된 API 키는 로컬 디스크에 저장됩니다. 기본적인 익명 오류 및 상태 진단은 전송 전에 앱 내에서 먼저 안내되며(지역에 따라 기본 켜짐 또는 옵트인으로 시작), **Settings → General → Privacy & diagnostics**에서 언제든 끌 수 있습니다. API 키, 사용자 파일, 이미지, 동영상은 절대 수집하지 않습니다.
- **플랫폼 및 라이선스:** macOS(Apple Silicon 및 Intel)와 Windows; 2026-08-01부터 `AGPL-3.0-only`(v0.18.1 이하 릴리스는 `Apache-2.0` 유지).
- **이름 안내:** 이 Nomi는 AI 비디오 앱이며, nomi.ai의 AI 동반자 챗봇 Nomi와는 무관합니다.
- **nomiaqm.com 둘러보기:** [기능](https://nomiaqm.com/en/features) · [모델](https://nomiaqm.com/en/models) · [프롬프트](https://nomiaqm.com/en/prompts) · [스킬](https://nomiaqm.com/en/skills) · [가격 정책](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [빠른 시작](https://nomiaqm.com/en/quickstart) · [문서](https://nomiaqm.com/en/docs) · [릴리스 노트](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](../../docs/release-notes/v0.25.0.md) · [Changelog](../../CHANGELOG.md))

## 다운로드

최신 빌드는 [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest)에 게시됩니다 — 이번 마일스톤의 전체 변경 사항은 [v0.25.0 릴리스 노트](../../docs/release-notes/v0.25.0.md)에서 확인하세요.

| 운영체제 | 빌드 | 다운로드 |
|---|---|---|
| macOS | Apple Silicon (`arm64`) | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel (`x64`) | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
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

1. **모델 연결하기.** 내장 APIMart를 골라 키 하나만 붙여 넣거나, 내 릴레이·OpenAI 호환 엔드포인트·로컬 또는 클라우드 ComfyUI를 추가하세요. 직접 설정하기 번거롭다면 [AI로 Nomi 연결하기](../../docs/integrate-with-your-agent-en.md)를 Claude Code나 Codex에 전달하세요.
2. **만들고 싶은 영상 말하기.** 에이전트 패널에 입력하거나 스토리보드에서 스토리로 시작하세요.
3. **연출하고 내보내기.** 마음에 드는 테이크를 남기고 타임라인을 다듬어 MP4로 내보내세요.

> **안내:** APIMart 링크에는 추천 코드가 포함되어 있습니다. 언제나 자신의 키로 제공사에 직접 결제합니다. Nomi는 추론을 프록시하거나 재판매하지 않으며, 모든 제공사는 원하는 엔드포인트로 교체할 수 있습니다.

더 보기: [빠른 시작](https://nomiaqm.com/en/quickstart) · [기능](https://nomiaqm.com/en/features) · [모델](https://nomiaqm.com/en/models) · [프롬프트](https://nomiaqm.com/en/prompts) · [스킬](https://nomiaqm.com/en/skills) · [가격 정책](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [첫 모델 연결하기(영어)](../../docs/guide/model-connection-en.md) · [사용자 가이드](../../docs/user-guide.md) · [제공사 연동](../../docs/provider-integration.md)

## 스폰서

스폰서의 후원으로 Nomi는 무료 오픈소스로 유지됩니다. 스폰서십이 기본 배치나 강제 경로를 사는 일은 없습니다. 사용자가 직접 선택한 것만 자신의 키로 연결하고 직접 결제합니다. [여기에 소개되고 싶으신가요?](#커뮤니티)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/runninghub-logo-dark.png" /><img src="../../docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 하나의 API로 400개 이상의 주요 AI 모델(Seedance, Kling, MiniMax, Nano Banana, Veo 등 8,000개 이상 버전)에 접근하며, 높은 동시성, 종량제 탄력 과금, 종단 간 암호화, 무료 API 테스트를 지원합니다. Nomi에는 이미 선택형 제공사로 내장되어 있어 본인의 Enterprise-Shared API 키를 붙여 넣기만 하면 바로 쓸 수 있습니다. <b><a href="https://www.runninghub.ai/call-api?source=github">무료 API 테스트 →</a></b> (할인 및 무료 테스트 문의: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Nomi를 후원해 준 RunningHub에 감사드립니다!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/metaso-logo-dark.png" /><img src="../../docs/media/sponsors/metaso-logo-light.png" alt="Metaso" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">동영상 생성 API｜Metaso</a></b><br />【MiniMax H3】 GPU 8,000개로 초당 0.01위안부터 동영상을 생성할 수 있습니다. 768p는 ¥0.01/s부터, 1080p는 ¥0.016/s부터 시작합니다. OpenAI 호환 API와 ComfyUI를 지원하며, 30초 동영상을 한 번에 생성할 수 있습니다. 로컬에서 직접 운영하는 것보다 저렴합니다.<br />【HappyWan】 기간 한정 42% 할인!<br />🎁 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi 전용 링크</a></b>로 가입하면 보너스 크레딧과 특별 할인 혜택을 받을 수 있습니다.<br /><i>Nomi에는 아직 Metaso용 내장 프리셋이 없습니다. OpenAI 호환 엔드포인트로 직접 추가하거나 <b>Let AI connect it for me</b>를 클릭하세요. 버튼을 클릭하면 Claude Code 또는 Codex가 사용자의 키로 연결을 설정합니다. Nomi를 후원해 주신 Metaso에 감사드립니다!</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="../../docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 비디오 및 멀티 이미지 레퍼런스 생성에 특화된 API 플랫폼입니다. Seedance 2.0 / 2.5, Wan 3, MiniMax 등 주요 모델을 OpenAI 호환 종량제 방식으로 제공합니다. Nomi에는 아직 내장 프리셋이 없지만, <b>Let AI connect it for me</b>를 클릭하면 Claude Code 또는 Codex가 내 키로 연결해 줍니다. Nomi를 후원해 준 Gway에 감사드립니다! <i>(Gway 링크에는 추천 코드가 포함되어 있습니다.)</i></td>
</tr>
</table>

## 할 수 있는 일

### 1. 무한 스토리보드 & 생성 캔버스

<img src="../../docs/assets/readme/en/storyboard.webp" alt="스토리보드 표: 한 줄에 한 샷씩 프롬프트, 모델, 길이를 배치하고 상단에 레퍼런스 바를 둠" width="100%" />

- **구조화된 스토리보드 표:** 한 줄에 한 샷씩 프롬프트, 모델, 길이, 화면비를 관리하고, 상단 레퍼런스 바("Keep consistent across shots")에 캐릭터·배경·소품 레퍼런스 카드를 고정해 모든 샷에서 일관되게 참조합니다.

<img src="../../docs/assets/readme/en/canvas.webp" alt="6개의 샷 노드가 있는 생성 캔버스" width="100%" />

- **프레임 그룹화 및 다중 레퍼런스 연결:** 무한 캔버스 위에서 샷 노드를 자유롭게 연결하고 분기하며 그룹으로 묶고, 프롬프트 안에서 `@`로 프로젝트 에셋을 바로 언급하며, 노드 버전 히스토리에 생성된 모든 테이크를 보존합니다.

<img src="../../docs/assets/readme/en/list.webp" alt="리스트 뷰: 같은 샷을 카드로 정렬하고 Generate all 제공" width="100%" />

- **캔버스와 리스트 뷰 동기화:** **Generate** 옆 아이콘을 한 번 클릭해 공간 배치형 캔버스와 카드형 전체 보기를 자유롭게 전환할 수 있습니다.

<img src="../../docs/assets/readme/en/price.webp" alt="전송 버튼 옆 예상 비용 칩과 툴팁" width="100%" />

- **지출 *전* 비용 미리보기 및 샘플 모드:** 전송 버튼 옆에 지원되는 APIMart 모델의 실행 전 예상 비용을 표시합니다(크레딧·위안화·달러 단위 전환 가능, 비용이 드는 작업은 매번 승인을 받으며, 승인한 내용이 그대로 전송됨). **샘플 모드(Sample Mode)**(`Seedance 2.5` 샘플 모드 등)를 사용하면 먼저 저렴한 480p 초안으로 테스트한 뒤 원클릭으로 1080p HD로 업그레이드할 수 있습니다.

<img src="../../docs/assets/readme/en/agent.webp" alt="에이전트 권한 메뉴: Ask first 및 Auto-run" width="100%" />

- **명시적인 지출 권한:** 내장 에이전트가 비용을 사용하는 방식을 직접 고릅니다.
  - **Ask first** (기본값). 텍스트 수정이나 노드 배치처럼 되돌릴 수 있는 편집은 바로 진행합니다. 생성이 발생하거나 되돌릴 수 없는 작업은 먼저 사용자의 확인을 기다립니다.
  - **Auto-run**. 매번 확인하지 않고 즉시 생성을 시작합니다. 한 샷이 계속 실패하거나 계획 밖의 생성이 발생하면 멈추고 사용자에게 묻습니다. 언제든 Stop을 누를 수 있습니다. 문서의 스토리보드 계획에서 생성할 때는 배치당 한 번씩 확인합니다. 이 모드에서도 되돌릴 수 없는 작업은 매번 확인합니다.

### 2. BYOK / 종량제로 120개 이상의 비디오·이미지·오디오 모델 사용

<img src="../../docs/assets/readme/en/comfyui.webp" alt="설정: 로컬 또는 클라우드 ComfyUI 및 커스텀 워크플로 가져오기" width="100%" />

- **비디오·이미지·오디오 125개 모델 내장:** **Seedance 2.5**, **Kling 3.0 / 4.0**, **Veo 3.1**, **Wan 3.0**, **MiniMax H3 / H3 Max**, **MAGI-2**, **HappyWan**, **Nano Banana 3 & 2**, **GPT Image 2.6**, **Seedream 5.0 / 5.5**, **Suno V6** 등을 바로 사용할 수 있습니다.
- **원하는 채널 또는 커스텀 엔드포인트:** 내장 APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub뿐 아니라 모든 OpenAI 호환 릴레이를 지원합니다. **Let AI connect it for me**를 클릭하면 Claude Code나 Codex가 엔드포인트와 파라미터 계약을 찾아주고, 사용자는 Nomi 자체 창에 키만 붙여 넣으면 됩니다.
- **로컬 또는 클라우드 ComfyUI 워크플로 가져오기:** 키 없이 표준 `workflow.json`이나 내보낸 `workflow_api.json`을 붙여 넣으세요. Nomi가 실행 전 해당 호스트의 `/object_info`와 대조해 노드와 체크포인트를 검증합니다.
- 전체 [모델 카탈로그](https://nomiaqm.com/en/models), [투명한 가격](https://nomiaqm.com/en/pricing), [프롬프트 라이브러리](https://nomiaqm.com/en/prompts)를 살펴보세요.

### 3. 3D-BOX 디렉터 & 레이어 분리

- **3D-BOX 디렉터(`director` 노드):** 3D 뷰포트 안에서 캐릭터, 소품, 조명, 카메라를 배치하고 키프레임/웨이포인트 카메라 이동 경로와 실측 샷 크기·움직임을 연출한 뒤, 3D-BOX 프리비즈 결과를 스테이징 또는 카메라 모션 레퍼런스로 바로 연결할 수 있습니다(`create_staging_reference` / `create_camera_move`).
- **레이어 분리(Layer Split):** 완성된 이미지(`Seedream 5.5` 레이어 분리)를 기본 레이어와 개별 투명 레이어로 분해하고, 내장 화이트보드에서 각 레이어를 이동, 모서리 크기 조절, 삭제하거나 덧그릴 수 있습니다.

### 4. 실제 멀티트랙 타임라인 & MP4 내보내기

- **멀티트랙 편집:** 승인한 프레임, 비디오 클립, 오디오, 자막을 원클릭으로 타임라인(`image`, `video`, `audio`, 자막 트랙)에 올릴 수 있습니다.
- **오디오 파형 & 자동 화면비:** ±10초 건너뛰기로 탐색하고 자막 줄을 클릭해 피크 파형 위치로 바로 이동하며, 처음 추가한 세로형 또는 정사각형 클립에 맞춰 `9:16` / `1:1` 비율을 자동 조정하고, 프로젝트의 `exports/` 폴더로 로컬 MP4를 바로 내보냅니다.

### 5. MCP & 에이전트 오케스트레이션

- **내장 에이전트 + 슬래시 칩:** 에이전트 입력창에서 `/`를 입력해 스킬과 프롬프트 프리셋을 붙일 수 있으며, 프레임 검사를 실행할 수 없을 때는 묵인하고 통과 처리하는 대신 정직하게 `Not checked` 샷 검증 알림을 표시합니다.
- **외부 MCP 서버:** **Claude Code**, **Codex**, **Cursor**, **Claude Desktop**, **WorkBuddy**가 프로젝트를 생성하고 대본·스토리보드·캔버스를 편집하며 미디어를 확인하고 워크플로를 실행할 수 있으며, 예산 승인·샷별 비용 확인·최종 내보내기는 항상 Nomi 내부에서 통제됩니다.

## Nomi vs. 클라우드 구독형 플랫폼

*`2026-12-10` 기준 구조 비교 스냅샷입니다.*

| 비교 항목 | Nomi (로컬 데스크톱) | 클라우드 구독형 AI 비디오 플랫폼 |
|---|---|---|
| **요금 모델** | 무료 데스크톱 앱 (`$0` 구독료) + BYOK 또는 채널 직접 종량제; 전송 전 예상 비용 미리보기 | 월간 플랫폼 구독료 및/또는 플랫폼 크레딧 마진 부과 |
| **프로젝트 저장** | 내 디스크의 일반 로컬 폴더(대본, 스토리보드, 캔버스, 미디어, 내보내기 파일) | 클라우드 계정 및 플랫폼 워크스페이스 종속 |
| **모델 및 파이프라인 선택** | 125+ 내장 모델 + OpenAI 호환 릴레이 + 로컬/클라우드 ComfyUI 워크플로 가져오기 | 플랫폼이 선정한 모델만 사용 가능 |
| **외부 에이전트 제어 (MCP)** | Claude Code, Codex, Cursor, Claude Desktop, WorkBuddy용 네이티브 MCP 서버 | 닫힌 웹 UI |
| **타임라인 & MP4 내보내기** | 내장 멀티트랙 타임라인(비디오, 이미지, 오디오 파형, 자막) & 로컬 MP4 내보내기 | 플랜별 차등(길이 제한, 워터마크, 해상도 제한 등) |
| **소스 및 라이선스** | 오픈소스 (`AGPL-3.0-only`) | 독점 비공개 소스 SaaS |

*내 API 키를 통해 호출한 클라우드 추론 비용은 여전히 본인이 설정한 제공사를 통해 청구됩니다. Nomi 자체는 구독료나 생성당 수수료를 받지 않습니다.*

## MCP 및 개발자 빠른 시작

Nomi 안에서 외부 AI 코딩 어시스턴트를 원클릭으로 연결하세요: **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** (**Claude Code**, **Codex**, **Cursor**, **Claude Desktop**, **WorkBuddy**를 지원하며 기존 설정을 `.nomi-backup`으로 자동 백업하고 다른 MCP 서버를 그대로 유지합니다).

```bash
# 1. Nomi의 Settings → Automation & permissions → External AI assistants (MCP protocol)에서 연결하고,
#    Claude Code를 재시작한 뒤 실제 MCP 핸드셰이크를 확인합니다:
claude mcp list

# 2. 소스 체크아웃에서 바로 쓰는 선택형 순수 Node CLI (조회 + 생성):
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

다른 MCP 호스트(Cline, Windsurf 등)의 경우 같은 화면의 **Generic MCP client setup**을 열어 현재 머신에 맞는 정확한 설정 형식을 복사하세요:

```json
{
  "mcpServers": {
    "nomi": {
      "command": "<Nomi Helper path>",
      "args": ["<mcpNodeLauncher.js path>"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NOMI_MCP_STDIO": "1"
      }
    }
  }
}
```

> **이 스니펫을 직접 타이핑하지 말고 반드시 Nomi에서 복사하세요:** Nomi는 지원하는 호스트마다 머신 서명이 포함된 `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF` 항목을 생성하므로, API 키를 노출하지 않고도 신뢰할 수 있는 어시스턴트를 안전하게 실행할 수 있습니다.

참고 자료: [빠른 시작](https://nomiaqm.com/en/quickstart) · [스킬](https://nomiaqm.com/en/skills) · [문서](https://nomiaqm.com/en/docs) · [MCP 클라이언트 연결](https://nomiaqm.com/en/docs/mcp/connect-clients) · [모델](https://nomiaqm.com/en/models) · [CLI + MCP 가이드](../../docs/guide/capability-core-cli-mcp.md) · [AI로 Nomi 연결하기](../../docs/integrate-with-your-agent-en.md).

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

QR 코드를 스캔해 WeChat 사용자 그룹에 참여하세요(그룹 코드가 만료되면 메인테이너 코드가 표시됩니다. **TZ857886159**를 추가하면 그룹에 초대해 드립니다).

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="Nomi 사용자 그룹 WeChat QR 코드" width="200" />
</p>

버그를 발견했나요? 코드는 공개되어 있습니다 — 오류 메시지와 [이슈 수정 프롬프트](../../docs/guide/codex-issue-fix-prompt-en.md)를 Claude Code 또는 Codex에 보내면 많은 경우 자동으로 패치를 만들어 줍니다. 모두가 겪는 문제라면 알려주세요. 메인라인에 반영합니다.

## 팀을 위한 서비스

실제 프로덕션 워크플로우에 Nomi를 도입하려는 팀을 위해 **맞춤 빌드**, **통합**, **AGPL 준수 배포**, **지속적인 개선**을 지원합니다. [프로젝트 상담하기](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — 양식은 공개되어 있으므로 기밀이 아닌 요약만 공유하고, 인증 정보·개인 연락처·예산 세부 사항·NDA 보호 정보는 절대 올리지 마세요.

## 개발자

Node.js 24.15+ 및 pnpm이 필요합니다.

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

리서치 도구(Douyin / Xiaohongshu / Bilibili / X에서 크리에이터 의견을 검색)는 `TIKHUB_API_KEY` 환경 변수에서만 키를 읽습니다 — [`docs/research/tikhub-api-notes.md`](../../docs/research/tikhub-api-notes.md)를 참고하세요.

## 기여하기

버그 보고, 기능 제안, 문서 및 코드 기여를 환영합니다. 기여자는 CLA에 서명할 필요가 없으며, 기여는 AGPL-3.0-only로 수락됩니다.

- [버그 제보하기](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [기능 요청하기](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [질문하거나 아이디어 나누기](https://github.com/aqm857886159/Nomi/discussions)

## 라이선스

현재 릴리스는 AGPL-3.0-only로 배포되며, Apache-2.0으로 공개된 과거 릴리스는 기존 라이선스를 유지합니다.

[LICENSE](../../LICENSE)를 참고하세요. 유료 서비스에는 AGPL을 준수하는 맞춤 개발, 통합, 배포, 교육 및 지속적인 개선이 포함될 수 있습니다. Nomi는 해당 소스 코드를 제공하지 않는 비공개 소스 배포판을 제공하지 않습니다.
