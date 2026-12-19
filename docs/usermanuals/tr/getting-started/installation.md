# CLI kurulumu

npm ile birlikte [Node.js](https://nodejs.org/) 22 veya daha yeni bir sürüm kullanın. Terminali kendi kullanıcı hesabınızla açın. Aksi belirtilmedikçe kabuk örnekleri Bash veya Zsh içindir.

## npm ile kurun

```bash
node --version
npm --version
npm install -g relavium
relavium --version
relavium --help
```

İki kurulum yöntemi de [npm'de yayımlanan paketi](https://www.npmjs.com/package/relavium) kullanır. Bu kılavuz güncel geliştirme sürümünü anlatır. Bir sonraki yayına kadar bazı komutlar yalnızca [kaynaktan derlediğiniz sürümde](source.md) bulunur. Hangi arayüzü kullandığınızı anlamak için yardımda `models` ve `mcp` komutlarını arayın.

## Bash ile kurun

Bash ve curl varsa sitenin kurulum betiğini de kullanabilirsiniz. Aşağıdaki komut indirdiği kodu çalıştırır. Kullanmadan önce [betiği inceleyin](../../../../site/install.sh). Betik Node.js ve npm'i kontrol eder ve aynı genel kurulumu yapar. Node.js kurmaz ve yönetici yetkisi istemez.

```bash
curl -fsSL https://relavium.ai/install.sh | bash
```

Windows'ta PowerShell kullanıyorsanız yukarıdaki npm komutunu seçin. Kabuk `relavium` komutunu bulamıyorsa terminali yeniden açın ve npm'in genel komut dizininin PATH içinde olduğunu doğrulayın. Bash'te `command -v relavium`, PowerShell'de `Get-Command relavium` kullanın.

## Deneme klasörü açın

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Mevcut projelerin dışında yeni bir klasör kullanın. Geliştirme sürümü etkileşimli terminalde [Home](home.md) ekranını açar. Kabuk komutu yazmadan önce `/exit` ile çıkın. [Örnek](first-run.md) motoru sınar. Geçmişi de sınamak için kaydettiğiniz bir iş akışını çalıştırın.

## Güncelleyin veya kaldırın

Güncel paketi kurmak için `npm install -g relavium` komutunu tekrarlayın. `relavium --version` ve `relavium --help` çıktılarını inceleyin. Genel paketi kaldırmak için `npm uninstall -g relavium` çalıştırın. [Anahtarları, proje dosyalarını ve geçmişi](../reference/privacy.md) ayrıca yönetin.
