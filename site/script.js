'use strict';

/**
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {string} [suffix]
 * @returns {HTMLElementTagNameMap[T]}
 */
function element(tag, suffix = '') {
  const found = [...document.getElementsByTagName(tag)].find(
    (node) => !suffix || node.matches(suffix),
  );
  if (!found) {
    throw new Error('Missing page element ' + tag + suffix);
  }
  return found;
}

// English page copy lives in the markup. Numbered slots preserve links and
// inline code, even when a translation changes their order.
/** @type {Record<Exclude<Language, 'en'>, Record<string, string>>} */
const pageText = {
  tr: {
    missingTitle: '404 · Sayfa bulunamadı · Relavium',
    missingHeading: 'Sayfa bulunamadı.',
    missingHint: 'Sayfa taşınmış ya da bağlantı değişmiş olabilir.',
    home: 'Ana sayfaya dön',
    pageTitle: 'Relavium — Yerel çalışmaya öncelik veren yapay zekâ ajan platformu',
    description:
      'Terminalinizde bir yapay zekâ ajanıyla başlayın. Relavium ile farklı modelleri ve MCP araçlarını bir araya getirip sohbetinizi tekrar kullanabileceğiniz bir YAML iş akışına dönüştürün.',
    ogTitle: 'Relavium — Farklı modeller. Tek ekip.',
    ogDescription:
      'Sohbetler ve birden çok modelin birlikte çalıştığı iş akışları için yerel çalışmaya öncelik veren yapay zekâ ajan platformu.',
    ogAlt: 'Turuncu atkılı küçük bir robot, dağların arasındaki vadiyi seyrediyor.',
    skip: 'İçeriğe geç',
    mainNav: 'Ana menü',
    playground: 'Deneme alanı',
    platform: 'Platform',
    catalog: 'Katalog',
    docs: 'Belgeler',
    github: 'GitHub’da Relavium',
    start: 'Başlayın',
    language: 'Dil seçin',
    menu: 'Menü',
    kicker: 'Yerel öncelikli yapay zekâ ajan platformu',
    lead: 'Terminalinizde bir ajan ekibi kurun. Buluttaki modelleri, yerel modelleri ve MCP araçlarını tekrar kullanabileceğiniz tek bir iş akışında buluşturun.',
    closeExample: 'Örneği kapat',
    trail: 'Sürüm notları için örnek iş akışı',
    step1:
      '1. adım, {provider}’in {model} modeli birleştirilen değişiklik isteklerini MCP üzerinden okur',
    step2: '2. adım, yerel {provider} sunucunuzda çalışan {model} sürüm notlarını hazırlar',
    step3:
      '3. adım, {provider} tarafından sunulan {model} modeli taslağı asıl değişikliklerle karşılaştırır',
    local: 'Yerel',
    copyInstall: 'Kurulum komutunu kopyala',
    next: 'Sonraki adım',
    try: 'İş akışını dene',
    labKicker: 'İş akışı deneme alanı',
    labTitle: 'Ekibiniz işe başlasın.',
    runInTerminal: 'Terminalinizde bir iş akışı çalıştırın',
    labSubtitle: 'Bir görev belirleyin ve her ajan için bir model seçin. Son karar sizin.',
    tasks: 'Örnek görev',
    task1: 'Sürüm notları',
    task2: 'Araştırma özeti',
    task3: 'Destek yanıtı',
    scout: 'Araştırmacı',
    writer: 'Yazar',
    reviewer: 'Editör',
    scoutModel: 'Araştırmacının modeli',
    writerModel: 'Yazarın modeli',
    reviewerModel: 'Editörün modeli',
    localNote: '¹ Bu yerel model örneği için {0} uyumlu bir sunucuya bağlanın.',
    source: 'kaynaktan derlenen sürümü kullanarak',
    simulation: 'Örnek verilerle simülasyon. API çağrısı yapılmaz.',
    viewYaml: 'YAML’ı göster',
    history: 'Çalıştırma geçmişi',
    platformKicker: 'Platform',
    platformTitle: 'Nasıl çalışır?',
    platformSubtitle:
      'Sağlayıcınızdan aldığınız API anahtarlarını kullanın veya kaynaktan derlediğiniz sürümde yerel bir modele bağlanın. Relavium üzerinden model erişimi de yol haritamızda.',
    q1: 'Ajanlar farklı sağlayıcılarla çalışabilir mi?',
    a1: 'Evet. Örneğin Claude’un yazdığı metni Gemini’ye inceletebilir veya OpenAI uyumlu bir sağlayıcının modelini kullanabilirsiniz. Her ajanın kendi talimatları, modeli ve araçları vardır. Ajanları paralel çalıştırıp sonuçlarını birleştirebilirsiniz.',
    keys: 'Kendi anahtarlarınızı kullandığınızda iş akışı motoru bilgisayarınızda çalışır. Model istekleri doğrudan seçtiğiniz sağlayıcılara gider. Relavium hesabı gerekmez.',
    q2: 'Bilgisayarımdaki bir modeli kullanabilir miyim?',
    a2: 'Kaynaktan derlenen sürümde yerel sunucu kurulum sihirbazı bulunur. Ollama, LM Studio veya llama.cpp gibi uyumlu bir sunucuyu başlatın, Relavium’a bağlayın ve yüklü bir model seçin. Kullanabileceğiniz özellikler modele ve sunucuya bağlıdır.',
    localGuide: 'Yerel model kılavuzu',
    q3: 'MCP ile neleri bağlayabilirim?',
    a3: 'Bir ajanı kod deponuza, destek sisteminize veya bilgi tabanınıza erişen bir Model Context Protocol sunucusuna bağlayabilirsiniz. Örneğin arama aracına yalnızca araştırmacının erişmesini, yazarın da yalnızca arama sonuçlarıyla çalışmasını sağlayabilirsiniz.',
    q4: 'Sohbet nasıl iş akışına dönüşür?',
    a4: '{0} ile bir oturum başlatın. {1} ile ilk YAML dosyanızı kaydedin. Adımları düzenleyin, ajan ekleyin veya birinin karar vermesi için akışı duraklatın. Dosyayı Git’te inceleyin, komut satırından ya da CI ortamında çalıştırın. Olay geçmişini {2} ile görebilirsiniz.',
    q5: 'Relavium üzerinden modellere erişebilecek miyim?',
    a5: 'Bunu planlıyoruz. Sağlayıcı anahtarlarını yönetmenize gerek kalmadan model kullanım ücretlerini Relavium üzerinden ödeyebileceksiniz. Model istekleri Relavium üzerinden iletilecek, iş akışı ise bilgisayarınızda çalışmaya devam edecek.',
    cloud:
      'Ekipler için iş akışının tamamını bulutta çalıştırma seçeneğini de ayrıca planlıyoruz. Kendi anahtarlarınızı kullanmaya devam edebileceksiniz.',
    q6: 'Relavium’u nerede kullanabilirim?',
    a6: '{0}. Sohbet, görsel iş akışı tasarımı ve çalışan akışları izleme özelliklerini içeren bir masaüstü uygulaması planlanıyor. VS Code eklentisi de planlanıyor.',
    cli: 'Komut satırı arayüzünü (CLI) hemen kullanabilirsiniz',
    installTitle: 'İlk iş akışınız.',
    installSubtitle:
      'Komut satırı aracını kurun ve API anahtarı gerektirmeyen küçük bir iş akışını deneyin. Node.js 22 veya daha yeni bir sürüm gerekir.',
    firstAgent: 'İlk ajanınızı kurun',
    status: 'CLI kullanıma hazır · Masaüstü uygulaması planlanıyor',
    install: 'Relavium’u kurun',
    copyRun: 'Örneği çalıştırma komutunu kopyala',
    installOptions: 'Kurulum kılavuzu',
    installMethods: 'Kurulum seçenekleri',
    upgradeGuide: '0.1.x sürümünden geçiş',
    windowsInstall:
      '{0} dosyasını inceleyin veya {1} dosyasını indirin. Her ikisi de mevcut kullanıcı hesabınızı kullanır ve sistem PATH ayarını değiştirmez.',
    npmBuild:
      'npm 12, SQLite için derleme izni ister. Eski npm sürümleri başka kurulum betiklerini de çalıştırabilir.',
    bashInstall:
      'Çalıştırmadan önce {0} dosyasını inceleyin. Betik {1} komutunu hesabınıza kurar. Yalnızca SQLite sürücüsünü derler ve kabuk profillerini değiştirmez.',
    beforeUpgrade:
      '0.1.x sürümünden mi geçiyorsunuz? Önce çalışan iş akışlarını bitirin ve yedek alın.',
    startHome:
      'Home’u açmak için {0} yazın. İlk kurulumda {1} seçeneğini seçin veya boş bir klasörde {2} komutunu açıp {3} tuşuna basın. {4}',
    firstRunGuide: 'İlk iş akışınızı çalıştırın',
    downloadRun: '{0} dosyasını indirin ve komutu aynı klasörde çalıştırın',
    lookFor: 'Son JSON olayında {0} mesajını ve sayaç değeri olarak {1} görmelisiniz.',
    top: 'Başa dön',
    close: 'Kapat',
    template:
      'Seçtiğiniz ekip için bir iş akışı şablonu. Örnek MCP sunucusunu ve aracını kendi sunucunuz ve aracınızla değiştirin. Model kimliklerinin yapılandırdığınız sağlayıcılarla eşleştiğini kontrol edin.',
    localWarning:
      'Yerel model için kaynaktan derlenmiş bir sürüm ve {0} adıyla kayıtlı uyumlu bir sunucu gerekir.',
    copyYaml: 'YAML’ı kopyala',
    download: 'İndir',
  },
  de: {
    missingTitle: '404 · Seite nicht gefunden · Relavium',
    missingHeading: 'Seite nicht gefunden.',
    missingHint: 'Vielleicht wurde die Seite verschoben oder der Link ist veraltet.',
    home: 'Zur Startseite',
    pageTitle: 'Relavium — Plattform für KI-Agenten mit lokaler Ausführung',
    description:
      'Starten Sie mit einem KI-Agenten im Terminal. Kombinieren Sie Modelle, binden Sie MCP-Tools ein und erstellen Sie mit Relavium aus einer Sitzung einen wiederverwendbaren YAML-Workflow.',
    ogTitle: 'Relavium — Viele Modelle. Ein Team.',
    ogDescription:
      'Eine Plattform für KI-Agenten, die Chats und Workflows mit mehreren Modellen standardmäßig lokal ausführt.',
    ogAlt: 'Ein kleiner Roboter mit orangefarbenem Schal blickt über ein Alpental.',
    skip: 'Zum Inhalt',
    mainNav: 'Hauptnavigation',
    playground: 'Ausprobieren',
    platform: 'Plattform',
    catalog: 'Katalog',
    docs: 'Doku',
    github: 'Relavium auf GitHub',
    start: 'Loslegen',
    language: 'Sprache wählen',
    menu: 'Menü',
    kicker: 'KI-Agenten mit lokaler Ausführung',
    lead: 'Stellen Sie im Terminal ein Team aus KI-Agenten zusammen. Verbinden Sie Cloud-Modelle, lokale Modelle und MCP-Tools in einem wiederverwendbaren Workflow.',
    closeExample: 'Beispiel schließen',
    trail: 'Beispiel-Workflow für Versionshinweise',
    step1: 'Schritt 1, {model} von {provider} liest Pull Requests über MCP',
    step2: 'Schritt 2, {model} entwirft auf Ihrem lokalen {provider}-Server die Versionshinweise',
    step3:
      'Schritt 3, {model} von {provider} gleicht den Entwurf mit den ursprünglichen Änderungen ab',
    local: 'Lokal',
    copyInstall: 'Installationsbefehl kopieren',
    next: 'Weiter',
    try: 'Workflow testen',
    labKicker: 'Workflow ausprobieren',
    labTitle: 'Ihr Team am Werk.',
    runInTerminal: 'Einen Workflow im Terminal ausführen',
    labSubtitle:
      'Wählen Sie eine Aufgabe und für jeden Agenten ein Modell. Die letzte Entscheidung liegt bei Ihnen.',
    tasks: 'Beispielaufgabe',
    task1: 'Versionshinweise',
    task2: 'Forschungsbericht',
    task3: 'Kundensupport',
    scout: 'Recherche',
    writer: 'Redaktion',
    reviewer: 'Prüfung',
    scoutModel: 'Modell für die Recherche',
    writerModel: 'Modell für die Redaktion',
    reviewerModel: 'Modell für die Prüfung',
    localNote: '¹ Beispiel mit lokalem Modell. Verbinden Sie in der {0} einen kompatiblen Server.',
    source: 'aus dem Quellcode erstellten Version',
    simulation: 'Simulation mit Beispieldaten. Keine API-Aufrufe.',
    viewYaml: 'YAML anzeigen',
    history: 'Ausführungsverlauf',
    platformKicker: 'Die Plattform',
    platformTitle: 'So spielt alles zusammen.',
    platformSubtitle:
      'Nutzen Sie Ihre eigenen API-Schlüssel oder verbinden Sie in der selbst kompilierten Version ein lokales Modell. Der Modellzugriff über Relavium ist geplant.',
    q1: 'Können Agenten verschiedene Anbieter nutzen?',
    a1: 'Ja. Sie können etwa einen Entwurf von Claude mit Gemini prüfen lassen oder ein Modell eines OpenAI-kompatiblen Anbieters einsetzen. Jeder Agent hat eigene Anweisungen, ein eigenes Modell und eigene Tools. Sie können Agenten auch parallel ausführen und ihre Ergebnisse zusammenführen.',
    keys: 'Mit eigenen Schlüsseln läuft die Workflow-Engine auf Ihrem Rechner. Modellanfragen gehen direkt an die gewählten Anbieter. Ein Relavium-Konto ist dafür nicht erforderlich.',
    q2: 'Kann ich ein Modell auf meinem Rechner nutzen?',
    a2: 'Die selbst kompilierte Version enthält einen Einrichtungsassistenten für lokale Server. Starten Sie einen kompatiblen Server wie Ollama, LM Studio oder llama.cpp, verbinden Sie ihn mit Relavium und wählen Sie ein installiertes Modell. Die verfügbaren Funktionen hängen vom Modell und vom Server ab.',
    localGuide: 'Anleitung für lokale Modelle',
    q3: 'Was kann ich über MCP anbinden?',
    a3: 'Über einen Server für das Model Context Protocol können Sie einem Agenten Zugriff auf Ihr Code-Repository, Ihr Ticketsystem oder Ihre Wissensdatenbank geben. So kann etwa die Recherche ein Suchwerkzeug nutzen, während die Redaktion nur mit den Ergebnissen arbeitet.',
    q4: 'Wie wird aus einem Chat ein Workflow?',
    a4: 'Starten Sie mit {0} eine Sitzung. Speichern Sie mit {1} eine erste YAML-Datei. Bearbeiten Sie Schritte, fügen Sie Agenten hinzu oder halten Sie den Workflow für eine manuelle Entscheidung an. Prüfen Sie die Datei in Git, führen Sie den Workflow per CLI oder in der CI aus und sehen Sie sich mit {2} den Ereignisverlauf an.',
    q5: 'Wird Relavium selbst Modellzugriff anbieten?',
    a5: 'Das ist geplant. Sie werden die Modellnutzung über Relavium bezahlen können, ohne selbst Anbieterschlüssel zu verwalten. Modellanfragen laufen dann über Relavium, der Workflow bleibt auf Ihrem Rechner.',
    cloud:
      'Für Teams ist außerdem geplant, ganze Workflows in der Cloud auszuführen. Sie können weiterhin eigene Schlüssel verwenden.',
    q6: 'Wo kann ich Relavium nutzen?',
    a6: '{0}. Die Desktop-App für Chats, visuelle Workflow-Gestaltung und die Überwachung laufender Workflows ist geplant. Eine Erweiterung für VS Code ist ebenfalls geplant.',
    cli: 'Die Kommandozeile (CLI) ist bereits verfügbar',
    installTitle: 'Ihr erster Workflow.',
    installSubtitle:
      'Installieren Sie die CLI und testen Sie einen kleinen Workflow ohne API-Schlüssel. Die CLI erfordert Node.js ab Version 22.',
    firstAgent: 'Ersten Agenten einrichten',
    status: 'CLI verfügbar · Desktop-App geplant',
    install: 'Relavium installieren',
    copyRun: 'Beispielbefehl kopieren',
    installOptions: 'Installationsanleitung',
    installMethods: 'Installationsoptionen',
    upgradeGuide: 'Upgrade von 0.1.x',
    windowsInstall:
      'Prüfen Sie {0} oder laden Sie {1} herunter. Beide verwenden Ihr Konto. Der System-PATH bleibt unverändert.',
    npmBuild:
      'npm 12 benötigt die Erlaubnis, SQLite zu bauen. Ältere npm-Versionen können weitere Installationsskripte ausführen.',
    bashInstall:
      'Prüfen Sie {0} vor der Ausführung. Das Skript installiert {1} für Ihr Konto, baut nur den SQLite-Treiber und lässt Shell-Profile unverändert.',
    beforeUpgrade:
      'Upgrade von 0.1.x? Beenden Sie laufende Workflows und erstellen Sie zuerst eine Sicherung.',
    startHome:
      'Öffnen Sie Home mit {0}. Wählen Sie beim Einrichten {1} oder öffnen Sie in einem leeren Ordner {2} und drücken Sie {3}. {4}',
    firstRunGuide: 'Ersten Workflow ausführen',
    downloadRun: 'Laden Sie {0} herunter und führen Sie den Befehl im selben Ordner aus',
    lookFor: 'Das letzte JSON-Ereignis sollte die Begrüßung {0} und den Zählerstand {1} enthalten.',
    top: 'Nach oben',
    close: 'Schließen',
    template:
      'Eine Workflow-Vorlage für Ihr Team. Ersetzen Sie den MCP-Beispielserver und das Beispieltool durch Ihre eigenen und prüfen Sie, ob die Modell-IDs zu den konfigurierten Anbietern passen.',
    localWarning:
      'Das lokale Modell setzt eine selbst kompilierte Version mit einem kompatiblen Server voraus, der als {0} registriert ist.',
    copyYaml: 'YAML kopieren',
    download: 'Herunterladen',
  },
  fr: {
    missingTitle: '404 · Page introuvable · Relavium',
    missingHeading: 'Page introuvable.',
    missingHint: 'La page a peut-être été déplacée ou le lien n’est plus à jour.',
    home: 'Retour à l’accueil',
    pageTitle: 'Relavium — Plateforme d’agents IA privilégiant l’exécution locale',
    description:
      'Lancez un agent IA dans votre terminal. Avec Relavium, combinez des modèles, connectez des outils MCP et transformez une session en workflow YAML réutilisable.',
    ogTitle: 'Relavium — Plusieurs modèles. Une seule équipe.',
    ogDescription:
      'Une plateforme d’agents IA qui privilégie l’exécution locale pour vos conversations et vos workflows multimodèles.',
    ogAlt: 'Un petit robot à l’écharpe orange contemple une vallée alpine.',
    skip: 'Aller au contenu',
    mainNav: 'Navigation principale',
    playground: 'Démo',
    platform: 'Plateforme',
    catalog: 'Catalogue',
    docs: 'Documentation',
    github: 'Relavium sur GitHub',
    start: 'Démarrer',
    language: 'Choisir la langue',
    menu: 'Menu',
    kicker: 'Agents IA · Exécution locale par défaut',
    lead: 'Créez une équipe d’agents dans votre terminal. Réunissez modèles cloud, modèles locaux et outils MCP dans un même workflow réutilisable.',
    closeExample: 'Fermer l’exemple',
    trail: 'Exemple de workflow pour les notes de version',
    step1: 'Étape 1, {model} d’{provider} lit les demandes de fusion via MCP',
    step2: 'Étape 2, {model} rédige les notes de version sur votre serveur {provider} local',
    step3: 'Étape 3, {model} d’{provider} compare le brouillon aux modifications d’origine',
    local: 'Local',
    copyInstall: 'Copier la commande d’installation',
    next: 'Étape suivante',
    try: 'Tester le workflow',
    labKicker: 'Démo interactive',
    labTitle: 'À vous de diriger l’équipe.',
    runInTerminal: 'Exécuter un workflow dans votre terminal',
    labSubtitle: 'Choisissez une tâche et un modèle pour chaque agent. Vous avez le dernier mot.',
    tasks: 'Exemple de tâche',
    task1: 'Notes de version',
    task2: 'Synthèse',
    task3: 'Réponse client',
    scout: 'Recherche',
    writer: 'Rédaction',
    reviewer: 'Relecture',
    scoutModel: 'Modèle de recherche',
    writerModel: 'Modèle de rédaction',
    reviewerModel: 'Modèle de relecture',
    localNote: '¹ Exemple avec un modèle local. Connectez un serveur compatible dans la {0}.',
    source: 'version compilée à partir des sources',
    simulation: 'Simulation sur données fictives. Aucun appel API.',
    viewYaml: 'Voir le YAML',
    history: 'Historique d’exécution',
    platformKicker: 'La plateforme',
    platformTitle: 'Comment ça marche ?',
    platformSubtitle:
      'Utilisez les clés API de vos fournisseurs ou connectez un modèle local dans la version compilée à partir des sources. L’accès aux modèles via Relavium figure sur notre feuille de route.',
    q1: 'Les agents peuvent-ils utiliser des fournisseurs différents ?',
    a1: 'Oui. Vous pouvez confier à Gemini la relecture d’un texte de Claude ou utiliser un modèle d’un fournisseur compatible avec OpenAI. Chaque agent a ses propres consignes, son modèle et ses outils. Vous pouvez aussi lancer plusieurs agents en parallèle et regrouper leurs résultats.',
    keys: 'Avec vos propres clés, le moteur s’exécute sur votre ordinateur. Les requêtes sont envoyées directement aux fournisseurs choisis. Aucun compte Relavium n’est nécessaire.',
    q2: 'Puis-je utiliser un modèle installé sur mon ordinateur ?',
    a2: 'La version compilée à partir des sources inclut un assistant de configuration pour les serveurs locaux. Démarrez un serveur compatible comme Ollama, LM Studio ou llama.cpp, connectez-le et choisissez un modèle installé. Les fonctions disponibles dépendent du modèle et du serveur.',
    localGuide: 'Guide des modèles locaux',
    q3: 'Que puis-je connecter via MCP ?',
    a3: 'Connectez un agent à un serveur Model Context Protocol relié à votre dépôt de code, votre service d’assistance ou votre base de connaissances. Par exemple, autorisez un agent à interroger la base et transmettez uniquement les résultats à l’agent de rédaction.',
    q4: 'Comment transformer une conversation en workflow ?',
    a4: 'Lancez une session avec {0}. Utilisez {1} pour enregistrer un premier fichier YAML. Modifiez les étapes, ajoutez des agents ou prévoyez une pause pour une décision humaine. Relisez le fichier dans Git, lancez le workflow en ligne de commande ou en intégration continue et consultez l’historique des événements avec {2}.',
    q5: 'Relavium proposera-t-il un accès aux modèles ?',
    a5: 'C’est prévu. Vous pourrez payer votre consommation via Relavium sans avoir à gérer les clés des fournisseurs. Les requêtes aux modèles passeront par Relavium et le workflow continuera de s’exécuter sur votre ordinateur.',
    cloud:
      'Pour les équipes, nous prévoyons aussi la possibilité d’exécuter des workflows entiers dans le cloud. Vous pourrez toujours utiliser vos propres clés.',
    q6: 'Où puis-je utiliser Relavium ?',
    a6: '{0}. Une application de bureau est prévue. Elle permettra de discuter avec les agents, de concevoir des workflows visuellement et de suivre leur exécution. Une extension VS Code est également prévue.',
    cli: 'L’interface en ligne de commande (CLI) est déjà disponible',
    installTitle: 'Votre premier workflow.',
    installSubtitle:
      'Installez la CLI, puis essayez un petit workflow sans clé API. La CLI nécessite Node.js 22 ou une version ultérieure.',
    firstAgent: 'Configurer votre premier agent',
    status: 'CLI disponible · Application de bureau prévue',
    install: 'Installer Relavium',
    copyRun: 'Copier la commande d’exécution de l’exemple',
    installOptions: 'Guide d’installation',
    installMethods: 'Options d’installation',
    upgradeGuide: 'Mise à jour depuis 0.1.x',
    windowsInstall:
      'Vérifiez {0} ou téléchargez {1}. Les deux utilisent votre compte et conservent le PATH du système.',
    npmBuild:
      'npm 12 demande votre autorisation pour compiler SQLite. Les versions antérieures de npm peuvent exécuter d’autres scripts d’installation.',
    bashInstall:
      'Vérifiez {0} avant de l’exécuter. Ce script installe {1} pour votre compte, compile uniquement le pilote SQLite et conserve vos profils de shell.',
    beforeUpgrade:
      'Vous utilisez la version 0.1.x ? Terminez les workflows en cours et faites une sauvegarde avant la mise à jour.',
    startHome:
      'Saisissez {0} pour ouvrir Home. Choisissez {1} lors de la configuration ou ouvrez {2} dans un dossier vide et appuyez sur {3}. {4}',
    firstRunGuide: 'Lancer votre premier workflow',
    downloadRun: 'Téléchargez {0} et lancez la commande dans le même dossier',
    lookFor: 'Le dernier événement JSON doit contenir le message {0} et un compteur égal à {1}.',
    top: 'Retour en haut',
    close: 'Fermer',
    template:
      'Voici un modèle de workflow pour l’équipe choisie. Remplacez le serveur et l’outil MCP de l’exemple par les vôtres et vérifiez les identifiants des modèles auprès des fournisseurs configurés.',
    localWarning:
      'Le modèle local nécessite une version compilée à partir des sources et un serveur compatible enregistré sous le nom {0}.',
    copyYaml: 'Copier le YAML',
    download: 'Télécharger',
  },
  ar: {
    missingTitle: '404 · الصفحة غير موجودة · Relavium',
    missingHeading: 'الصفحة غير موجودة',
    missingHint: 'ربما تغيّر عنوان الصفحة أو لم يعد الرابط صالحًا.',
    home: 'العودة إلى الصفحة الرئيسية',
    pageTitle: 'Relavium — منصة لوكلاء الذكاء الاصطناعي تعطي الأولوية للتشغيل المحلي',
    description:
      'ابدأ بوكيل ذكاء اصطناعي في الطرفية. اجمع بين نماذج متعددة واربط أدوات MCP وحوّل جلستك إلى سير عمل قابل لإعادة الاستخدام بصيغة YAML مع Relavium.',
    ogTitle: 'Relavium — نماذج متعددة. فريق واحد.',
    ogDescription:
      'منصة لوكلاء الذكاء الاصطناعي تعطي الأولوية للتشغيل المحلي في المحادثات ومسارات العمل التي تجمع عدة نماذج.',
    ogAlt: 'روبوت صغير يرتدي وشاحًا برتقاليًا ويطلّ على وادٍ في جبال الألب.',
    skip: 'انتقل إلى المحتوى',
    mainNav: 'التنقل الرئيسي',
    playground: 'جرّب المنصة',
    platform: 'المنصة',
    catalog: 'دليل النماذج',
    docs: 'التوثيق',
    github: 'مشروع Relavium على GitHub',
    start: 'ابدأ الآن',
    language: 'اختر اللغة',
    menu: 'القائمة',
    kicker: 'وكلاء ذكاء اصطناعي بأولوية للتشغيل المحلي',
    lead: 'كوّن فريقًا من الوكلاء في الطرفية. اجمع النماذج السحابية والمحلية وأدوات MCP في سير عمل واحد يمكنك استخدامه مرارًا.',
    closeExample: 'أغلق المثال',
    trail: 'مثال على سير عمل لإعداد ملاحظات الإصدار',
    step1: 'الخطوة الأولى، يقرأ نموذج {model} من {provider} طلبات الدمج عبر MCP',
    step2: 'الخطوة الثانية، يصوغ نموذج {model} ملاحظات الإصدار على خادم {provider} المحلي لديك',
    step3: 'الخطوة الثالثة، يقارن نموذج {model} من {provider} المسودة بالتغييرات الأصلية',
    local: 'محلي',
    copyInstall: 'انسخ أمر التثبيت',
    next: 'الخطوة التالية',
    try: 'جرّب سير العمل',
    labKicker: 'تجربة سير العمل',
    labTitle: 'أعطِ فريقك مهمة.',
    runInTerminal: 'شغّل سير عمل في الطرفية',
    labSubtitle: 'اختر مهمة وحدّد نموذجًا لكل وكيل. القرار الأخير لك.',
    tasks: 'مهمة تجريبية',
    task1: 'ملاحظات الإصدار',
    task2: 'ملخص بحثي',
    task3: 'ردّ الدعم',
    scout: 'الباحث',
    writer: 'الكاتب',
    reviewer: 'المراجع',
    scoutModel: 'نموذج الباحث',
    writerModel: 'نموذج الكاتب',
    reviewerModel: 'نموذج المراجع',
    localNote: '¹ مثال لنموذج محلي. يتطلب ربط خادم متوافق في {0}.',
    source: 'النسخة المبنية من الشيفرة المصدرية',
    simulation: 'محاكاة ببيانات تجريبية دون استدعاء أي واجهة برمجة.',
    viewYaml: 'اعرض ملف YAML',
    history: 'سجل التشغيل',
    platformKicker: 'المنصة',
    platformTitle: 'كيف تعمل المنصة؟',
    platformSubtitle:
      'استخدم مفاتيح مزوّدي النماذج الخاصة بك أو اربط نموذجًا محليًا في النسخة المبنية من الشيفرة المصدرية. نخطط لإتاحة الوصول إلى النماذج عبر Relavium.',
    q1: 'هل يمكن للوكلاء استخدام نماذج من مزوّدين مختلفين؟',
    a1: 'نعم. يمكنك مثلًا أن تطلب من Gemini مراجعة نص كتبه Claude، أو تستخدم نموذجًا من مزوّد متوافق مع OpenAI. لكل وكيل تعليماته ونموذجه وأدواته. ويمكنك أيضًا تشغيل عدة وكلاء بالتوازي ثم دمج نتائجهم.',
    keys: 'عند استخدام مفاتيحك الخاصة، يعمل المحرّك على جهازك وتنتقل طلبات النماذج مباشرة إلى المزوّدين الذين تختارهم. لست بحاجة إلى حساب في Relavium.',
    q2: 'هل يمكنني استخدام نموذج على جهازي؟',
    a2: 'تتضمن النسخة المبنية من الشيفرة المصدرية معالجًا لإعداد خادم محلي. شغّل خادمًا متوافقًا مثل Ollama أو LM Studio أو llama.cpp، ثم اربطه بالمنصة واختر نموذجًا مثبّتًا عليه. تختلف الإمكانات المتاحة حسب النموذج والخادم.',
    localGuide: 'دليل النماذج المحلية',
    q3: 'ما الذي يمكنني ربطه عبر MCP؟',
    a3: 'اربط الوكيل بخادم يعمل ببروتوكول سياق النموذج (MCP) للوصول إلى مستودع الشيفرة أو مركز الدعم أو قاعدة المعرفة. يمكنك مثلًا إتاحة أداة البحث للباحث وحصر عمل الكاتب في النتائج التي تصله منه.',
    q4: 'كيف أحوّل المحادثة إلى سير عمل؟',
    a4: 'ابدأ جلسة بالأمر {0} واستخدم {1} لحفظ ملف YAML أولي. يمكنك تعديل الخطوات أو إضافة وكلاء أو إيقاف سير العمل مؤقتًا بانتظار قرار بشري. راجع الملف في Git، وشغّله من سطر الأوامر أو عبر التكامل المستمر، واطّلع على سجل الأحداث باستخدام {2}.',
    q5: 'هل ستتيح Relavium الوصول إلى النماذج؟',
    a5: 'نعم، نخطط لذلك. ستتمكن من دفع تكلفة استخدام النماذج عبر Relavium دون إدارة مفاتيح المزوّدين بنفسك. ستمرّ طلبات النماذج عبر Relavium فيما يظل سير العمل على جهازك.',
    cloud:
      'ونخطط على نحو منفصل لإتاحة تشغيل سير العمل بالكامل في السحابة للفرق. وسيظل بإمكانك استخدام مفاتيحك الخاصة.',
    q6: 'أين يمكنني استخدام Relavium؟',
    a6: '{0}. نخطط لتطبيق للحاسوب يتيح المحادثة وتصميم سير العمل بصريًا ومتابعة التنفيذ. ونخطط أيضًا لإضافة خاصة بمحرر VS Code.',
    cli: 'واجهة سطر الأوامر (CLI) متاحة الآن',
    installTitle: 'أول تشغيل لك.',
    installSubtitle:
      'ثبّت واجهة سطر الأوامر، ثم جرّب سير عمل بسيطًا لا يتطلب مفتاح API. يلزم الإصدار 22 من Node.js أو إصدار أحدث.',
    firstAgent: 'إعداد وكيلك الأول',
    status: 'واجهة سطر الأوامر متاحة · تطبيق الحاسوب مخطط له',
    install: 'ثبّت Relavium',
    copyRun: 'انسخ أمر تشغيل المثال',
    installOptions: 'دليل التثبيت',
    installMethods: 'خيارات التثبيت',
    upgradeGuide: 'الترقية من 0.1.x',
    windowsInstall:
      'راجع {0} أو نزّل {1}. يعمل كلاهما بحسابك الحالي ويتركان متغير PATH للنظام دون تغيير.',
    npmBuild: 'يتطلب npm 12 إذنًا لبناء SQLite. قد تشغّل إصدارات npm الأقدم نصوص تثبيت أخرى.',
    bashInstall:
      'راجع {0} قبل تشغيله. يثبّت {1} لحسابك ويبني برنامج تشغيل SQLite فقط ويترك ملفات إعداد الصدفة دون تغيير.',
    beforeUpgrade:
      'هل تحدّث من الإصدار 0.1.x؟ أنهِ مهام سير العمل الجارية واحفظ نسخة احتياطية أولًا.',
    startHome:
      'اكتب {0} لفتح Home. اختر {1} أثناء الإعداد أو افتح {2} في مجلد فارغ واضغط على {3}. {4}',
    firstRunGuide: 'شغّل سير العمل الأول',
    downloadRun: 'نزّل ملف {0} ونفّذ الأمر من المجلد نفسه',
    lookFor: 'ابحث في آخر حدث بصيغة JSON عن الرسالة {0} والقيمة {1} للعدّاد.',
    top: 'العودة إلى الأعلى',
    close: 'إغلاق',
    template:
      'قالب سير عمل للفريق الذي اخترته. استبدل خادم MCP والأداة في المثال بالخادم والأداة لديك، وتحقّق من معرّفات النماذج لدى المزوّدين الذين أعددتهم.',
    localWarning:
      'يتطلب النموذج المحلي نسخة مبنية من الشيفرة المصدرية وخادمًا متوافقًا مسجّلًا باسم {0}.',
    copyYaml: 'انسخ ملف YAML',
    download: 'تنزيل',
  },
  zh: {
    missingTitle: '404 · 找不到页面 · Relavium',
    missingHeading: '找不到页面',
    missingHint: '页面可能已移动，或链接已失效。',
    home: '返回首页',
    pageTitle: 'Relavium — 本地优先的 AI 智能体平台',
    description:
      '在终端里与 AI 智能体开始对话。用 Relavium 组合不同模型、连接 MCP 工具，把一次会话转成可复用的 YAML 工作流。',
    ogTitle: 'Relavium — 多个模型，一个团队。',
    ogDescription: '本地优先的 AI 智能体平台，支持对话和多模型协作工作流。',
    ogAlt: '一个围着橙色围巾的小机器人眺望阿尔卑斯山谷。',
    skip: '跳到正文',
    mainNav: '主导航',
    playground: '体验',
    platform: '平台',
    catalog: '模型目录',
    docs: '文档',
    github: '在 GitHub 上查看 Relavium',
    start: '开始使用',
    language: '选择语言',
    menu: '菜单',
    kicker: '本地优先的 AI 智能体平台',
    lead: '在终端里组建你的智能体团队。让云端模型、本地模型和 MCP 工具在同一个工作流中协作，随时复用。',
    closeExample: '关闭示例',
    trail: '生成版本说明的工作流示例',
    step1: '第一步，{provider} 的 {model} 通过 MCP 读取已合并的拉取请求',
    step2: '第二步，{model} 在本地 {provider} 服务器上起草版本说明',
    step3: '第三步，{provider} 的 {model} 对照原始变更核对草稿',
    local: '本地',
    copyInstall: '复制安装命令',
    next: '下一步',
    try: '试用工作流',
    labKicker: '工作流体验',
    labTitle: '让智能体协作起来。',
    runInTerminal: '在终端中运行工作流',
    labSubtitle: '选择一项任务，为每个智能体指定模型。最后由你来决定是否通过。',
    tasks: '示例任务',
    task1: '版本说明',
    task2: '调研简报',
    task3: '客服回复',
    scout: '调研员',
    writer: '撰稿人',
    reviewer: '审核员',
    scoutModel: '调研员使用的模型',
    writerModel: '撰稿人使用的模型',
    reviewerModel: '审核员使用的模型',
    localNote: '¹ 这是本地模型示例。需要在{0}中连接兼容的服务器。',
    source: '从源码构建的版本',
    simulation: '使用示例数据进行模拟，不会调用 API。',
    viewYaml: '查看 YAML',
    history: '运行记录',
    platformKicker: '平台介绍',
    platformTitle: '如何协作？',
    platformSubtitle:
      '你可以使用自己的服务商 API 密钥，也可以在从源码构建的版本中连接本地模型。我们还计划让你直接通过 Relavium 使用模型。',
    q1: '不同智能体能使用不同服务商的模型吗？',
    a1: '可以。例如，让 Claude 起草，再交给 Gemini 审核。你也可以使用兼容 OpenAI 接口的服务商提供的模型。每个智能体都有自己的指令、模型和工具。你还可以让多个智能体并行执行，再合并结果。',
    keys: '使用自己的密钥时，引擎在你的电脑上运行，模型请求直接发送给你选择的服务商。无需注册 Relavium 账号。',
    q2: '可以使用电脑上的本地模型吗？',
    a2: '从源码构建的版本提供本地服务器设置向导。启动 Ollama、LM Studio 或 llama.cpp 等兼容服务器，连接后选择已安装的模型。可用功能取决于模型和服务器。',
    localGuide: '本地模型指南',
    q3: '通过 MCP 可以连接哪些服务？',
    a3: '借助模型上下文协议（MCP）服务器，你可以将智能体连接到代码仓库、客服系统或知识库。例如，只让调研员使用搜索工具，撰稿人则根据搜索结果写作。',
    q4: '如何把对话转成工作流？',
    a4: '运行 {0} 开始会话，再用 {1} 保存一份初始 YAML 文件。你可以调整步骤、添加智能体，或在需要人工决策时暂停工作流。在 Git 中审阅文件，通过命令行或持续集成（CI）运行工作流，再用 {2} 查看事件记录。',
    q5: '以后能通过 Relavium 直接使用模型吗？',
    a5: '我们有这个计划。届时，你可以通过 Relavium 按模型用量付费，无需自行管理服务商密钥。模型请求将通过 Relavium 转发，工作流仍在你的电脑上运行。',
    cloud: '另一个面向团队的计划是支持在云端运行整个工作流。你仍然可以使用自己的密钥。',
    q6: '可以在哪里使用 Relavium？',
    a6: '{0}。桌面应用已在计划中，将支持对话、可视化工作流设计和运行监控。我们也计划推出 VS Code 扩展。',
    cli: '命令行工具（CLI）现已可用',
    installTitle: '首次运行。',
    installSubtitle:
      '安装 CLI，试试这个无需 API 密钥的小型工作流。需要使用 Node.js 22 或更高版本。',
    firstAgent: '配置你的第一个智能体',
    status: 'CLI 现已可用 · 桌面应用已在计划中',
    install: '安装 Relavium',
    copyRun: '复制示例运行命令',
    installOptions: '安装指南',
    installMethods: '安装选项',
    upgradeGuide: '从 0.1.x 升级',
    windowsInstall: '请先查看 {0} 或下载 {1}。两者均使用当前账户，不更改系统 PATH。',
    npmBuild: 'npm 12 需要获得构建 SQLite 的权限。较早版本的 npm 还可能运行其他安装脚本。',
    bashInstall:
      '运行前请检查 {0}。该脚本为当前用户安装 {1}，只构建 SQLite 驱动程序，且不会更改 Shell 配置文件。',
    beforeUpgrade: '从 0.1.x 升级？请先结束正在运行的工作流并备份。',
    startHome: '运行 {0} 打开 Home。在设置时选择 {1}，或在没有工作流的目录中打开 {2} 并按 {3}。{4}',
    firstRunGuide: '运行第一个工作流',
    downloadRun: '下载 {0}，在文件所在的目录中运行以下命令',
    lookFor: '请在最后一条 JSON 事件中查找问候语 {0} 和计数值 {1}。',
    top: '返回顶部',
    close: '关闭',
    template:
      '这是为所选团队生成的工作流模板。请将示例中的 MCP 服务器和工具替换为你自己的，并核对模型 ID 是否与已配置的服务商一致。',
    localWarning: '使用本地模型需要从源码构建的版本，并将兼容的服务器注册为 {0}。',
    copyYaml: '复制 YAML',
    download: '下载',
  },
};
const uiText = {
  en: {
    pause: 'Pause animation',
    resume: 'Resume animation',
    example: 'Example',
    run: 'Run demo',
    running: 'Running…',
    stop: 'Stop',
    approve: 'Approve',
    reject: 'Reject',
    approval: 'Your approval needed',
    approved: 'Approved',
    rejected: 'Rejected',
    decision: 'Your decision',
    complete: 'Demo complete',
    retry: 'Run again',
    stopped: 'The workflow stopped at your review. Choose another model or try a different task.',
    request: 'Your request',
    copied: 'Command copied',
    copiedYaml: 'YAML copied',
    selected: 'Selected. Use your device’s Copy command.',
  },
  tr: {
    pause: 'Animasyonu duraklat',
    resume: 'Animasyonu sürdür',
    example: 'Örnek',
    run: 'Demoyu başlat',
    running: 'Çalışıyor…',
    stop: 'Durdur',
    approve: 'Onayla',
    reject: 'Reddet',
    approval: 'Onayınız bekleniyor',
    approved: 'Onaylandı',
    rejected: 'Reddedildi',
    decision: 'Kararınız',
    complete: 'Demo tamamlandı',
    retry: 'Tekrar çalıştır',
    stopped:
      'İş akışı inceleme adımında durdu. Başka bir model seçebilir veya farklı bir görev deneyebilirsiniz.',
    request: 'İsteğiniz',
    copied: 'Komut kopyalandı',
    copiedYaml: 'YAML kopyalandı',
    selected: 'Metin seçildi. Cihazınızın kopyalama komutunu kullanın.',
  },
  de: {
    pause: 'Animation pausieren',
    resume: 'Animation fortsetzen',
    example: 'Beispiel',
    run: 'Demo starten',
    running: 'Läuft…',
    stop: 'Stopp',
    approve: 'Freigeben',
    reject: 'Ablehnen',
    approval: 'Ihre Freigabe ist gefragt',
    approved: 'Freigegeben',
    rejected: 'Abgelehnt',
    decision: 'Ihre Entscheidung',
    complete: 'Demo beendet',
    retry: 'Erneut starten',
    stopped:
      'Der Workflow wurde bei der Prüfung angehalten. Wählen Sie ein anderes Modell oder probieren Sie eine andere Aufgabe aus.',
    request: 'Ihr Auftrag',
    copied: 'Befehl kopiert',
    copiedYaml: 'YAML kopiert',
    selected: 'Text ausgewählt. Verwenden Sie die Kopierfunktion Ihres Geräts.',
  },
  fr: {
    pause: 'Suspendre l’animation',
    resume: 'Reprendre l’animation',
    example: 'Exemple',
    run: 'Lancer la démo',
    running: 'En cours…',
    stop: 'Arrêter',
    approve: 'Approuver',
    reject: 'Refuser',
    approval: 'Votre accord est requis',
    approved: 'Approuvé',
    rejected: 'Refusé',
    decision: 'Votre décision',
    complete: 'Démo terminée',
    retry: 'Relancer',
    stopped:
      'Le workflow s’est arrêté à l’étape de validation. Changez de modèle ou essayez une autre tâche.',
    request: 'Votre demande',
    copied: 'Commande copiée',
    copiedYaml: 'YAML copié',
    selected: 'Texte sélectionné. Utilisez la commande de copie de votre appareil.',
  },
  ar: {
    pause: 'أوقف الحركة مؤقتًا',
    resume: 'استأنف الحركة',
    example: 'مثال',
    run: 'ابدأ التجربة',
    running: 'جارٍ التشغيل…',
    stop: 'إيقاف',
    approve: 'موافقة',
    reject: 'رفض',
    approval: 'بانتظار موافقتك',
    approved: 'تمت الموافقة',
    rejected: 'تم الرفض',
    decision: 'قرارك',
    complete: 'انتهت التجربة',
    retry: 'تشغيل مجددًا',
    stopped: 'توقف سير العمل عند المراجعة. اختر نموذجًا آخر أو جرّب مهمة مختلفة.',
    request: 'طلبك',
    copied: 'نُسخ الأمر',
    copiedYaml: 'نُسخ محتوى YAML',
    selected: 'حُدّد النص. استخدم أمر النسخ على جهازك.',
  },
  zh: {
    pause: '暂停动画',
    resume: '继续播放动画',
    example: '示例',
    run: '运行演示',
    running: '运行中…',
    stop: '停止',
    approve: '通过',
    reject: '拒绝',
    approval: '等待你审批',
    approved: '已通过',
    rejected: '已拒绝',
    decision: '你的决定',
    complete: '演示结束',
    retry: '再次运行',
    stopped: '工作流已在审核步骤停止。你可以换个模型或尝试其他任务。',
    request: '你的请求',
    copied: '命令已复制',
    copiedYaml: 'YAML 已复制',
    selected: '已选中文本，请使用设备的复制功能。',
  },
};
/** @param {string | null} tag @returns {Language | undefined} */
function languageFor(tag) {
  const code = tag?.toLowerCase().split('-')[0];
  if (
    code === 'en' ||
    code === 'tr' ||
    code === 'de' ||
    code === 'fr' ||
    code === 'ar' ||
    code === 'zh'
  )
    return code;
}

