# CLI kurulumu

npm ile birlikte [Node.js](https://nodejs.org/) 22 veya daha yeni bir sürüm kullanın. Terminali kendi kullanıcı hesabınızla açın. Aksi belirtilmedikçe kabuk örnekleri Bash veya Zsh içindir.

Terminalinize uygun komutu seçin. Her betik [CLI’ı](../../../../apps/cli/README.md) kendi kullanıcı hesabınıza kurar. Kurulumdan sonra `relavium --version` komutunun `0.2.0` gösterdiğini doğrulayın. Hâlâ eski sürüm görünüyorsa terminali yeniden açın ve PATH üzerinde hangi kurulumun önce geldiğini kontrol edin.

## macOS ve Linux

macOS veya Linux’ta x64 ya da arm64 Node.js, Bash veya Zsh ve curl gerekir. Önce [betiği inceleyin](../../../../site/install.sh). Komut betiği indirir ve hesabınızın izinleriyle çalıştırır. `sudo` kullanmayın.

```bash
(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)
```

Betik paketleri npm’in herkese açık deposundan alır. Kurulum sırasında bağımlılık betiklerini kapatır ve ardından yalnızca SQLite sürücüsünü hazırlar. Bu adım hazır bir ikili dosya indirebilir veya yerel derleme araçları gerektirebilir. Betik `~/.local/bin/relavium` bağlantısını değiştirmeden önce SQLite’ı ve CLI sürümünü kontrol eder. Kabuk profilinizi ve genel npm paketlerini değiştirmez. npm politikanız betikleri engelliyorsa kurumunuzun onayladığı kurulum yolunu kullanın.

PATH uyarısı alırsanız Bash veya Zsh’te `export PATH="$HOME/.local/bin:$PATH"` çalıştırın. Bu ayar açık terminal için geçerlidir. Kalıcı olması için satırı kabuğunuzun başlangıç dosyasına ekleyin. fish kullanıyorsanız `fish_add_path --move "$HOME/.local/bin"` çalıştırın. `command -v relavium` ile sonucu kontrol edin. Doğrudan `"$HOME/.local/bin/relavium"` da yazabilirsiniz. Belirli bir sürüm için incelediğiniz dosyayı indirin ve `bash install.sh --version X.Y.Z` komutunda yayımlanmış sürüm numarasını kullanın.

Başka bir kurulumdan geçiyorsanız terminali yeniden açın veya Bash ya da Zsh’te `hash -r` çalıştırın. Bir kabuk işlevi veya takma ad hâlâ öncelikliyse komutun tam yolunu kullanın.

## Windows

npm ile birlikte gelen x64 veya arm64 Node.js sürümünü kullanın. [PowerShell betiğini](../../../../site/install.ps1) inceleyin. Aşağıdaki komut betiği indirir ve hemen çalıştırır. PowerShell’i kendi kullanıcı hesabınızla açın.

```powershell
irm https://relavium.ai/install.ps1 | iex
```

Komut İstemi’nde (CMD) aynı kurucuyu Windows PowerShell üzerinden çalıştırın.

```cmd
powershell -NoProfile -c "irm https://relavium.ai/install.ps1 | iex"
```

PowerShell betiğinin SHA-256 değerini çalıştırmadan önce doğrulamak isterseniz [install.cmd](../../../../site/install.cmd) dosyasını indirip çalıştırın.

Windows’ta iki yöntem de Bash ile aynı npm ve SQLite kontrollerini yapar. Seçtiğiniz Node.js ile çalışan `%APPDATA%\npm\relavium.cmd` dosyasını oluşturur. Node.js’in yerini değiştirirseniz kurulumu tekrarlayın. Genel npm kurulumu zaten varsa güncellemeyi npm ile yapın. Kurumunuz betikleri engelliyorsa onaylı kurulum yolunu kullanın.

`relavium` bulunamazsa kullanıcı PATH ayarınıza `%APPDATA%\npm` ekleyip terminali yeniden açın. PowerShell’de `Get-Command relavium`, Komut İstemi’nde `where relavium` ile yolu kontrol edin. Home’u doğrudan PowerShell’den açmak için `& "$env:APPDATA\npm\relavium.cmd"` çalıştırın.

## Deneme klasörü açın

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Mevcut projelerin dışında yeni bir klasör kullanın. 0.2.0 sürümü etkileşimli terminalde [Home](home.md) ekranını açar. Kabuk komutu yazmadan önce `/exit` ile çıkın. [Örnek](first-run.md) motoru sınar. Geçmişi de sınamak için kaydettiğiniz bir iş akışını çalıştırın.

## Güncelleyin veya kaldırın

Yayımlanmış 0.2.0 sürümünü elle güncellemeniz gerekir. `/update` komutunu destekleyen sürümlerde, çalışan sürümü görmek için Home ekranında bu komutu açın. npm kurulumlarında **Check now** seçeneği npm’e bağlanır. Kurulum yapmadan kontrol etmek için terminalde `relavium update --check` komutunu kullanabilirsiniz.

Varsayılan olarak sürüm kontrolü yalnızca siz istediğinizde yapılır. `/settings updates` içinde **Notify me** seçeneği Home açıldığında günde bir kez kontrol eder. Web sitesinden kurduysanız **Automatic patches** aynı sürüm serisindeki yamaları otomatik kurabilir. Daha büyük güncellemeleri kendiniz inceleyip onaylayın. Yeni sürüme geçmek için uygulamayı yeniden başlatın.

Güncellemeden önce çalışan iş akışlarını bitirin, CLI’ı kapatın ve `~/.relavium` klasörünü yalnızca sizin erişebildiğiniz bir yere yedekleyin. En güncel sürüm için terminalinize uygun kurulum komutunu tekrarlayın. `relavium --version` ile sürümü kontrol edin. Geçmiş erişimini sınamak için [kaydedilmiş bir örneği çalıştırın](first-run.md).

**Özel önizlemeyi kullanıyorsanız** önce aşağıdaki adımlarla önizlemeyi kaldırın. Eski kurulum etkin görünmese bile özgün npm paketini, kurulum klasörünü ve komutun yedeğini koruyun.

- Genel npm kurulumunu `npm uninstall -g relavium` ile kaldırın.
- Bash ile kurduysanız önce açık oturumları kapatın. `readlink "$HOME/.local/bin/relavium"` ile etkin kurulumun yolunu kontrol edin. Betik, açık oturumlar için eski kurulumları saklar. `~/.local/share/relavium-cli` altında etkin olmayan ve `.relavium-install` işareti taşıyan `install-*` klasörlerini silebilirsiniz. Tamamen kaldırmak için betiğin oluşturduğu bağlantıyı ve kalan işaretli kurulumları silin.
- Windows betiğiyle kurduysanız oturumları kapatın. `%APPDATA%\npm\relavium.cmd` dosyasının `%APPDATA%\npm\relavium-cli` altındaki bir kurulumu başlattığını doğrulayın. Kaldırmak için yalnızca bu başlatıcıyı ve bu dizindeki `.relavium-install` işaretli `install-*` klasörlerini silin.

**Bağımsız kurucu (özel önizleme)**

Yukarıdaki herkese açık komutlar npm kullanır. Önizlemeyi denemeden önce tüm Relavium oturumlarını kapatın ve geçmişinizi yedekleyin. Doğrulanmış kurucu yeni sürümü test ettikten sonra hesabınızdaki tanıdığı Relavium komutunu devralabilir. npm paketini ve eski komutun yedeğini korur. Bir çakışma varsa devam etmeden önce komutun konumunu kontrol edin. Kurucuyu yönetici olarak çalıştırmayın.

Yeni bir terminalde `relavium --version` ile sürümü kontrol edin ve `relavium` yazarak Home ekranını açın. İmzalı sürümleri kontrol etmek için `/update` komutunu kullanın. Önizleme ayrı ayarlarla **Manual** modunda başlar. İndirilen güncelleme oturumlarınızın kapanmasını bekler. Bekleyen geçişi `/update` ekranından iptal edebilirsiniz. Önizlemeyi kaldırmak için tüm oturumları kapatıp ayrıca doğruladığınız kurucuyu `remove --confirm` ile çalıştırın. Kurucu eski komutu geri getirir. Paket veya yedek eksikse ya da değişmişse kaldırma işlemi durur. Tekrar denemeden önce özgün dosyaları yedeğinizden geri yükleyin.

[Anahtarlarınızı, proje dosyalarınızı ve geçmişinizi](../reference/privacy.md) ayrı yönetin.
