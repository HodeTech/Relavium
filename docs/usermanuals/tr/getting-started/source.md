# Kaynaktan derleme

Bir sonraki npm yayınından önce güncel CLI’yi denemek için bu yolu kullanın. Git, Node.js (depo Node 24'ü sabitler, alt sınır 22.13.0), pnpm 9.12.3, [depoda belirtilen Rust araç zinciri](../../../../apps/cli/native/fs-metadata/rust-toolchain.toml) ve platformunuzun derleme araçlarını kurun. Ayrıntılar [yerel kurulum rehberindedir](../../../runbooks/local-dev-setup.md).

## Güncel kodu derleyin

[Deneme klasörünün](installation.md) bir üst dizininde başlayın. Kaynak zaten elinizdeyse depo kökünde bağımlılık kurulumundan devam edin. Derleme betiklerini çalıştırmadan önce kodu inceleyin.

```bash
git clone --branch development https://github.com/HodeTech/Relavium.git
cd Relavium
pnpm install --frozen-lockfile
pnpm turbo run build --filter=relavium
node apps/cli/dist/index.js --help
```

Yardımda `models` ve `mcp` komutlarını görmelisiniz. Kaynak kodu güncellediğinizde bağımlılık kurulumunu ve derlemeyi tekrarlayın.

## Kılavuzdaki komutları kullanın

**0.1.x sürümünden mi geçiyorsunuz?** Yeni derlemeyi başlatmadan önce çalışan iş akışlarını bitirin, tüm CLI pencerelerini kapatın ve [verilerinizi yedekleyin](installation.md).

Gerekirse deponun yanında `relavium-lab` klasörünü oluşturun. Depo kökünden, açık olan kabuk için geçici bir kısayol tanımlayın. Bash veya Zsh kullanıyorsanız şu komutları çalıştırın.

```bash
export RELAVIUM_CLI="$PWD/apps/cli/dist/index.js"
relavium() { node "$RELAVIUM_CLI" "$@"; }
cd ../relavium-lab
relavium
```

PowerShell kullanıyorsanız aşağıdaki karşılığını çalıştırın.

```powershell
$env:RELAVIUM_CLI = (Resolve-Path .\apps\cli\dist\index.js).Path
function relavium { node $env:RELAVIUM_CLI @args }
Set-Location ..\relavium-lab
relavium
```

Dizin değiştirseniz bile kısayol derlediğiniz dosyayı çalıştırır. Yeni bir terminalde kısayolu tekrar tanımlayın veya `node` komutunun ardından `apps/cli/dist/index.js` dosyasının tam yolunu ve komut argümanlarını yazın. Home açıkken [ilk iş akışını](first-run.md) deneyin. Bitirdiğinizde `/exit` ile çıkın.