const preferenceKey = 'relavium.site.language';

/** @returns {Language} */
function initialLanguage() {
  const shared = languageFor(new URL(location.href).searchParams.get('lang'));
  if (shared) return shared;
  try {
    const saved = languageFor(localStorage.getItem(preferenceKey));
    if (saved) return saved;
  } catch {
    // Browsers may block storage. The picker and shared URLs still work.
  }
  return navigator.languages.map(languageFor).find((code) => code !== undefined) ?? 'en';
}

// Keep the original HTML nodes for English and insert only text and the
// existing inline elements for translations. No translation contains markup.
function bindPage() {
  const bindings = [...document.querySelectorAll('[data-i18n], [data-label]')].map((node) => {
    const label = node.getAttribute('data-label');
    const name = label ?? node.getAttribute('data-i18n');
    if (!name) throw new Error('Missing translation key');
    const attribute = label
      ? node.classList.contains('stop')
        ? 'title'
        : 'aria-label'
      : node instanceof HTMLMetaElement
        ? 'content'
        : null;
    const initial = attribute ? (node.getAttribute(attribute) ?? '') : '';
    const children = [...node.childNodes];
    const slots = [...node.children];
    return (/** @type {Language} */ code) => {
      const translation = code === 'en' ? undefined : pageText[code][name];
      let value = translation;
      if (attribute === 'title' && translation) {
        const model =
          typeof releaseTeam === 'undefined' ? undefined : releaseTeam[Number(name.slice(4)) - 1];
        value = model
          ? translation.replace('{model}', model.label).replace('{provider}', model.providerLabel)
          : undefined;
      }
      if (attribute) {
        node.setAttribute(attribute, value ?? initial);
        if (attribute === 'aria-label' && node.hasAttribute('title'))
          node.setAttribute('title', value ?? initial);
      } else {
        const parts = value?.split(/\{(\d+)\}/);
        if (!parts || parts.some((part, i) => i % 2 && !slots[Number(part)])) {
          node.replaceChildren(...children);
        } else {
          node.replaceChildren(...parts.map((part, i) => (i % 2 ? slots[Number(part)] : part)));
        }
      }
    };
  });
  const picker = element('select', '#language');
  const badge = element('span', '#language-code');
  /** @param {Language} code */
  function apply(code, explicit = false) {
    language = code;
    words = uiText[code];
    document.documentElement.lang = code === 'zh' ? 'zh-Hans' : code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    picker.value = code;
    badge.textContent = code === 'zh' ? '中文' : code === 'ar' ? 'العربية' : code.toUpperCase();
    for (const render of bindings) render(code);
    for (const link of document.links) {
      if (link.hasAttribute('data-home') && explicit) link.search = '?lang=' + code;
    }
    document.dispatchEvent(new Event('languagechange'));
  }
  picker.addEventListener('change', () => {
    const code = languageFor(picker.value);
    if (!code) return;
    apply(code, true);
    const url = new URL(location.href);
    url.searchParams.set('lang', code);
    if (url.protocol === 'https:' || url.protocol === 'http:')
      history.replaceState(history.state, '', url);
    try {
      localStorage.setItem(preferenceKey, code);
    } catch {
      // Keep the in-page choice when storage is unavailable.
    }
  });
  apply(language, !!languageFor(new URL(location.href).searchParams.get('lang')));
}

