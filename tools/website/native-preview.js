/* global pageText, element, navigator, document, enhance */
// Merged only into an isolated preview. Use the site's existing language and slot bindings.
Object.assign(pageText.tr, {
  nativeSubtitle:
    'Komut satırı aracını kurun ve API anahtarı gerektirmeyen küçük bir iş akışını deneyin.',
  preview: 'Özel önizleme. {0} adresinden indirilen dosyaları yalıtılmış bir bilgisayarda deneyin.',
  target: 'İşletim sistemi ve işlemci',
  chooseTarget: 'Platform seçin',
  otherTarget: 'Diğer platform',
  suggestion: 'Önerilen sistem · {0}',
  unavailable:
    'Bu platform için yerel kurulum dosyası yok. {0} kontrol edin veya desteklenen bir bilgisayar seçin.',
  npmGuide: 'npm gereksinimlerini',
  review:
    'Çalıştırmadan önce {0} dosyasını inceleyin. Kurulum aracı bilgisayarı yeniden denetler. Doğrulama başarısız olursa durun.',
  downloadHelper: 'Kurulum dosyasını indir',
  nativeDetails: 'Sürüm, doğrulama ve çevrimdışı kurulum',
  archive: 'CLI {0} · {1} bayt',
  minimum: 'En eski desteklenen işletim sistemi sürümü hâlâ test ediliyor.',
  linuxMinimum: '{0} gerekir.',
  platformLabel: '{system} · {cpu} işlemci',
  helperSize: 'Kurulum dosyası · {0} bayt · {1}',
  verify:
    'Komut, HTTPS üzerinden bu siteye güvenir. Doğrudan indirdiğiniz dosyanın imzasını ve yayıncısını bağımsız olarak aldığınız sürüm kaydıyla karşılaştırın. Çalıştırmadan önce boyutu ve SHA-256 değerini kontrol edin. Bu değer tek başına imzalayanın kimliğini kanıtlamaz.',
  directSetup:
    '{0} yerine doğruladığınız kurulum dosyasının tam yolunu yazın. {1} {2} komutunu çalıştırın.',
  makeExecutable: '{0} komutuyla çalıştırma izni verin.',
  offline:
    'Çevrimdışı kurulum için paketteki {0} ve {1} klasörlerini kurulum dosyasının yanında tutun. {2} komutunu çalıştırın. Eksik veya süresi dolmuş dosya varsa yeni bir paket isteyin.',
});
Object.assign(pageText.de, {
  nativeSubtitle:
    'Installieren Sie die CLI und testen Sie einen kleinen Workflow ohne API-Schlüssel.',
  preview: 'Private Vorschau. Testen Sie Downloads von {0} auf einem isolierten Rechner.',
  target: 'Betriebssystem und Prozessor',
  chooseTarget: 'Plattform auswählen',
  otherTarget: 'Andere Plattform',
  suggestion: 'Vorgeschlagenes System · {0}',
  unavailable:
    'Für diese Plattform gibt es kein natives Installationsprogramm. Prüfen Sie die {0} oder wählen Sie einen unterstützten Computer.',
  npmGuide: 'npm-Voraussetzungen',
  review:
    'Prüfen Sie {0} vor dem Ausführen. Das Programm prüft den Computer erneut. Brechen Sie bei einem Prüffehler ab.',
  downloadHelper: 'Installationsprogramm herunterladen',
  nativeDetails: 'Version, Prüfung und Offline-Installation',
  archive: 'CLI {0} · {1} Byte',
  minimum: 'Die älteste unterstützte Betriebssystemversion wird noch getestet.',
  linuxMinimum: 'Erfordert {0}.',
  platformLabel: '{system} für {cpu}',
  helperSize: 'Installationsprogramm · {0} Byte · {1}',
  verify:
    'Der Befehl vertraut dieser Website über HTTPS. Prüfen Sie beim direkten Download die Signatur und den Herausgeber anhand separat bezogener Versionsangaben. Vergleichen Sie vor dem Start die Dateigröße und den SHA-256-Wert. Eine Prüfsumme allein belegt die Herkunft nicht.',
  directSetup:
    'Ersetzen Sie {0} durch den vollständigen Pfad zum geprüften Installationsprogramm. {1} Führen Sie {2} aus.',
  makeExecutable: 'Machen Sie die Datei mit {0} ausführbar.',
  offline:
    'Lassen Sie für die Offline-Installation die Ordner {0} und {1} des Pakets neben dem Installationsprogramm. Führen Sie {2} aus. Fordern Sie ein neues Paket an, falls Dateien fehlen oder abgelaufen sind.',
});
Object.assign(pageText.fr, {
  nativeSubtitle: 'Installez la CLI et essayez un petit workflow sans clé API.',
  preview: 'Aperçu privé. Testez les fichiers téléchargés depuis {0} sur un ordinateur isolé.',
  target: 'Système et processeur',
  chooseTarget: 'Choisir une plateforme',
  otherTarget: 'Autre plateforme',
  suggestion: 'Système suggéré · {0}',
  unavailable:
    'Aucun programme d’installation natif pour cette plateforme. Consultez les {0} ou choisissez un ordinateur compatible.',
  npmGuide: 'prérequis pour npm',
  review:
    'Vérifiez {0} avant de l’exécuter. Le programme contrôle à nouveau l’ordinateur. Arrêtez en cas d’échec de la vérification.',
  downloadHelper: 'Télécharger le programme d’installation',
  nativeDetails: 'Version, vérification et installation hors ligne',
  archive: 'CLI {0} · {1} octets',
  minimum: 'La version minimale du système reste à confirmer.',
  linuxMinimum: '{0} requis.',
  platformLabel: '{system} pour {cpu}',
  helperSize: 'Programme d’installation · {0} octets · {1}',
  verify:
    'La commande fait confiance à ce site via HTTPS. Pour un téléchargement direct, vérifiez la signature et l’éditeur à partir des informations de version obtenues séparément. Comparez la taille et le SHA-256 avant exécution. Une somme de contrôle seule ne prouve pas l’identité du signataire.',
  directSetup: 'Remplacez {0} par le chemin complet du programme vérifié. {1} Lancez {2}.',
  makeExecutable: 'Rendez le fichier exécutable avec {0}.',
  offline:
    'Hors ligne, gardez les dossiers {0} et {1} du kit à côté du programme d’installation. Lancez {2}. Demandez un nouveau kit si un fichier manque ou a expiré.',
});
Object.assign(pageText.ar, {
  nativeSubtitle: 'ثبّت واجهة سطر الأوامر وجرّب سير عمل صغيرًا دون مفتاح API.',
  preview: 'معاينة خاصة. اختبر الملفات التي تنزّلها من {0} على جهاز معزول.',
  target: 'نظام التشغيل والمعالج',
  chooseTarget: 'اختر منصة',
  otherTarget: 'منصة أخرى',
  suggestion: 'النظام المقترح · {0}',
  unavailable: 'لا يوجد برنامج تثبيت أصلي لهذه المنصة. تحقّق من {0} أو اختر حاسوبًا مدعومًا.',
  npmGuide: 'متطلبات npm',
  review: 'راجع {0} قبل تشغيله. يتحقّق برنامج التثبيت من الحاسوب مجددًا. توقّف إذا فشل التحقق.',
  downloadHelper: 'تنزيل برنامج التثبيت',
  nativeDetails: 'الإصدار والتحقّق والتثبيت دون اتصال',
  archive: 'واجهة سطر الأوامر {0} · {1} بايت',
  minimum: 'لا يزال أقدم إصدار مدعوم قيد الاختبار.',
  linuxMinimum: 'يتطلب {0}.',
  platformLabel: '{system} لمعالج {cpu}',
  helperSize: 'برنامج التثبيت · {0} بايت · {1}',
  verify:
    'يثق الأمر بهذا الموقع عبر HTTPS. عند التنزيل المباشر، قارِن التوقيع والناشر بسجل الإصدار الذي حصلت عليه من مصدر مستقل. قارِن الحجم وقيمة SHA-256 قبل التشغيل. لا تكفي قيمة التحقق وحدها لإثبات هوية الموقّع.',
  directSetup: 'استبدل {0} بالمسار الكامل لبرنامج التثبيت الذي تحقّقت منه. {1} شغّل {2}.',
  makeExecutable: 'امنح إذن التنفيذ بالأمر {0}.',
  offline:
    'للتثبيت دون اتصال، أبقِ مجلدَي الحزمة {0} و{1} بجانب برنامج التثبيت. شغّل {2}. اطلب حزمة جديدة إذا كان أحد الملفات مفقودًا أو منتهي الصلاحية.',
});
Object.assign(pageText.zh, {
  nativeSubtitle: '安装 CLI，试试这个无需 API 密钥的小型工作流。',
  preview: '内部预览。请在隔离的计算机上测试从 {0} 下载的文件。',
  target: '操作系统和处理器',
  chooseTarget: '选择平台',
  otherTarget: '其他平台',
  suggestion: '建议的系统 · {0}',
  unavailable: '此平台没有原生安装程序。请查看 {0}，或选择受支持的计算机。',
  npmGuide: 'npm 的安装要求',
  review: '运行前请检查 {0}。安装程序会再次检查计算机。如果验证失败，请停止安装。',
  downloadHelper: '下载安装程序',
  nativeDetails: '版本、验证和离线安装',
  archive: 'CLI {0} · {1} 字节',
  minimum: '仍在测试支持的最低系统版本。',
  linuxMinimum: '需要 {0}。',
  platformLabel: '{system}（{cpu} 处理器）',
  helperSize: '安装程序 · {0} 字节 · {1}',
  verify:
    '此命令通过 HTTPS 信任本站。直接下载时，请对照从独立渠道获取的版本记录核验签名和发布者。运行前请核对文件大小和 SHA-256 值。仅凭校验值无法证明签名者的身份。',
  directSetup: '将 {0} 替换为已验证安装程序的完整路径。{1}运行 {2}。',
  makeExecutable: '用 {0} 授予执行权限。',
  offline:
    '离线安装时，将安装包的 {0} 和 {1} 文件夹与安装程序放在同一目录下。运行 {2}。如果文件缺失或已过期，请获取新的离线安装包。',
});

