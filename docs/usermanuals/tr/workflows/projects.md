# Projeler ve dosyalar

Proje kataloğu dosya yolu yerine kimlik kullanmanızı sağlar. [hello.relavium.yaml](../getting-started/first-run.md) dosyasını kaydettiğiniz klasörde başlayın. Projenizi kullanıcınızın ana dizininden ayrı tutun.

## Proje oluşturun ve dosya ekleyin

Home’da `/init` ile dizinleri kontrol edip Ctrl+Y ile oluşturun. `/import` komutunda `./hello.relavium.yaml` yolunu girin. Hedefi doğrulayıp onaylayın. Kayıt varsa bu adımı atlayın. `/workflows` içinde Enter ile inceleyin, `r` ile başlatın veya `x` ile dışa aktarın. Ajanlar için `/agents` kullanın.

`init` komutu `.relavium/`, `.relavium/workflows/` ve `.relavium/agents/` dizinlerini oluşturur. Var olan bir projede kök dizini bildirir. Eksik alt dizinleri onarmaz. `import` dosyayı doğrular ve içindeki kimlikle bir kopyasını kaydeder. Listede `hello-pipeline` görünmelidir.

Kimlikle çalıştırılan kopyayı değiştirmek için `.relavium/workflows/hello-pipeline.relavium.yaml` dosyasını düzenleyin. İlk dosyada yaptığınız değişiklikler yalnızca o yoldan çalıştırıldığında kullanılır. Geçersiz kayıtların nedeni gösterilir ve bu kayıtlar çalıştırma listesine alınmaz.

## Tanımı paylaşın

İki katalogda da kimlikler benzersiz olmalıdır. Aynı türden bir kaydı `--force` ile değiştirmek önceki çalışmanızın üzerine yazabilir. Yeni kimlik seçin veya önce yedek alın. Farklı türlerde kimlik çakışırsa kimliği değiştirin.

Dışa aktarım tanımı yeniden yazar. Yorumlar kaybolabilir, dosyaya yazılmış kimlik bilgileri veya özel metinler kalabilir. Paylaşmadan önce kopyayı, araç izinlerini, model hedeflerini ve dış başvuruları inceleyin. Dosyayı içe aktarmak ve çalıştırmaya izin vermek ayrı işlemlerdir.

## Ayarları ayrı tutun

Kullanıcı tercihleri `~/.relavium/config.toml` içindedir. Projede `.relavium/workspace.toml` ve `.relavium/project.toml` bulunabilir. Bazı ayarları yalnızca kullanıcı belirleyebilir. Düzenlemeden önce `/settings install` ekranını ve [yapılandırma başvurusunu](../../../reference/contracts/config-spec.md) inceleyin. Bu dosyalara kimlik bilgisi yazmayın.

## Kabuk komutlarıyla

Yeni bir proje için eşdeğer komutlar aşağıdadır.

```bash
relavium init
relavium import ./hello.relavium.yaml
relavium list
relavium run hello-pipeline --input who=Ada --input times=3 --json
relavium export hello-pipeline --out ./copy.relavium.yaml
```

`relavium list --agents` ajanları listeler.