/** Keep Latin model names and technical identifiers in order inside Arabic text.
 * @param {string} text
 */
function identifier(text) {
  return language === 'ar' ? '\u2066' + text + '\u2069' : text;
}

let language = initialLanguage();
let words = uiText[language];

function setupNavigation() {
  const menu = element('button', '#menu');
  const links = element('nav');
  /** @param {boolean} open */
  function toggle(open) {
    menu.setAttribute('aria-expanded', String(open));
    links.classList.toggle('open', open);
    if (open) links.querySelector('a')?.focus({ preventScroll: true });
  }
  menu.addEventListener('click', () => toggle(!links.classList.contains('open')));
  document.addEventListener('click', (event) => {
    if (event.target instanceof Node && !menu.contains(event.target)) toggle(false);
  });
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Node && !links.contains(event.target) && event.target !== menu)
      toggle(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && links.classList.contains('open')) {
      toggle(false);
      menu.focus();
    }
  });
}

function setupInstallers() {
  const options = element('template', '#install-options');
  for (const slot of document.querySelectorAll('[data-install-options]')) {
    slot.replaceWith(options.content.cloneNode(true));
  }
  const commands = new Map([
    ['bash', ['$', '(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)']],
    ['ps', ['PS', 'irm https://relavium.ai/install.ps1 | iex']],
    ['cmd', ['>', String.raw`.\install.cmd`]],
    ['npm', ['$', 'npm install -g relavium --allow-scripts=better-sqlite3']],
  ]);
  const buttons = [...document.querySelectorAll('button')].filter(
    (button) => button.dataset.installer,
  );
  const tips = [...document.querySelectorAll('p')].filter((tip) => tip.dataset.method);
  /** @param {string} method */
  function select(method) {
    const command = commands.get(method);
    if (!command) return;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.installer === method));
    }
    for (const row of document.querySelectorAll('[data-install-command]')) {
      const prompt = row.querySelector('span');
      const code = row.querySelector('code');
      if (prompt && code) {
        prompt.textContent = command[0];
        code.textContent = command[1];
      }
    }
    for (const tip of tips) tip.hidden = tip.dataset.method !== method;
  }
  for (const button of buttons) {
    button.addEventListener('click', () => select(button.dataset.installer ?? ''));
  }
  select(/^Win/i.test(navigator.platform) ? 'ps' : 'bash');
}

