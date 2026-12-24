# CLI kurulumu

npm ile birlikte [Node.js](https://nodejs.org/) 22 veya daha yeni bir sürüm kullanın. Terminali kendi kullanıcı hesabınızla açın. Aksi belirtilmedikçe kabuk örnekleri Bash veya Zsh içindir.

**0.1.x sürümünden mi geçiyorsunuz?** Önce bu hesaptaki tüm çalıştırmaları bitirin veya iptal edin ve eski CLI’ı kapatın. Ardından `~/.relavium` dizinini yalnızca sizin erişebildiğiniz bir yere yedekleyin. 0.2.0 sürümünde Home’u açmak, eski sürümde hâlâ çalışan bir iş akışını çökmüş olarak işaretleyebilir. İlk veritabanı erişiminde geçmiş güncellenir. Geri dönmeniz gerekirse ilk yedeği kullanın.

Her iki yöntem de npm’de `relavium` adıyla yayımlanan [CLI’ı](../../../../apps/cli/README.md) kurar. Kurulumdan sonra `relavium --version` komutunun `0.2.0` gösterdiğini doğrulayın. Hâlâ eski sürüm görünüyorsa terminali yeniden açın ve PATH üzerinde hangi kurulumun önce geldiğini kontrol edin.

## npm ile kurun

Windows PowerShell kullanıyorsanız veya genel npm paketlerini kendiniz yönetiyorsanız bu yolu seçin. npm 12, SQLite sürücüsünü hazırlamak için izin ister. Eski npm sürümleri bu seçenekle bile başka bağımlılıkların betiklerini çalıştırabilir. macOS ve Linux’ta yalnızca kendi hesabınıza kurmak için aşağıdaki Bash seçeneğini kullanabilirsiniz.

```bash
node --version
npm --version
npm install -g relavium --allow-scripts=better-sqlite3
relavium --version
```

npm 12, diğer bağımlılıklar için `npm warn install-scripts` uyarısı gösterebilir. Yukarıdaki komut yalnızca SQLite sürücüsünün kurulum betiklerine izin verir. Kurulum başarılıysa betik izinlerini değiştirmeden önce sürümü kontrol edin ve [örneği çalıştırın](first-run.md).

Terminal komutu bulamazsa npm’in genel çalıştırılabilir dosya dizininin PATH içinde olduğunu doğrulayın. PowerShell’de `Get-Command relavium`, Bash’te `command -v relavium` kullanın.

## Bash ile kurun

macOS veya Linux’ta x64 ya da arm64 Node.js, Bash veya Zsh ve curl gerekir. Önce [betiği inceleyin](../../../../site/install.sh). Komut betiği indirir ve hesabınızın izinleriyle çalıştırır. `sudo` kullanmayın.

```bash
(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)
```

Betik paketleri npm’in herkese açık deposundan alır. Kurulum sırasında bağımlılık betiklerini kapatır ve ardından yalnızca SQLite sürücüsünü hazırlar. Bu adım hazır bir ikili dosya indirebilir veya yerel derleme araçları gerektirebilir. Betik `~/.local/bin/relavium` bağlantısını değiştirmeden önce SQLite’ı ve CLI sürümünü kontrol eder. Kabuk profilinizi ve genel npm paketlerini değiştirmez. npm politikanız betikleri engelliyorsa kurumunuzun onayladığı kurulum yolunu kullanın.

PATH uyarısı alırsanız Bash veya Zsh’te `export PATH="$HOME/.local/bin:$PATH"` çalıştırın. Bu ayar açık terminal için geçerlidir. Kalıcı olması için satırı kabuğunuzun başlangıç dosyasına ekleyin. fish kullanıyorsanız `fish_add_path --move "$HOME/.local/bin"` çalıştırın. `command -v relavium` ile sonucu kontrol edin. Doğrudan `"$HOME/.local/bin/relavium"` da yazabilirsiniz. Belirli bir sürüm için incelediğiniz dosyayı indirin ve `bash install.sh --version X.Y.Z` komutunda yayımlanmış sürüm numarasını kullanın.

Başka bir kurulumdan geçiyorsanız terminali yeniden açın veya Bash ya da Zsh’te `hash -r` çalıştırın. Bir kabuk işlevi veya takma ad hâlâ öncelikliyse komutun tam yolunu kullanın.

## Deneme klasörü açın

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Mevcut projelerin dışında yeni bir klasör kullanın. 0.2.0 sürümü etkileşimli terminalde [Home](home.md) ekranını açar. Kabuk komutu yazmadan önce `/exit` ile çıkın. [Örnek](first-run.md) motoru sınar. Geçmişi de sınamak için kaydettiğiniz bir iş akışını çalıştırın.

## Güncelleyin veya kaldırın

En güncel sürüm için npm komutunu tekrarlayın veya Bash betiğini `--version` olmadan çalıştırın. Belirli bir sürüme geçmek için sürüm numarasını açıkça değiştirin. `relavium --version` ile sürümü kontrol edin. Geçmiş erişimini sınamak için [kaydedilmiş bir örneği çalıştırın](first-run.md).

- Genel npm kurulumunu `npm uninstall -g relavium` ile kaldırın.
- Bash ile kurduysanız önce açık oturumları kapatın. `readlink "$HOME/.local/bin/relavium"` ile etkin kurulumun yolunu kontrol edin. Betik, açık oturumlar için eski kurulumları saklar. `~/.local/share/relavium-cli` altında etkin olmayan ve `.relavium-install` işareti taşıyan `install-*` klasörlerini silebilirsiniz. Tamamen kaldırmak için betiğin oluşturduğu bağlantıyı ve kalan işaretli kurulumları silin.

[Anahtarlarınızı, proje dosyalarınızı ve geçmişinizi](../reference/privacy.md) ayrı yönetin.
