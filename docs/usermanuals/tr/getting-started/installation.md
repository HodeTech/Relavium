# CLI kurulumu

npm ile birlikte [Node.js](https://nodejs.org/) 22 veya daha yeni bir sürüm kullanın. Terminali kendi kullanıcı hesabınızla açın. Aksi belirtilmedikçe kabuk örnekleri Bash veya Zsh içindir.

**0.1.x sürümünden mi geçiyorsunuz?** Önce bu hesaptaki tüm çalıştırmaları bitirin veya iptal edin ve eski CLI’ı kapatın. Ardından `~/.relavium` dizinini yalnızca sizin erişebildiğiniz bir yere yedekleyin. 0.2.0 sürümünde Home’u açmak, eski sürümde hâlâ çalışan bir iş akışını çökmüş olarak işaretleyebilir. İlk veritabanı erişiminde geçmiş güncellenir. Geri dönmeniz gerekirse ilk yedeği kullanın.

Tüm yöntemler npm’de `relavium` adıyla yayımlanan [CLI’ı](../../../../apps/cli/README.md) kurar. Kurulumdan sonra `relavium --version` komutunun `0.2.0` gösterdiğini doğrulayın. Hâlâ eski sürüm görünüyorsa terminali yeniden açın ve PATH üzerinde hangi kurulumun önce geldiğini kontrol edin.

Node.js 22.0 ile 22.11 arasındaki sürümlerde aşağıdaki site kurucusunu kullanın. Kurucu, uyumlu MCP bağımlılığını seçer. Bu sürümlerde katı sürüm denetimi genel kurulumu engelleyebilir. Genel npm kurulumu için güncel bir Node.js LTS sürümü kullanın.

## macOS ve Linux

macOS veya Linux’ta x64 ya da arm64 Node.js, Bash veya Zsh ve curl gerekir. Önce [betiği inceleyin](../../../../site/install.sh). Komut betiği indirir ve hesabınızın izinleriyle çalıştırır. `sudo` kullanmayın.

```bash
curl -fsS https://relavium.ai/install.sh | bash
```

Otomasyonda Bash ya da Zsh ile `(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)` kullanın. Kısa komut, curl hata verip Bash’e veri ulaşmadığında başarılı bir çıkış kodu döndürebilir. Her zaman `relavium --version` ile kontrol edin.

Betik paketleri npm’in herkese açık deposundan alır. Kurulum sırasında bağımlılık betiklerini kapatır ve ardından yalnızca SQLite sürücüsünü hazırlar. Bu adım hazır bir ikili dosya indirebilir veya yerel derleme araçları gerektirebilir. Betik `~/.local/bin/relavium` bağlantısını değiştirmeden önce SQLite’ı ve CLI sürümünü kontrol eder. Kabuk profilinizi ve genel npm paketlerini değiştirmez. npm politikanız betikleri engelliyorsa kurumunuzun onayladığı kurulum yolunu kullanın.

PATH uyarısı alırsanız Bash veya Zsh’te `export PATH="$HOME/.local/bin:$PATH"` çalıştırın. Bu ayar açık terminal için geçerlidir. Kalıcı olması için satırı kabuğunuzun başlangıç dosyasına ekleyin. fish kullanıyorsanız `fish_add_path --move "$HOME/.local/bin"` çalıştırın. `command -v relavium` ile sonucu kontrol edin. Doğrudan `"$HOME/.local/bin/relavium"` da yazabilirsiniz. Belirli bir sürüm için incelediğiniz dosyayı indirin ve `bash install.sh --version X.Y.Z` komutunda yayımlanmış sürüm numarasını kullanın.

Başka bir kurulumdan geçiyorsanız terminali yeniden açın veya Bash ya da Zsh’te `hash -r` çalıştırın. Bir kabuk işlevi veya takma ad hâlâ öncelikliyse komutun tam yolunu kullanın.

## Windows

npm ile birlikte gelen x64 veya arm64 Node.js sürümünü kullanın. [PowerShell betiğini](../../../../site/install.ps1) inceleyin. Aşağıdaki komut betiği indirir ve hemen çalıştırır. PowerShell’i kendi kullanıcı hesabınızla açın.

```powershell
irm https://relavium.ai/install.ps1 | iex
```

Komut İstemi’nde aşağıdaki komut aynı PowerShell betiğini indirip doğrudan çalıştırır. Dilerseniz [install.cmd](../../../../site/install.cmd) dosyasını indirip inceledikten sonra açabilirsiniz. Bu dosya, indirdiği PowerShell betiğinin SHA-256 değerini beklenen değerle karşılaştırır. Dosyalar eşleşmiyorsa ikisini de güncel siteden yeniden indirin.

```text
powershell.exe -NoProfile -Command "irm https://relavium.ai/install.ps1 | iex"
```

Windows’ta iki yöntem de Bash ile aynı npm ve SQLite kontrollerini yapar. Seçtiğiniz Node.js ile çalışan `%APPDATA%\npm\relavium.cmd` dosyasını oluşturur. Node.js’in yerini değiştirirseniz kurulumu tekrarlayın. Genel npm kurulumu zaten varsa güncellemeyi npm ile yapın. Kurumunuz betikleri engelliyorsa onaylı kurulum yolunu kullanın.

`relavium` bulunamazsa kullanıcı PATH ayarınıza `%APPDATA%\npm` ekleyip terminali yeniden açın. PowerShell’de `Get-Command relavium`, Komut İstemi’nde `where relavium` ile yolu kontrol edin. Home’u doğrudan PowerShell’den açmak için `& "$env:APPDATA\npm\relavium.cmd"` çalıştırın.

## npm ile kurun

Genel npm paketlerini kendiniz yönetiyorsanız bu yolu seçin. PowerShell npm.ps1 dosyasını engellerse `npm.cmd` kullanın. npm 12, SQLite sürücüsünü hazırlamak için izin ister. Eski npm sürümleri bu seçenekle bile başka bağımlılıkların betiklerini çalıştırabilir.

```bash
node --version
npm --version
npm install -g relavium --allow-scripts=better-sqlite3
relavium --version
```

npm 12, diğer bağımlılıklar için `npm warn install-scripts` uyarısı gösterebilir. Yukarıdaki komut yalnızca SQLite sürücüsünün kurulum betiklerine izin verir. Kurulum başarılıysa betik izinlerini değiştirmeden önce sürümü kontrol edin ve [örneği çalıştırın](first-run.md).

Terminal komutu bulamazsa npm’in genel çalıştırılabilir dosya dizininin PATH içinde olduğunu doğrulayın. PowerShell’de `Get-Command relavium`, Bash’te `command -v relavium` kullanın.

## Deneme klasörü açın

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Mevcut projelerin dışında yeni bir klasör kullanın. 0.2.0 sürümü etkileşimli terminalde [Home](home.md) ekranını açar. Kabuk komutu yazmadan önce `/exit` ile çıkın. [Örnek](first-run.md) motoru sınar. Geçmişi de sınamak için kaydettiğiniz bir iş akışını çalıştırın.

## Güncelleyin veya kaldırın

En güncel sürüm için aynı yöntemle tekrar kurun. Bash kullanıyorsanız `--version` eklemeyin. Belirli bir sürüme geçmek için sürüm numarasını açıkça değiştirin. `relavium --version` ile sürümü kontrol edin. Geçmiş erişimini sınamak için [kaydedilmiş bir örneği çalıştırın](first-run.md).

- Genel npm kurulumunu `npm uninstall -g relavium` ile kaldırın.
- Bash ile kurduysanız önce açık oturumları kapatın. `readlink "$HOME/.local/bin/relavium"` ile etkin kurulumun yolunu kontrol edin. Betik, açık oturumlar için eski kurulumları saklar. `~/.local/share/relavium-cli` altında etkin olmayan ve `.relavium-install` işareti taşıyan `install-*` klasörlerini silebilirsiniz. Tamamen kaldırmak için betiğin oluşturduğu bağlantıyı ve kalan işaretli kurulumları silin.
- Windows betiğiyle kurduysanız oturumları kapatın. `%APPDATA%\npm\relavium.cmd` dosyasının `%APPDATA%\npm\relavium-cli` altındaki bir kurulumu başlattığını doğrulayın. Kaldırmak için yalnızca bu başlatıcıyı ve bu dizindeki `.relavium-install` işaretli `install-*` klasörlerini silin.

[Anahtarlarınızı, proje dosyalarınızı ve geçmişinizi](../reference/privacy.md) ayrı yönetin.
