# İnsan onayı için duraklatma

İnsan onayı, iş akışında bir karar noktasıdır. Bu alıştırma bir metin hakkındaki kararı kaydeder. Model çağırmaz ve hiçbir şey yayımlamaz.

## Onay adımını kaydedin

Deneme klasöründe `review.relavium.yaml` dosyasını oluşturun.

```yaml
schema_version: '1.0'
workflow:
  id: review-note
  name: Review a release note
  inputs:
    - { name: note, type: string }
  nodes:
    - { id: start, type: input }
    - id: review
      type: human_gate
      gate_type: approval
      message_template: 'Approve this note? {{inputs.note}}'
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
```

## Home’da kararı yanıtlayın

1. `/import` içinde `./review.relavium.yaml` yolunu girin ve kopyayı onaylayın. `/run` ile **Review a release note** seçin. `note` alanına `CSV export` yazıp çalıştırmayı onaylayın.
2. Durakladığında çalıştırma görünümünde Enter'a basın. Home'a döndüyseniz aşağı okla **Attention required** bölümüne geçip kaydı Enter ile açın.
3. Bekleyen kararı yukarı veya aşağı okla seçin. Onay veya inceleme mesajı ekrana sığmıyorsa aynı yerel geçmişi kullanan başka bir terminalde `relavium gate list RUN_ID` çalıştırın. `RUN_ID` yerine karttaki çalıştırma kimliğini yazın. Adım kimliğini ve birden fazla karar bekliyorsa karar kimliğini de karşılaştırın. Karar vermeden önce mesajın tamamını okuyun.
4. Aynı sorunun hâlâ seçili olduğunu kontrol edin. `(wait)` kaybolunca Ctrl+Y ile onaylayabilir veya Ctrl+N ile reddedebilirsiniz. Reddederseniz çalıştırma devam edebilir. Kararı beklemede bırakmak için Esc ile geri dönün veya Ctrl+C ile Home’a geçin.
5. Onayladıysanız sonuçta `approved` değerini kontrol edin.

Uzun mesajı yalnızca girdi bekleyen adımlarda PgUp ve PgDn ile sayfa sayfa okuyabilirsiniz. Enter ile tek satırlık metni düzenleyin. En fazla 4.096 UTF-16 birimi kullanın ve gizli bilgi girmeyin. Bekleyip Enter ile gönderin. Yapıştırmak tek başına göndermez. Home `0042` değerini metin olarak kaydeder. Kabukta `--input` JSON değerlerini ayrıştırır. Adım değişirse veya süresi dolarsa taslak silinebilir. Yanıtlamadan önce adımı tekrar kontrol edin.

## Kabuk komutlarıyla

Bekleyen kararı bulmak için şu adımları izleyin.

Komutları kabukta ayrı ayrı çalıştırın. İlk komut beklenen şekilde `3` koduyla çıkar. Hata halinde otomatik duran betiklerde bu kodu ele alın.

```bash
relavium run ./review.relavium.yaml --input 'note=CSV export' --json
relavium gate list --json
```

`human_gate:paused` satırında metni kontrol edip `runId` ve `gateId` değerlerini kopyalayın. Daha sonra gelen `run:paused` olayı duraklamayı kaydeder. `--json` kullanmadığınız etkileşimli çalıştırmada doğrudan yanıt verebilirsiniz. Home da bu dizinde bekleyen kararları gösterir.

**Tek bir kararı yanıtlayın**

Aynı yerel geçmişi kullanın. İki kimliği de değiştirin. Gösterilen isteği kontrol ettikten sonra uygun bulursanız onaylayın.

```bash
relavium gate RUN_ID --gate GATE_ID --approve --json
```

`run:completed` sonucunda `decision` değeri `approved` olmalıdır. Reddetmeyi denemek için yeni çalıştırma başlatıp yeni kimliklerle `--approve` yerine `--reject --comment "Needs evidence"` kullanın. Birden fazla karar bekliyorsa hangisini yanıtladığınızı belirtin. Daha sonraki bir soruyu yanlışlıkla yanıtlamamak için tekrar denemelerde de aynı onay kimliğini kullanın.

Girdi isteyen bir adımda `--input` ile gizli olmayan veri girin. Ek harcama izni için [bütçe adımlarını](../providers/costs.md) izleyin. [Onay komutlarına](../../../reference/cli/commands.md) bakın.
