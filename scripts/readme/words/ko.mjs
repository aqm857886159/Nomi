import { keep } from './keep.mjs'

export default {
  file: 'docs/readme/README.ko.md',
  language: '한국어',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: '제품 사진 한 장으로,<br>광고 영상 한 편',
  lede: '캔버스에서 장면을 만들고 타임라인에서 편집합니다. 앱&nbsp;하나로&nbsp;끝납니다.<br>구독 없이, 쓴&nbsp;모델&nbsp;값만&nbsp;냅니다.<br>무료 오픈소스. 영상은 내&nbsp;컴퓨터에&nbsp;저장됩니다.',
  download: { mac: 'Mac용 다운로드', windows: 'Windows용 다운로드' },
  links: { film: 'Nomi&nbsp;소개&nbsp;영상', intel: 'Intel&nbsp;Mac용', guide: '설치&nbsp;안내' },
  coverAlt: '클라이언트가 수정을 요청해도 그 장면만 다시 찍으면 됩니다. 향수 광고와 타임라인: 3번 장면에서 같은 향수병의 배경이 빙하에서 화산으로 바뀝니다.',
  films: { tempo: '손목시계', apex: '스포츠카', roast: '커피', ember: '향수' },
  adAlt: '핸드크림 제품 사진 한 장, 그 사진으로 만든 세 장면, 자막이 들어간 세로형 완성 광고.',
  adPrice: ({ roughUsd, tier }) => `제품 사진 한 장과 세 장면을 만드는 데 든&nbsp;돈은&nbsp;약&nbsp;${roughUsd}&nbsp;(${tier})`,
  nav: { made: '제작&nbsp;과정', can: '더&nbsp;할&nbsp;수&nbsp;있는&nbsp;일', cost: '비용', download: '다운로드', questions: '자주&nbsp;묻는&nbsp;질문', sponsors: '스폰서', community: '커뮤니티' },
  headings: {
    made: '이 영상들을 만든 방법', can: '더 할 수 있는 일', cost: '드는 비용', download: '다운로드와 설치', guide: '설치 안내', after: '설치한 다음',
    questions: '자주 묻는 질문', sponsors: '스폰서', community: '커뮤니티', teams: '팀을 위한 서비스', developers: '개발자', license: '기여와 라이선스',
  },
  made: {
    note: ({ roughUsd }) => `**핸드크림 광고**(다운로드 버튼 아래 영상)는 실제로 Nomi에서 만들었습니다. 다섯 번 말했고, 제품 사진과 세 장면은 모두 AI가 생성했으며, 처음 한 번 만드는 데 약 ${roughUsd}가 들었습니다([계산은 아래에 있습니다](#드는-비용)). 그 뒤로 두 가지를 바꿨습니다. 마지막 장면을 같은 제품 사진으로 다시 만들어 가장자리를 잘라 냈고, 음악은 상업용으로도 무료인 곡으로 바꿨습니다. 프로젝트가 앱에 들어 있으니 직접 열어 볼 수 ${keep('있습니다.')}

**손목시계, 스포츠카, 커피, 향수 영상**은 앱을 어떻게 쓰는지 보여 주려고 만든 90초짜리 데모입니다. 프로젝트, 소재, 일부 어시스턴트 답변, 비용 숫자는 미리 준비한 것입니다. 영상 속 광고는 3D 렌더링, 합성, AI 생성을 섞은 것이고 처음부터 끝까지 Nomi에서 만든 것이 아니니, 핸드크림 광고의 비용으로 짐작하지 마세요.

화면은 모두 실제 Nomi이고, 기다리는 시간은 잘라 냈습니다. 실제 기능과 가격은 사용하는 버전과 모델에&nbsp;따라&nbsp;다릅니다.`,
    said: `핸드크림 광고를 만들 때 Nomi에게 한 다섯 마디 중 처음 두 마디입니다.`,
    opening: () => [
      `“冬禾”라는 핸드크림을 팔아요. 흰색 금속 튜브에 짙은 초록색 뚜껑이에요. 아직 제품 사진이 없으니 먼저 흰 배경으로 한 장 ${keep('만들어 줘…')}`,
      '그 사진으로 TikTok에 올릴 15초 세로 광고를 만들어 줘. 겨울에 건조하고 갈라진 손으로 시작해서, 크림을 펴 바르는 질감, 마지막은 제품과 한 문장으로…',
    ],
    canvas: '**캔버스에서는** 제품 사진이 세 장면 모두에 연결됩니다. 그래서 제품이 나오는 곳마다 같은 튜브입니다.',
    canvasAlt: 'Nomi 캔버스: 핸드크림 제품 사진이 건조한 손, 크림을 짜는 손, 창가에 세워진 제품의 세 장면에 연결되어 있다.',
    edit: ({ filmSeconds }) => `**타임라인에서는** 세 장면과 자막, 음악을 ${filmSeconds}초로 편집해 두어 바로 내보낼 수 있습니다.`,
    editAlt: 'Nomi 편집 화면: 위에는 완성된 세로 광고, 아래 타임라인에는 자막, 세 장면, 음악이 놓여 있다.',
    yours: (site) => `Nomi를 설치하고 열면 가장 먼저 보이는 것이 이 프로젝트입니다. 자막을 바꾸거나 내 사진으로 바꾸는 데는 돈이 들지 않습니다. 마음에 안 드는 장면은 [그 장면만 다시 만들면 됩니다](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: [keep('하고 싶은 일'), 'Nomi에서는'],
    rows: (site) => [
      ['모든 장면에서 제품과 인물을 똑같이 유지하기', `각각 참조 이미지를 한 장씩 정해 두면, 나오는 장면마다 자동으로 쓰입니다. [방법 보기(영어)](${site}/docs/guides/consistent-product-character)`],
      ['먼저 싸게 시험해 보기', '일부 비디오 모델에는 샘플 모드가 있습니다. 480p로 움직임과 구도를 확인하고, 마음에 들면 클릭 한 번으로 고화질을 만듭니다.'],
      [`카메라 위치와 움직임을 직접 정하기`, `3D 장면에 인물, 소품, 조명, 카메라를 놓고 그 한 프레임이나 카메라 움직임을 모델에 참조로 줍니다. 앱에서는 3D-BOX라고 부릅니다.`],
      ['이미지의 한 부분만 고치기', '이미지를 레이어로 나눠 한 레이어만 옮기고, 줄이고, 지우고, 덧그립니다. 결과는 새 버전으로 저장됩니다.'],
      ['번거로운 일은 어시스턴트에게 맡기기', '원고를 읽고 장면을 나누고, 그림과 영상을 만들고, 타임라인에 배열합니다. 기본 설정에서는 돈이 들기 전에 먼저 묻습니다.'],
      ['같은 곳에서 끝까지 마무리하기', '비디오, 이미지, 음악, 자막이 각자의 트랙에 놓입니다. 세로, 정사각형, 가로 모두 MP4로 내보냅니다.'],
      [`이미 쓰고 있는 모델 쓰기`, `APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub가 내장되어 있습니다. 내 컴퓨터나 클라우드의 ComfyUI도 연결되고, 다른 제공사도 [대부분 됩니다](#자주-묻는-질문).`],
    ].map(([want, how]) => [want.split(' ').map(keep).join(' '), how]), // 左栏窄，韩文会断在词中间，按词捆住
    models: (site) => `비디오, 이미지, 오디오 모델 내장: Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream, Suno 등. [전체 ${keep('모델 보기')}](${site}/models)`,
    more: (site) => `[전체 기능](${site}/features) · [프롬프트](${site}/prompts) · [스킬](${site}/skills) · [가이드](${site}/docs) (영어)`,
  },
  cost: {
    free: `Nomi는 무료입니다. 계정을 만들 필요도, 구독료도 없습니다. 돈이 드는 것은 AI 모델뿐입니다. 모델 제공사 사이트에 내 계정을 만들고 그곳에 직접 냅니다. 제공사가 주는 키(글자와 숫자로 된 문자열)를 Nomi에 붙여 넣으면, Nomi가 내 계정으로 그림과 영상을 만듭니다. [키 받는 법](#설치한-다음)`,
    example: `핸드크림 광고의 그림과 영상을 처음부터 끝까지 한 번 만들면 이렇습니다.`,
    head: ['항목', '계산', '비용'],
    photo: ['제품 사진', '1장'],
    shots: ({ shots, seconds, tier, rate }) => [`세 장면, Seedance 2.0 mini, ${tier}`, `${shots}장면 × ${seconds}초 ×&nbsp;${rate}`],
    total: '합계',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `다시 만들기는 따로 듭니다. 어시스턴트와의 대화도 따로이고, 그때 다섯 마디는 ${chatModel}로 정가 기준 약 ${chat}였습니다.`,
    after: ({ higherTier, higherUsd, asOf }) => `영상을 ${higherTier}로 만들면 같은 내용이 약 ${higherUsd}입니다. 비디오 단가는 ${asOf('ko-KR')} APIMart 공개 가격이고, 제품 사진은 실제로 청구된 금액입니다. 가격은 바뀌므로 앱에 표시되는 예상 비용을 기준으로&nbsp;하세요.`,
    consent: '내장 APIMart를 쓰면 보내기 버튼 옆에 예상 비용이 표시됩니다. 기본 설정에서는 승인하기 전까지 돈이 들지 않으며, 승인한 내용이 그대로 전송됩니다.',
    disclosure: `**안내:** 언제나 내 키를 쓰고 제공사에 직접 냅니다. Nomi는 중간에 끼거나 되팔지 않으며, 어느 제공사든 내가 고른 곳으로 바꿀 수 있습니다. 이 페이지의 APIMart 링크에는 추천 코드가 들어 있습니다.`,
    more: (site) => `[가격표](${site}/pricing) · [비용 계산기](${site}/tools/ai-video-cost-calculator) (영어)`,
  },
  install: {
    latest: (site) => `파일 이름을 누르면 최신 버전이 내려받아집니다. 버전마다 바뀐 점은 [업데이트 기록](${site}/changelog)(영어)에 있습니다.`,
    head: ['운영체제', '빌드', '다운로드'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Linux, Windows arm64, macOS 유니버설 설치 파일은 현재 배포하지 않습니다. 앱 화면은 영어와 중국어로 제공됩니다.',
    unsigned: '설치 파일에 아직 서명이 없어서 처음 열 때 시스템이 막습니다. 사용하는 시스템의 안내를 펼쳐 그대로 허용해 주세요.',
    mac: { title: `macOS에서 처음 실행할 때`, before: `현재 macOS 빌드는 **Apple Developer ID 서명 및 공증(Notarization)이 되어 있지 않아** 처음 실행 시 macOS가 차단할 수 있습니다. 위 직접 다운로드나 공식 Nomi 웹사이트 및 GitHub 저장소의 링크만 사용하세요.

1. 맞는 DMG를 내려받아 열고 창 안의 **Nomi**를 **Applications** 폴더로 드래그합니다.
2. Applications에서 Nomi를 엽니다. macOS가 **“Nomi” Not Opened**라고 표시하면 **Done**을 누르고, **System Settings → Privacy & Security**를 열어 **Security**로 스크롤한 뒤 Nomi 안내 옆의 **Open Anyway**를 클릭해 승인하세요. macOS 15부터는 오른쪽 클릭 후 **Open**을 선택해도 이 경고를 통과할 수 없습니다(macOS 14 이하에서는 계속 동작합니다).

macOS가 Nomi가 “손상됨”이라고 표시하는 경우에 한해, 먼저 설치 파일이 공식 Nomi 링크에서 받은 것인지 확인한 뒤 아래 명령을 실행하세요.`, after: `Gatekeeper를 전역으로 비활성화하지 마세요. 업데이트할 때는 맞는 DMG를 내려받고 Nomi를 종료한 뒤 새 Nomi를 Applications로 드래그해 **Replace**를 선택하세요.` },
    windows: { title: `Windows에서 처음 실행할 때`, body: `설치 파일에는 Authenticode 서명이 없습니다. SmartScreen 창에서 **More info** → **Run anyway**를 선택하세요.` },
    slow: '**다운로드가 느린가요?** 위의 버튼과 표는 nomiaqm.com에서 내려받습니다. 중간에 멈추면 처음부터 다시 받지 말고 브라우저의 다운로드 목록에서 이어받으세요. 그래도 끝나지 않으면 [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)에 알려 주세요.',
    after: ({ signup }) => [
      '**함께 들어 있는 핸드크림 영상을 여세요.** 자막을 하나 바꾸고 재생해 보세요. 가입도 결제도 필요 없습니다.',
      [
        `**모델을 연결하면 새 장면을 만들 수 있습니다.** Nomi에서 **Connect**를 누르세요. 내장된 APIMart 하나면 충분합니다. 계정 하나로 이미지, 영상, 음악을 모두 만듭니다. 세 단계입니다.`,
        `**가입하기.** [APIMart](${signup})에서 계정을 만드세요. 이미 있으면 로그인하세요.`,
        `**충전하기.** 공식 사이트에는 Visa, Mastercard, Alipay, PayPal이 나와 있고, 쓸 수 있는 수단은 지역에 따라 다릅니다. 월 요금은 없고 쓴 만큼 빠져나갑니다. 쓰지 않은 돈은 충전한 뒤 7일 안에 환불을 신청할 수 있습니다.`,
        `**키 받기.** APIMart의 **API Keys** 페이지에서 키를 만들고 \`sk-\`로 시작하는 문자열을 복사하세요. Nomi로 돌아와 **Connect APIMart** 화면의 **After step 3, paste your key here** 칸에 붙여 넣으세요. 키는 내 컴퓨터에만 저장됩니다.`,
      ],
      `**만들고 싶은 것을 말하세요.** 어시스턴트에게 말하거나 스토리보드 표에 이야기를 쓰면서 시작하세요. 마음에 드는 테이크를 남겨 순서를 맞추고 MP4로 내보내세요.`,
    ],
    more: (site) => `[빠른 시작](${site}/quickstart) · [가이드](${site}/docs) (영어)`,
  },
  questions: [
    [`내장되지 않은 제공사도 쓸 수 있나요?`, `대부분 됩니다. OpenAI 호환 API와 ComfyUI는 바로 연결됩니다. 그 밖에는 **Let AI connect it for me**를 누르면 Claude Code나 Codex가 제공사 문서를 읽습니다. 키는 Nomi 안에서 직접 붙여 넣으므로 AI는 볼 수 없습니다. [단계별 안내(영어)](docs/guide/model-connection-en.md). 그래도 안 되면 키를 빼고 오류를 [Issues](https://github.com/aqm857886159/Nomi/issues)에 올려 주세요.`],
    ['내 파일은 어디에 있나요?', '프로젝트 폴더, 프롬프트, 암호화된 API 키는 내 디스크에 저장됩니다. 기본적인 익명 오류 및 상태 진단은 전송 전에 앱 내에서 먼저 안내되며(지역에 따라 기본 켜짐 또는 옵트인으로 시작), **Settings → General → Privacy & diagnostics**에서 언제든 끌 수 있습니다. API 키, 사용자 파일, 이미지, 동영상은 절대 수집하지 않습니다.'],
    ['월 구독 웹 도구와 무엇이 다른가요?', '앱은 무료 오픈소스이고, 프로젝트는 내 디스크에 있는 평범한 폴더입니다. 모델은 직접 고르고, 매달 내는 대신 쓴 만큼만 냅니다.'],
    ['nomi.ai와 같은 건가요?', '아니요. 그쪽은 AI 친구 채팅이고, 이 Nomi는 AI 비디오 앱입니다.'],
  ],
  sponsors: {
    lede: `스폰서 덕분에 Nomi는 무료 오픈소스로 남을 수 있습니다. 후원한다고 Nomi의 기본값이 되지는 않습니다. 어디에 연결할지는 직접 고르고, 내 키로 직접 냅니다. 아래 가격은 스폰서가 직접 쓴 것입니다. [여기에 소개되고 싶으신가요?](#커뮤니티)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 하나의 API로 400개 이상의 주요 AI 모델(Seedance, Kling, MiniMax, Nano Banana, Veo 등 8,000개 이상 버전)에 접근하며, 높은 동시성, 종량제 탄력 과금, 종단 간 암호화, 무료 API 테스트를 지원합니다. Nomi에는 이미 선택형 제공사로 내장되어 있어 본인의 Enterprise-Shared API 키를 붙여 넣기만 하면 바로 쓸 수 있습니다. <b><a href="https://www.runninghub.ai/call-api?source=github">무료 API 테스트 →</a></b> (할인 및 무료 테스트 문의: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Nomi를 후원해 준 RunningHub에 감사드립니다!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">동영상 생성 API｜Metaso</a></b><br />【MiniMax H3】 GPU 8,000개로 초당 0.01위안부터 동영상을 생성할 수 있습니다. 768p는 ¥0.01/s부터, 1080p는 ¥0.016/s부터 시작합니다. OpenAI 호환 API와 ComfyUI를 지원하며, 30초 동영상을 한 번에 생성할 수 있습니다. 로컬에서 직접 운영하는 것보다 저렴합니다.<br />【HappyWan】 기간 한정 42% 할인!<br />🎁 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi 전용 링크</a></b>로 가입하면 보너스 크레딧과 특별 할인 혜택을 받을 수 있습니다.<br /><i>Nomi에는 아직 Metaso용 내장 프리셋이 없습니다. OpenAI 호환 엔드포인트로 직접 추가하거나 <b>Let AI connect it for me</b>를 클릭하세요. 버튼을 클릭하면 Claude Code 또는 Codex가 사용자의 키로 연결을 설정합니다. Nomi를 후원해 주신 Metaso에 감사드립니다!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 비디오 및 멀티 이미지 레퍼런스 생성에 특화된 API 플랫폼입니다. Seedance 2.0 / 2.5, Wan 3, MiniMax 등 주요 모델을 OpenAI 호환 종량제 방식으로 제공합니다. Nomi에는 아직 내장 프리셋이 없지만, <b>Let AI connect it for me</b>를 클릭하면 Claude Code 또는 Codex가 내 키로 연결해 줍니다. Nomi를 후원해 준 Gway에 감사드립니다! <i>(Gway 링크에는 추천 코드가 포함되어 있습니다.)</i>`],
    ],
  },
  community: {
    before: `- 질문, 워크플로우, 다음 계획: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- 버그 및 기능 요청: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- 릴리스 노트 및 짧은 데모: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat 사용자 그룹도 있습니다. QR 코드를 스캔해 들어오세요. 코드가 만료되었으면 WeChat에서 **TZ857886159**를 추가해 주세요. 초대해 ${keep('드립니다.')}`,
    qrAlt: `Nomi 사용자 그룹 WeChat QR 코드`,
    after: `Claude Code나 Codex를 쓴다면 오류와 [이 프롬프트(영어)](docs/guide/codex-issue-fix-prompt-en.md)를 함께 주세요. 바로 고쳐 주는 경우가 많습니다. 다른 사람도 겪을 만한 문제라면 알려 주세요. Nomi에서 고치겠습니다.`,
  },
  teams: `실제 제작에 Nomi를 쓰려는 팀을 위해 맞춤 기능 개발, 사내 시스템 연동, 배포, 지속적인 지원을 모두 AGPL에 따라 제공합니다. [프로젝트 알려 주기](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). 양식은 공개되므로 짧은 요약만 적어 주세요. 비밀번호나 키, 개인 연락처, 예산, NDA에 해당하는 내용은 적지 마세요.`,
  developers: {
    needs: 'Node.js 24.15 이상과 pnpm이 필요합니다. Docker나 데이터베이스는 필요 없습니다.',
    checks: '자주 쓰는 검사: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Claude Code나 Codex 같은 AI 어시스턴트는 MCP로 Nomi를 다룰 수 있습니다. 프로젝트를 만들고 대본, 스토리보드, 캔버스를 편집합니다. 결제와 내보내기는 여전히 Nomi에서 직접 승인합니다. **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections**를 열면 Claude Code, Codex, Cursor, Claude Desktop, WorkBuddy를 클릭 한 번으로 연결할 수 있습니다. 설정은 직접 입력하지 말고 그 화면에서 복사하세요. 내 컴퓨터에서만 통하는 서명이 들어 있습니다. 어시스턴트에게 [이 안내(영어)](docs/integrate-with-your-agent-en.md)를 주고 스스로 연결하게 할 수도 있습니다. [MCP 클라이언트 연결(영어)](${site}/docs/mcp/connect-clients)`,
  },
  license: `버그 보고, 기능 제안, 문서 및 코드 기여를 환영합니다. 기여자는 CLA에 서명할 필요가 없으며, 기여는 AGPL-3.0-only로 수락됩니다.

- [버그 제보하기](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [기능 요청하기](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [질문하거나 아이디어 나누기](https://github.com/aqm857886159/Nomi/discussions)

함께 들어 있는 FFmpeg와 ffprobe의 라이선스와 소스 코드는 [서드파티 고지(영어)](THIRD_PARTY_NOTICES.md)에 있습니다.

2026-08-01부터 AGPL-3.0-only이며, v0.18.1까지의 릴리스는 Apache-2.0을 유지합니다.

[LICENSE](LICENSE)를 참고하세요. 소스 코드를 공개하지 않는 비공개 버전의 Nomi는 제공하지 않습니다.`,
}