function setupInstallers() {
  const target = element('select', '#native-target');
  const selected = element('div', '#native-selection');
  const download = element('a', '#native-download');
  const details = element('details', '#native-details');
  const options = element('fieldset', '.install-switch');
  const buttons = options.querySelectorAll('button');
  const prompt = element('span', '[data-install-command] > span');
  const code = element('code', '[data-install-command] > code');
  const [powershell, cmd] = ['@POWERSHELL@', '@CMD@'];
  const commands = new Map([
    ['bash', ['$', code.textContent?.trim() ?? '', 'install-v1.sh']],
    ['ps', ['PS', powershell, 'install-v1.ps1']],
    ['cmd', ['>', cmd, 'install-v1.ps1']],
  ]);
  /** @param {string} method */
  function chooseShell(method) {
    const command = commands.get(method);
    if (!command) return;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.installer === method));
    }
    prompt.textContent = command[0];
    code.textContent = command[1];
    const review = element('a', '#native-review');
    review.href = '/' + command[2];
    review.textContent = command[2];
    const path = method === 'ps' ? '& "FILE"' : '"FILE"';
    element('span', '[data-i18n="makeExecutable"]').hidden = method !== 'bash';
    element('code', '#native-setup').textContent = path + ' setup';
    element('code', '#native-offline').textContent = path + ' setup-offline';
  }
  for (const button of buttons) {
    button.addEventListener('click', () => chooseShell(button.dataset.installer ?? ''));
  }

  // Browser platform hints identify neither CPU nor libc. Always require an explicit choice.
  const mobile =
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const suggested = mobile
    ? ''
    : ['mac', 'win', 'linux'].find((name) => navigator.platform.toLowerCase().startsWith(name));
  const suggestion = element('p', '#native-suggestion');
  const platformNames = { mac: 'macOS', win: 'Windows', linux: 'Linux' };
  element('bdi', '#native-suggestion bdi').textContent = platformNames[suggested] ?? '';
  function showTarget() {
    const choice = target.selectedOptions[0];
    const { helper, size, bytes, version, system } = choice.dataset;
    const unavailable = element('output', '#native-unavailable');
    suggestion.hidden = !!target.value || !suggested;
    unavailable.hidden = !!helper || !target.value;
    selected.hidden = !helper;
    details.open = false;
    if (!helper) {
      download.removeAttribute('href');
      code.textContent = '';
      return;
    }
    const windows = system === 'win';
    for (const button of buttons) button.hidden = (button.dataset.installer === 'bash') === windows;
    chooseShell(windows ? 'ps' : 'bash');
    element('a', '#native-details a').hidden = !windows;
    download.href = '@DOWNLOADS@/' + helper;
    element('bdi', '#native-download bdi').textContent = choice.text;
    element('bdi', '#native-size').textContent = size ?? '';
    element('bdi', '#native-version').textContent = version ?? '';
    element('bdi', '#native-bytes').textContent = bytes ?? '';
    element('code', '#native-triple').textContent = choice.value;
    element('code', '#native-hash').textContent = helper.slice(
      'targets/'.length,
      'targets/'.length + 64,
    );
    const gnu = choice.value.endsWith('-unknown-linux-gnu');
    element('p', '[data-i18n="linuxMinimum"]').hidden = !gnu;
    element('p', '[data-i18n="minimum"]').hidden = gnu;
  }
  const platforms = [...target.options]
    .filter((item) => item.dataset.system)
    .map((item) => ({
      item,
      system: item.text.slice(0, item.text.lastIndexOf(' · ')),
      cpu: item.value.startsWith('aarch64-') ? 'arm64' : 'x64',
    }));
  function localizePlatforms() {
    const lang = document.documentElement.lang.split('-')[0];
    const format = pageText[lang]?.platformLabel ?? '{system} for {cpu}';
    for (const { item, system, cpu } of platforms) {
      item.text = format.replace('{system}', system).replace('{cpu}', cpu);
      if (item.selected) element('bdi', '#native-download bdi').textContent = item.text;
    }
  }
  document.addEventListener('languagechange', localizePlatforms);
  localizePlatforms();
  target.addEventListener('change', showTarget);
  showTarget();
  options.hidden = false;
  element('div', '.native-picker').hidden = false;
  element('p', '#native-guide').hidden = true;
}

if (document.querySelector('.install-switch')) enhance(setupInstallers, 'install-ready');
