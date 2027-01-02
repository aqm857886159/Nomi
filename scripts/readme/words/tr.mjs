// 标题里不用大写的 İ：它转成小写会多出一个看不见的点，页内链接就对不上了。
export default {
  file: 'docs/readme/README.tr.md',
  language: 'Türkçe',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'Bir ürün fotoğrafı, bir&nbsp;reklam&nbsp;filmi',
  lede: 'Sahneleri tuvalde oluşturun, zaman çizelgesinde kurgulayın; hepsi&nbsp;tek&nbsp;uygulamada.<br>Abonelik yok. Yalnızca kullandığınız&nbsp;modellere&nbsp;ödersiniz.<br>Ücretsiz ve açık kaynak. Filmleriniz kendi&nbsp;bilgisayarınızda&nbsp;durur.',
  download: { mac: 'Mac için indir', windows: 'Windows için indir' },
  links: { film: 'Nomi&nbsp;filmini&nbsp;izle', intel: 'Intel&nbsp;Mac', guide: 'Kurulum&nbsp;rehberi' },
  coverAlt: 'Müşteri değişiklik mi istiyor? Yalnızca o sahneyi yeniden yapın. Bir parfüm reklamı ve zaman çizelgesi: 3. sahnede aynı şişe buzuldan yanardağa geçiyor.',
  films: { tempo: 'Kol saati', apex: 'Spor otomobil', roast: 'Kahve', ember: 'Parfüm' },
  adAlt: 'Bir el kreminin ürün fotoğrafı, ondan üretilen üç sahne ve altyazılı bitmiş dikey reklam.',
  adPrice: ({ roughUsd, tier }) => `Ürün fotoğrafını ve üç sahneyi üretmek ${tier}&nbsp;ile&nbsp;yaklaşık&nbsp;${roughUsd}&nbsp;tuttu.`,
  nav: { made: 'Nasıl&nbsp;yapıldı', can: 'Başka&nbsp;neler', cost: 'Maliyet', download: 'Kurulum', questions: 'Sorular', sponsors: 'Sponsorlar', community: 'Topluluk' },
  headings: {
    made: 'Bu filmler nasıl yapıldı', can: 'Başka neler yapabilirsiniz', cost: 'Ne kadar tutar', download: 'Bilgisayarınıza kurun', guide: 'Kurulum rehberi', after: 'Kurduktan sonra',
    questions: 'Sık sorulan sorular', sponsors: 'Sponsorlar', community: 'Topluluk', teams: 'Ekipler için', developers: 'Geliştiriciler', license: 'Katkı ve lisans',
  },
  made: {
    note: ({ roughUsd }) => `**El kremi reklamı** (indirme düğmelerinin altındaki) gerçekten Nomi’de yapıldı. Beş mesaj yetti; ürün fotoğrafı ve üç sahnenin tamamı yapay zekâ ile üretildi ve görüntülerin ilk turu yaklaşık ${roughUsd} tuttu ([hesabı aşağıda](#ne-kadar-tutar)). O günden beri iki şeyi değiştirdik: son sahne aynı ürün fotoğrafından yeniden yapılıp kenarlarından kırpıldı, müzik de ticari kullanımı ücretsiz bir parçayla değiştirildi. Proje uygulamayla birlikte gelir; açıp kendiniz bakabilirsiniz.

**Kol saati, spor otomobil, kahve ve parfüm filmleri** uygulamanın nasıl çalıştığını göstermek için yapılmış 90 saniyelik demolardır. Projeler, malzemeler, bazı asistan yanıtları ve tutarlar önceden hazırlandı. İçlerindeki reklamlarda 3B render, kompozit ve yapay zekâ üretimi bir arada kullanıldı; baştan sona Nomi’de yapılmadılar, bu yüzden el kreminin fiyatını ölçü almayın.

Arayüz her yerde gerçektir, bekleme süreleri kesilmiştir. Gerçek özellikler ve fiyatlar sürümünüze ve kullandığınız&nbsp;modellere&nbsp;bağlıdır.`,
    said: `El kremi reklamını ortaya çıkaran beş mesajın ilk ikisi:`,
    opening: () => [
      'Donghe adında bir el kremi satıyorum, beyaz metal tüp, koyu yeşil kapak. Henüz ürün fotoğrafım yok, önce beyaz fonda bir tane yap…',
      'O fotoğrafla TikTok için 15 saniyelik dikey bir reklam yap. Kışın kurumuş, çatlamış ellerle başla, sonra kremin sürülüşü, sonunda ürün ve tek bir cümle…',
    ],
    canvas: '**Tuvalde** ürün fotoğrafı üç sahnenin hepsini besler; bu yüzden göründüğü her yerde aynı tüptür.',
    canvasAlt: 'Nomi tuvali: bir el kremi tüpünün fotoğrafı üç sahneye bağlı; kuru eller, sıkılan krem ve pencere kenarındaki tüp.',
    edit: ({ filmSeconds }) => `**Zaman çizelgesinde** üç sahne, altyazılar ve müzik ${filmSeconds} saniyeye kurgulandı; dışa aktarmaya hazır.`,
    editAlt: 'Nomi kurgu ekranı: üstte önizlemede bitmiş dikey reklam, altta zaman çizelgesinde altyazılar, sahneler ve müzik.',
    yours: (site) => `Nomi’yi kurduktan sonra ilk gördüğünüz şey bu projedir. Bir altyazıyı değiştirmek ya da kendi fotoğraflarınızı koymak ücretsizdir. Bir sahneyi beğenmediniz mi? [Yalnızca onu yeniden yapın](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['Ne istiyorsunuz', 'Nomi’de'],
    rows: (site) => [
      ['Ürün ve kişiler her sahnede aynı kalsın', `Her birine bir referans görseli verin. Göründüğü her sahne onu otomatik olarak kullanır. [Nasıl çalışır (İngilizce)](${site}/docs/guides/consistent-product-character)`],
      ['Önce ucuza denemek', 'Bazı video modellerinde örnek modu vardır: hareketi ve kadrajı 480p’de kontrol edin, sonra tek tıkla yüksek kaliteli sürümü üretin.'],
      [`Kameranın yerine kendiniz karar vermek`, `Bir 3B sahneye kişileri, eşyaları, ışıkları ve kamerayı yerleştirin; o kareyi ya da kamera hareketini modele referans verin. Uygulamadaki adı 3D-BOX.`],
      ['Görselin yalnızca bir bölümünü değiştirmek', 'Görseli katmanlara ayırın; yalnızca birini taşıyın, boyutlandırın, silin ya da üzerine çizin. Sonuç yeni bir sürüm olarak kaydedilir.'],
      ['Zahmetli işi asistana bırakmak', 'Metninizi okur, sahnelere böler, görüntüleri üretir ve zaman çizelgesini dizer. Varsayılan olarak para harcamadan önce sorar.'],
      ['Filmi aynı yerde bitirmek', 'Video, görsel, müzik ve altyazının her biri kendi izinde durur. Dikey, kare ya da yatay; MP4 olarak dışa aktarılır.'],
      [`Zaten kullandığınız modellerle çalışmak`, `Yerleşik sağlayıcılar arasında APIMart, Kie.ai, Volcano Engine, ModelScope ve RunningHub bulunur. Bilgisayarınızdaki ya da buluttaki ComfyUI da çalışır, [diğer sağlayıcıların çoğu](#sık-sorulan-sorular) da.`],
    ],
    models: (site) => `Yerleşik video, görsel ve ses modelleri: Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream, Suno ve diğerleri. [Tüm modeller](${site}/models)`,
    more: (site) => `İngilizce: [tüm özellikler](${site}/features) · [istemler](${site}/prompts) · [beceriler](${site}/skills) · [rehberler](${site}/docs)`,
  },
  cost: {
    free: `Nomi ücretsizdir. Hesap açmanız veya abone olmanız gerekmez. Model kullanım ücretini seçtiğiniz hizmet alır. Zaten Nomi’nin desteklediği bir hizmeti kullanıyorsanız doğrudan bağlayabilirsiniz. API anahtarı gerekiyorsa kendi anahtarınızı Nomi’ye yapıştırın. [Anahtar nasıl alınır](#kurduktan-sonra)`,
    example: `El kremi reklamındaki görüntülerin baştan sona bir kez yapılması şu kadar tuttu:`,
    head: ['Ne', 'Hesap', 'Tutar'],
    photo: ['Ürün fotoğrafı', '1 görsel'],
    shots: ({ shots, seconds, tier, rate }) => [`Üç sahne, Seedance 2.0 mini, ${tier}`, `${shots} sahne × ${seconds} saniye ×&nbsp;${rate}`],
    total: 'Toplam',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Yeniden çekimler ayrıca ücretlidir, asistanla sohbet de öyle: o beş mesaj ${chatModel} ile liste fiyatından yaklaşık ${chat} tuttu.`,
    after: ({ asOf }) => `Video birim fiyatı APIMart’ın ${asOf('tr-TR')} tarihli açık fiyatıdır. Fotoğraf için yazan tutar bizden gerçekten kesildi. Fiyatlar değişebilir. Son tutar, sağlayıcının gerçek faturasına göre belirlenir.`,
    consent: 'Model için fiyat tahmini yapılabiliyorsa tahmini tutar gönder düğmesinin yanında gösterilir. Varsayılan olarak siz onaylamadan hiçbir şey harcanmaz ve tam olarak onayladığınız şey gönderilir.',
    disclosure: `**Bilgilendirme:** Hizmet bir anahtar gerektiriyorsa kendi anahtarınızı kullanır ve sağlayıcıya doğrudan ödersiniz. Nomi araya girmez, hiçbir şeyi yeniden satmaz. Herhangi bir sağlayıcıyı kendi API adresinizle değiştirebilirsiniz. Bu sayfadaki APIMart bağlantısı referans kodu içerir.`,
    more: (site) => `İngilizce: [fiyat listesi](${site}/pricing)`,
  },
  install: {
    latest: (site) => `En son sürümü indirmek için dosya adına tıklayın. Her sürümde nelerin değiştiği [değişiklik günlüğünde](${site}/changelog) (İngilizce) yazar.`,
    head: ['Sistem', 'Derleme', 'Dosya'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Linux, Windows arm64 ve macOS universal yükleyicileri şu anda yayımlanmamaktadır. Uygulamanın arayüzü İngilizce ve Çincedir.',
    unsigned: 'Yükleyiciler henüz imzalı değil; bu yüzden sisteminiz Nomi’yi ilk açılışta durdurur. Sisteminizin adımlarını açın ve izin vermek için sırayla uygulayın.',
    mac: { title: `macOS'ta ilk açılış`, before: `Mevcut macOS derlemesi **Apple Developer ID ile imzalanmamış veya noter tasdiki almamıştır**; bu nedenle macOS ilk açılışta engelleyebilir. Yalnızca yukarıdaki doğrudan indirmeleri veya resmî Nomi web sitesi ile GitHub deposundaki bağlantıları kullanın.

1. Uygun DMG dosyasını indirin, açın ve penceredeki **Nomi** uygulamasını **Applications** klasörüne sürükleyin.
2. Nomi'yi Applications içinden açın. macOS **“Nomi” Not Opened** derse **Done** düğmesine tıklayın, **System Settings → Privacy & Security** bölümünü açın, **Security** kısmına kaydırın, Nomi mesajının yanındaki **Open Anyway** düğmesine tıklayıp onaylayın. macOS 15'ten itibaren sağ tıklayıp **Open** seçmek bu uyarıyı aşmaz; macOS 14 ve öncesinde hâlâ çalışır.

Yalnızca macOS Nomi'nin “hasarlı” olduğunu söylerse, önce yükleyicinin resmî bir Nomi bağlantısından geldiğini doğrulayın, ardından şu komutu çalıştırın:`, after: `Gatekeeper'ı genel olarak devre dışı bırakmayın. Güncellemek için uygun DMG'yi indirin, Nomi'den çıkın, ardından yeni Nomi'yi Applications'a sürükleyip **Replace** seçeneğini seçin.` },
    windows: { title: `Windows'ta ilk açılış`, body: `Yükleyicide Authenticode imzası yoktur. SmartScreen uyarısında **More info** → **Run anyway** seçeneğini seçin.` },
    slow: '**İndirme yavaş mı?** Yukarıdaki düğmeler ve tablo nomiaqm.com’dan indirir. İndirme yarıda kesilirse baştan başlamak yerine tarayıcınızın indirme listesinden sürdürün. Yine de bitmezse [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions) üzerinden bize yazın.',
    after: ({ signup }) => [
      '**Uygulamayla gelen el kremi filmini açın,** bir altyazıyı değiştirip oynatın. Hesap yok, ödeme yok.',
      [
        `**Yeni sahneler üretmek için bir model bağlayın.** Nomi’de **Settings → Models** bölümünü açın. Zaten Nomi’nin desteklediği bir hizmeti kullanıyorsanız doğrudan bağlayın. Yoksa ihtiyacınız olan modelleri sunan bir sağlayıcı seçin. Örnek olarak APIMart ile nasıl bağlantı kurulduğuna bakalım.`,
        `**Kaydolun.** [APIMart](${signup}) üzerinde hesap açın ya da hesabınız varsa giriş yapın.`,
        `**Bakiye yükleyin.** Sitesinde Visa, Mastercard, Alipay ve PayPal yazıyor; hangilerini göreceğiniz bulunduğunuz yere bağlı. Aylık ücret yok, kullandıkça kesilir; kullanmadığınız bakiyeyi yüklemeden sonraki 7 gün içinde geri isteyebilirsiniz.`,
        `**Anahtarınızı alın.** APIMart’ın **API Keys** sayfasında bir anahtar oluşturup kopyalayın; \`sk-\` ile başlar. Nomi’ye dönün, **Connect APIMart** sayfasında **After step 3, paste your key here** kutusuna yapıştırın. Anahtar bilgisayarınızda kalır.`,
      ],
      `**Nomi’ye ne yapmak istediğinizi söyleyin.** Asistana yazın ya da storyboard tablosunda bir hikâyeyle başlayın. Beğendiğiniz çekimleri saklayın, sıraya koyun ve MP4 olarak dışa aktarın.`,
    ],
    more: (site) => `İngilizce: [hızlı başlangıç](${site}/quickstart) · [rehberler](${site}/docs)`,
  },
  questions: [
    [`Yerleşik gelmeyen bir model sağlayıcısını kullanabilir miyim?`, `Büyük olasılıkla. OpenAI uyumlu API’si olan her şey doğrudan bağlanır, ComfyUI da. Diğerleri için **Connect with my AI assistant** düğmesine tıklayın: Claude Code veya Codex sağlayıcının belgelerini okur, anahtarı ise onların göremeyeceği şekilde Nomi’ye siz yapıştırırsınız. [Adım adım (İngilizce)](docs/guide/model-connection-en.md). Hâlâ olmuyorsa hatayı anahtarınız olmadan [Issues](https://github.com/aqm857886159/Nomi/issues) sayfasına yazın.`],
    ['Dosyalarım nerede?', 'Proje klasörleri, istemler ve şifrelenmiş API anahtarları kendi diskinizde kalır. Temel anonim çökme ve sağlık tanılamaları herhangi bir şey gönderilmeden önce uygulama içinde duyurulur (bölgenize bağlı olarak açık başlar veya tercihe bağlıdır) ve **Settings → General → Privacy & diagnostics** bölümünden istediğiniz zaman kapatılabilir. API anahtarları, dosyalarınız, görselleriniz ve videolarınız asla toplanmaz.'],
    ['Aylık abonelikli web araçlarından farkı ne?', 'Uygulama ücretsiz ve açık kaynak, projeleriniz diskinizdeki sıradan klasörler; modelleri siz seçer, her ay ödemek yerine kullandığınız kadar ödersiniz.'],
    ['Bu nomi.ai mi?', 'Hayır. O bir yapay zekâ sohbet arkadaşı; bu Nomi ise bir yapay zekâ video uygulaması.'],
  ],
  sponsors: {
    lede: `Sponsorlar Nomi’nin ücretsiz ve açık kaynak kalmasına yardım eder. Sponsor olmak kimseyi Nomi’de varsayılan yapmaz: kimi bağlayacağınızı siz seçer, kendi anahtarınızı kullanır ve doğrudan ödersiniz. Aşağıdaki fiyatları sponsorlar kendileri yazdı. [Burada yer almak ister misiniz?](#topluluk)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — tek bir API üzerinden 400'den fazla önde gelen yapay zekâ modeline (Seedance, Kling, MiniMax, Nano Banana, Veo ve daha fazlası dahil 8.000'den fazla sürüm) yüksek eşzamanlılık, kullandıkça öde esnek faturalandırma, uçtan uca şifreleme ve ücretsiz API testi ile erişin. Nomi, RunningHub'ı isteğe bağlı bir sağlayıcı olarak zaten içerir — kullanmak için kendi Enterprise-Shared API anahtarınızı yapıştırmanız yeterlidir. <b><a href="https://www.runninghub.ai/call-api?source=github">API'yi Ücretsiz Test Edin →</a></b> (indirimler ve ücretsiz test: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Nomi'ye sponsor olduğu için RunningHub'a teşekkürler!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Video Üretim API’si｜Metaso</a></b><br />【MiniMax H3】 Metaso, 8.000 GPU ile saniyede 0,01 yuandan başlayan fiyatlarla video üretimi sunar. Fiyatlar 768p için ¥0.01/s, 1080p için ¥0.016/s düzeyinden başlar. OpenAI uyumlu API veya ComfyUI ile tek seferde 30 saniyelik videolar üretebilirsiniz. Maliyeti, modeli yerel olarak çalıştırmaktan daha düşüktür.<br />【HappyWan】 Sınırlı süreyle %42 indirim!<br />🎁 Bonus kredilerden ve özel indirimlerden yararlanmak için <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi’ye özel bağlantı</a></b> üzerinden kaydolun.<br /><i>Nomi’de henüz Metaso için yerleşik bir ön ayar yok. Metaso’yu OpenAI uyumlu bir uç nokta olarak ekleyin veya <b>Let AI connect it for me</b> düğmesine tıklayın. Düğmeye tıkladığınızda Claude Code veya Codex anahtarınızla bağlantıyı kurar. Nomi’ye sponsor olduğu için Metaso’ya teşekkürler!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — yapay zekâ video ve çoklu görsel referanslı üretime odaklanan bir API platformu: Seedance 2.0 / 2.5, Wan 3, MiniMax ve diğer ana akım modeller, OpenAI uyumlu, kullandıkça öde. Nomi'de henüz bunun için yerleşik bir ön ayar yok; <b>Let AI connect it for me</b> düğmesine tıkladığınızda Claude Code veya Codex anahtarınızla bağlantıyı kurar. Nomi'ye sponsor olduğu için Gway'e teşekkürler! <i>(Gway bağlantıları referans kodu içerir.)</i>`],
    ],
  },
  community: {
    before: `- Sorular, iş akışları, sıradaki adımlar: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Hatalar ve özellik istekleri: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Sürüm notları ve kısa demolar: [Sürüm Notları](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat’te bir kullanıcı grubumuz da var. Bizi eklemek için kodu tarayın (**TZ857886159**), sizi gruba davet edelim.`,
    qrAlt: `WeChat QR kodu: Nomi kullanıcı grubuna katılmak için bizi ekleyin`,
    after: `Claude Code ya da Codex kullanıyorsanız hatayı [bu istemle (İngilizce)](docs/guide/codex-issue-fix-prompt-en.md) birlikte verin; çoğu zaman sorunu sizin için çözer. Başkalarının da yaşayabileceği bir sorunsa bize yazın, Nomi’nin kendisinde düzeltelim.`,
  },
  teams: `Nomi’yi gerçek üretimlerinde kullanmak isteyen ekipler için: özel işlevler, sistemlerinize bağlama, kurulum ve sürekli destek, hepsi AGPL kapsamında. [Projenizi anlatın](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). Form herkese açıktır; yalnızca kısa bir özet yazın, parola veya anahtar, özel iletişim bilgisi, bütçe ya da gizlilik sözleşmesi kapsamındaki hiçbir şeyi eklemeyin.`,
  developers: {
    needs: 'Node.js 24.15+ ve pnpm gerekir. Docker ya da veritabanı gerekmez.',
    checks: 'İşe yarar kontroller: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Claude Code ve Codex gibi yapay zekâ asistanları MCP üzerinden Nomi’de çalışabilir: proje açar, senaryoyu, storyboard’u ve tuvali düzenler. Harcama ve dışa aktarma yine Nomi’de sizin onayınızı bekler. **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** bölümünü açın; Claude Code, Codex, Cursor, Claude Desktop veya WorkBuddy’yi tek tıkla bağlayın. Yapılandırmayı elle yazmak yerine oradan kopyalayın: yalnızca sizin bilgisayarınızda geçerli bir imza içerir. Ya da [bu rehberi (İngilizce)](docs/integrate-with-your-agent-en.md) asistanınıza verin, kendisi bağlansın. [MCP istemcilerini bağlama (İngilizce)](${site}/docs/mcp/connect-clients)`,
  },
  license: `Hata bildirimleri, özellik önerileri, dokümantasyon ve kod katkıları memnuniyetle karşılanır. Katkıda bulunanların CLA imzalaması gerekmez; katkılar AGPL-3.0-only kapsamında kabul edilir.

- [Hata bildir](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Özellik iste](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Soru sor veya fikir paylaş](https://github.com/aqm857886159/Nomi/discussions)

Uygulamayla gelen FFmpeg ve ffprobe’un lisansları ve kaynak kodu [üçüncü taraf bildirimlerinde (İngilizce)](THIRD_PARTY_NOTICES.md).

2026-08-01’den beri AGPL-3.0-only lisanslıdır; v0.18.1’e kadarki sürümler Apache-2.0 olarak kalır.

Bkz. [LICENSE](LICENSE). Nomi’nin kaynak kodunu gizleyen kapalı kaynaklı bir sürümünü sunmuyoruz.`,
}
