# İlk iş akışınız

Model, API anahtarı veya MCP sunucusu olmadan bu cihazda bir hesaplama deneyin. Girdileri değiştirebilir, ardından geçmişi sınamak için başka bir iş akışı kaydedebilirsiniz.

## Home’da YAML yazmadan başlayın

1. [Deneme klasöründe](installation.md) `relavium` yazın. Kurulum açılırsa **Try a sample workflow** ile devam edin. Doğrudan Home açılırsa `/workflows` yazın. Geçerli bir iş akışı yoksa `s` tuşuna basın. Varsa aşağıdaki dosya örneğini yeni bir terminalde çalıştırın. Etkin bağlantı yoksa örneğe `/providers` üzerinden de ulaşabilirsiniz.
2. `who` ve `times` alanlarını kontrol edin. Ada ve 3 için onay kilidi kalkınca Ctrl+Y tuşlarına basın. Sonuçta `Hello, Ada!` ve 6 değerini arayın. **Change inputs** ile sayıyı 5 yapın. Sonuç 10 olmalı.
3. Sonuç ekranında **Back to Home** seçin veya Esc ile geri dönün. Örneği çalıştırmadan önce onay ekranında Esc ya da Ctrl+N ile vazgeçebilirsiniz. Örnek ağ kullanmaz, proje dosyası, sohbet ya da çalıştırma kaydı oluşturmaz. Kurulum tercihleri değişmez.

## Geçmişi sınamak için iş akışı kaydedin

1. Home’da `/create` yazın. Yön tuşları ve Enter ile **First workflow** seçin.
2. **Inspect YAML** ile tanımı açın. **Next page** ile ilerleyin. Üç adım `text` girdisini bir `message` alanına aktarır. **Back to review** ile geri dönün.
3. **Save to project** seçin. `.relavium/workflows/first-workflow.relavium.yaml` yolunu kontrol edin. Onay satırında bekleme uyarısı kalkınca Ctrl+Y ile kaydedin. Eksik proje dizinleri oluşturulur.
4. Kayıt ekranında **Run workflow** seçin. Pencereyi kapattıysanız Home’da `/run` ile **First workflow** seçin. `text` alanına `Merhaba` yazıp Enter’a basın. Özeti okuyup Ctrl+Y ile başlatın.
5. Home’da boş giriş alanında aşağı oka basın. **Runs** altında `first-workflow` satırını seçip Enter’a basın. **History** ekranında **Nodes** altında `output` satırına inip Enter’a basın. **Output** bölümünde `message` alanının değeri `Merhaba` olmalı. Tekrar çalıştırmak için Esc ile geri dönüp Home’da `/run` kullanın.

## İkinci örneği kaydedin

[Deneme klasörünüze](installation.md) [hello.relavium.yaml](../../../../site/hello.relavium.yaml) dosyasını kaydedin veya aşağıdaki metni aynı adlı bir dosyaya kopyalayın. Girintileri ve `.yaml` uzantısını koruyun.

```yaml
schema_version: '1.0'
workflow:
  id: hello-pipeline
  name: Hello pipeline
  inputs:
    - { name: who, type: string, required: true }
    - { name: times, type: number, required: true, validation: { min: -999999, max: 999999 } }
  nodes:
    - { id: start, type: input }
    - {
        id: greet,
        type: transform,
        transform: "({ greeting: 'Hello, ' + (inputs.who.trim() || 'world') + '!', count: inputs.times * 2 })",
      }
    - { id: out, type: output }
  edges:
    - { from: start, to: greet }
    - { from: greet, to: out }
```

## Home ile çalıştırın

1. Home’a dönün. Yeni bir projedeyseniz `/init` ile yeni proje dizinlerini inceleyip Ctrl+Y ile oluşturun.
2. `/import` yazıp yol sorulduğunda `./hello.relavium.yaml` girin. Kimliğin `hello-pipeline` olduğunu doğrulayıp Ctrl+Y ile kopyayı kaydedin. Daha önce eklediyseniz bu adımı atlayın.
3. `/run` yazın. **Hello pipeline** seçin. `who` alanına `Ada`, `times` alanına `3` girin. Özeti kontrol edip Ctrl+Y ile başlatın.

## Sonucu kontrol edin

Geçmişte `hello-pipeline` çalıştırmasını ve ardından `out` düğümünü açın. Çıktıda `Hello, Ada!` ve `6` arayın. Dönüşüm adımı adı metin olarak kullanır ve sayıyı ikiyle çarpar. `/workflows` içinde akışı seçip `r` ile tekrar deneyin. `times` değerini `5` yaparsanız sonuç `10` olur. `three` yazarsanız sayısal alan bu girdiyi kabul etmez.

`/workflows` içinde `h` ile geçmişi açın. Çalıştırmayı seçip `start`, `greet` ve `out` adımlarına bakın. Sonra [insan onayı](../workflows/approvals.md) eklemeyi deneyin.

## Kabuk komutlarıyla

Dosyayı içe aktarmadan da çalıştırabilirsiniz. `run:completed` satırında `outputs.out` değerine bakın. `RUN_ID` yerine aynı satırdaki tam `runId` değerini yazın.

Her iki girdiyi de belirtin. `times` için -999999 ile 999999 arasında bir sayı girin. Komut satırında boş bir ad (`who=`) için `Hello, world!` yazılır. `times=0` geçerlidir ve sonuç `0` olur.

```bash
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json
relavium logs RUN_ID
relavium list --runs
```