function setupCopy() {
  const notice = element('div', '.notice');
  let reset = 0;
  document.addEventListener('languagechange', () => {
    notice.textContent = '';
  });
  document.querySelectorAll('button.copy').forEach((button) => {
    const code = button.closest('.command')?.querySelector('code') ?? element('code', '#yaml');
    button.addEventListener('click', async () => {
      const container = button.closest('dialog') ?? document.body;
      if (notice.parentNode !== container) container.append(notice);
      try {
        const text = code.textContent ?? '';
        await navigator.clipboard.writeText(
          code.id === 'yaml' || code.closest('pre') ? text : text.trim().replace(/\s+/g, ' '),
        );
        notice.textContent =
          code.closest('pre') && document.body.classList.contains('manual')
            ? language === 'tr'
              ? 'Kod kopyalandı'
              : 'Code copied'
            : code.id === 'yaml'
              ? words.copiedYaml
              : words.copied;
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        notice.textContent = words.selected;
      }
      window.clearTimeout(reset);
      reset = window.setTimeout(() => {
        notice.textContent = '';
      }, 2400);
    });
  });
}

/** @param {HTMLButtonElement[]} stops */
function setupHandoffs(stops) {
  const trail = element('div', '.trail');
  const motion = element('button', '#motion');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const jobs = [...trail.querySelectorAll('.job')];
  const paths = [...trail.querySelectorAll('.trail-line')].map((leg) => {
    const curve = leg.querySelector('path');
    const page = leg.querySelector('.parcel');
    if (!curve || !(page instanceof SVGSVGElement)) throw new Error('Missing handoff drawing');
    const length = curve.getTotalLength();
    return { curve, page, length };
  });

  // Hold each stop long enough to read it, then send its output along the
  // existing ink line. A short rest after review separates consecutive runs.
  const work = 2100;
  const travel = 1500;
  const stride = work + travel;
  const reviewEnd = stride * paths.length + work;
  const cycle = reviewEnd + 2900;
  let elapsed = 0;
  let frame = 0;
  let wake = 0;
  let lastTime = 0;
  let visible = false;
  let paused = false;
  let inspecting = false;

  function resetJobs() {
    stops.forEach((stop, i) => {
      delete stop.dataset.phase;
      jobs[i].textContent = demos[language].team[i].idle;
    });
  }

  function paint() {
    stops.forEach((stop, i) => {
      const time = elapsed - i * stride;
      const phase = time < 0 ? 'waiting' : time < work ? 'working' : 'done';
      if (stop.dataset.phase !== phase) {
        stop.dataset.phase = phase;
        jobs[i].textContent = demos[language].team[i][phase === 'waiting' ? 'idle' : phase];
      }
      const leg = paths[i];
      if (!leg) return;
      const progress = (time - work) / travel;
      if (progress <= 0 || progress >= 1) {
        if (leg.page.style.opacity) leg.page.removeAttribute('style');
        return;
      }
      // Both SVGs use a 100 × 60 viewBox. Percent positions follow the
      // responsive curve without stretching the paper on small screens.
      const t = (1 - Math.cos(Math.PI * progress)) / 2;
      const point = leg.curve.getPointAtLength(leg.length * t);
      const scale = Math.min(1, progress * 6, (1 - progress) * 6);
      const style = leg.page.style;
      style.left = point.x + '%';
      style.top = (point.y / 60) * 100 + '%';
      style.opacity = String(scale);
      style.transform =
        'translate(-50%, -50%) rotate(' + (t * 24 - 12) + 'deg) scale(' + (0.6 + 0.4 * scale) + ')';
    });
  }

  /** @param {number} time */
  function tick(time) {
    if (lastTime) elapsed = (elapsed + time - lastTime) % cycle;
    lastTime = time;
    paint();
    // Only a moving page needs a frame-by-frame update.
    const withinStep = elapsed % stride;
    const hold = elapsed >= reviewEnd ? cycle - elapsed : work - withinStep;
    if (hold > 0) {
      wake = window.setTimeout(() => {
        frame = requestAnimationFrame(tick);
      }, hold);
    } else {
      frame = requestAnimationFrame(tick);
    }
  }

  function update() {
    cancelAnimationFrame(frame);
    window.clearTimeout(wake);
    if (lastTime) elapsed = (elapsed + performance.now() - lastTime) % cycle;
    lastTime = 0;
    const manual = inspecting || reduced.matches;
    motion.hidden = manual;
    const action = paused ? words.resume : words.pause;
    motion.title = action;
    motion.setAttribute('aria-label', action);
    motion.querySelector('use')?.setAttribute('href', paused ? '#play' : '#pause');
    if (manual) {
      elapsed = 0;
      paths.forEach(({ page }) => page.removeAttribute('style'));
      resetJobs();
    } else if (visible && !document.hidden) {
      if (paused) paint();
      else frame = requestAnimationFrame(tick);
    }
  }

  motion.addEventListener('click', () => {
    paused = !paused;
    update();
  });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  });
  observer.observe(trail);
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', update);
  resetJobs();
  document.addEventListener('languagechange', () => {
    resetJobs();
    update();
  });
  return (/** @type {boolean} */ manual) => {
    inspecting = manual;
    update();
  };
}

function setupExample() {
  const stops = [...element('div', '.trail').querySelectorAll('button')];
  const inspect = setupHandoffs(stops);
  const story = element('div', '.story');
  const route = element('strong', '#sample-model');
  const caption = element('p', '#sample-text');
  const advance = element('button', '#advance');
  const link = element('a', '#try-workflow');
  const close = element('button', '#reset-example');
  let index = -1;

  /** @param {number} step */
  function show(step) {
    index = step;
    const demo = demos[language];
    const sample = demo.team[index];
    inspect(!!sample);
    stops.forEach((stop, i) => stop.setAttribute('aria-pressed', String(i === index)));
    story.classList.toggle('reading', !!sample);
    const selected = releaseTeam?.[index];
    const label = selected?.provider === 'ollama' ? demo.localRoute : selected?.label;
    const provider = selected ? selected.providerLabel + ' · ' + label : '';
    route.textContent = sample
      ? words.example + ' ' + identifier(index + 1 + '/3') + ' · ' + identifier(provider)
      : '';
    caption.textContent = sample?.handoff ?? '';
    close.hidden = !sample;
    advance.hidden = !sample || index === demo.team.length - 1;
    link.hidden = !advance.hidden;
  }

  stops.forEach((stop, i) => stop.addEventListener('click', () => show(index === i ? -1 : i)));
  advance.addEventListener('click', () => {
    show(index + 1);
    if (advance.hidden) link.focus({ preventScroll: true });
  });
  function dismiss() {
    const previous = stops[index];
    show(-1);
    previous.focus({ preventScroll: true });
  }
  close.addEventListener('click', dismiss);
  element('section', '.hero').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && index >= 0) dismiss();
  });
  document.addEventListener('languagechange', () => show(index));
  show(-1);
  for (const stop of stops) stop.disabled = false;
}

function setupPlayground() {
  const tasks = [...document.querySelectorAll('.tasks button')];
  const agents = [...document.querySelectorAll('.agents li')];
  const localModel = element('bdi', '[data-i18n=local]');
  const selectors = [...element('ol', '.agents').querySelectorAll('select')];
  const duties = [...document.querySelectorAll('.duty')];
  const run = element('button', '#run');
  const action = element('span', '#action');
  const cancel = element('button', '#cancel');
  const phase = element('strong', '#phase');
  const result = element('p', '#result');
  const history = element('details', '.trace');
  const log = element('ol', '#log');
  const local = element('p', '.local-note');
  const dialog = element('dialog');
  const download = element('a', '#download-yaml');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let scenarioIndex = 0;
  let timer = 0;
  let step = -1;
  /** @type {boolean | undefined} */
  let decision;

  const selectedTeam = () =>
    selectors.map((select) => {
      const chosen = models.find((model) => model.id === select.value);
      if (!chosen) throw new Error('Unknown model in playground');
      return chosen;
    });

  /** @param {typeof models[number]} model */
  function modelName(model) {
    return (
      identifier(model.label) +
      (model.provider === 'ollama' ? ' · ' + localModel.textContent + '¹' : '')
    );
  }

  // A language change redraws the current state without restarting the timer
  // or discarding the selected models, decision or run history.
  function render() {
    const scenario = demos[language].scenarios[scenarioIndex];
    const team = selectedTeam();
    const busy = step >= 0 && step < agents.length;
    const waiting = step === agents.length && decision === undefined;
    local.hidden = !team.some((model) => model.provider === 'ollama');
    tasks.forEach((item, i) => item.setAttribute('aria-pressed', String(i === scenarioIndex)));
    agents.forEach((agent, i) => {
      duties[i].textContent = scenario.duties[i];
      agent.classList.toggle('active', step === i);
      selectors[i].disabled = busy;
    });
    run.setAttribute('aria-disabled', String(busy));
    run.querySelector('svg')?.toggleAttribute('hidden', busy);
    cancel.hidden = !busy && !waiting;
    cancel.textContent = waiting ? words.reject : words.stop;
    action.textContent = busy
      ? words.running
      : waiting
        ? words.approve
        : step < 0
          ? words.run
          : words.retry;
    history.hidden = step < agents.length;
    const entries = team.map((model, i) => {
      const tool =
        i === 0 ? ' · ' + identifier('MCP\u00a0/\u00a0' + presets[scenarioIndex].tool) : '';
      return agents[i].querySelector('h3')?.textContent + ' · ' + modelName(model) + tool;
    });
    log.replaceChildren();
    if (!history.hidden) {
      entries.forEach((title, i) => {
        const entry = document.createElement('li');
        const heading = document.createElement('strong');
        heading.textContent = title;
        entry.append(heading, scenario.steps[i]);
        log.append(entry);
      });
    }
    if (decision !== undefined) {
      const verdict = decision ? words.approved : words.rejected;
      const entry = document.createElement('li');
      entry.textContent = words.decision + ' · ' + verdict;
      log.append(entry);
      phase.textContent = verdict + ' · ' + words.complete;
      result.textContent = decision ? scenario.result : words.stopped;
    } else {
      phase.textContent = busy ? entries[step] : waiting ? words.approval : words.request;
      result.textContent = busy ? scenario.steps[step] : waiting ? scenario.result : scenario.task;
    }
  }

  function reset() {
    window.clearTimeout(timer);
    step = -1;
    decision = undefined;
    history.open = false;
    render();
  }

  function advance() {
    step = reduced.matches ? agents.length : step + 1;
    render();
    if (step < agents.length) timer = window.setTimeout(advance, 2300);
  }

  tasks.forEach((button, index) => {
    button.addEventListener('click', () => {
      if (scenarioIndex === index) return;
      scenarioIndex = index;
      reset();
    });
  });

  function updateModels() {
    selectors.forEach((select, index) => {
      const previous = select.value || releaseModels[index];
      select.replaceChildren();
      // The local example doesn't assume a tool-capable server for Scout.
      for (const model of models) {
        if (index === 0 && model.provider === 'ollama') continue;
        select.add(new Option(modelName(model), model.id));
      }
      select.value = previous;
    });
  }
  updateModels();
  selectors.forEach((select) => select.addEventListener('change', reset));
  document.addEventListener('languagechange', () => {
    updateModels();
    render();
    if (dialog.open) refreshYaml();
  });
  function loadExample() {
    selectors.forEach((select, i) => {
      select.value = releaseModels[i];
    });
    scenarioIndex = 0;
    reset();
  }
  element('a', '#try-workflow').addEventListener('click', loadExample);

  run.addEventListener('click', () => {
    if (step === agents.length && decision === undefined) {
      decision = true;
      render();
    } else if (step < 0 || decision !== undefined) {
      decision = undefined;
      history.open = false;
      step = -1;
      advance();
    }
  });
  cancel.addEventListener('click', () => {
    if (step === agents.length) {
      decision = false;
      render();
    } else reset();
    run.focus({ preventScroll: true });
  });

  function refreshYaml() {
    if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
    const yaml = buildWorkflow(scenarioIndex, selectedTeam(), language);
    const file = presets[scenarioIndex].id + '.relavium.yaml';
    element('h3', '#filename').textContent = file;
    element('p', '#local-warning').hidden = local.hidden;
    element('code', '#yaml').textContent = yaml;
    download.href = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }));
    download.download = file;
  }
  element('button', '#show-yaml').addEventListener('click', () => {
    refreshYaml();
    dialog.showModal();
    element('pre').scrollTop = 0;
    element('pre').scrollLeft = 0;
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // A queued close event may follow a rapid reopen.
    URL.revokeObjectURL(download.href);
    download.removeAttribute('href');
  });
  loadExample();
}

// A missing browser capability in one enhancement must not disable the others.
function enhance(/** @type {() => void} */ setup, /** @type {string} */ ready) {
  try {
    setup();
    document.documentElement.classList.add(ready);
  } catch (error) {
    console.error('Website enhancement failed', ready, error);
  }
}

// Both copies of the install controls must exist before translations are bound.
if (document.querySelector('[data-install-options]')) enhance(setupInstallers, 'install-ready');
enhance(bindPage, 'language-ready');
if (document.body.classList.contains('manual')) {
  enhance(setupCopy, 'copy-ready');
} else if (!document.body.classList.contains('not-found')) {
  enhance(setupNavigation, 'navigation-ready');
  enhance(setupCopy, 'copy-ready');
  if (typeof releaseTeam !== 'undefined' && releaseTeam.length > 0) {
    enhance(setupExample, 'example-ready');
    enhance(setupPlayground, 'playground-ready');
  }
}
