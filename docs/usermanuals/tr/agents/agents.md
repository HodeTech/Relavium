# Tekrar kullanılabilir ajan oluşturma

Bir ajan rolü, sağlayıcıyı, modeli ve isteğe bağlı araçları bir araya getirir. Yalnızca metinle çalışan bir editörle başlayın. Gerçek çağrılara geçmeden önce örneğin tamamını kayıtlı yanıtla yerelde deneyebilirsiniz.

## Home’dan ajan oluşturun

1. Bir [sağlayıcı bağlayın](../providers/providers.md). Home’da `/models` ile erişebildiğiniz bir modelin tam kimliğini kontrol edin. Elinizde bir hesap yoksa aşağıdaki dosya ve kayıtlı yanıt örneğiyle başlayabilirsiniz.
2. Home’da `/create` yazın. **Guided agent or workflow** ve ardından **Agent (.agent.yaml)** seçin. **Name** alanına `Release editor` yazın. **Provider** listesinden bağlantınıza uygun sağlayıcıyı seçin ve **Model id** alanına tam kimliği girin.
3. **System prompt** alanına “Yalnızca verilen bilgileri kullanarak tek cümlelik bir sürüm notu yaz.” girin. Dosya erişimi gerekmiyor. **Tools** alanını boş bırakıp Enter’a basın.
4. **Inspect YAML** ile oluşturulan kimliği, sağlayıcıyı, modeli ve talimatı inceleyin. **Back to review** ile dönün. Hedefi kontrol edin. **Save to project** seçip yazılacak dosyayı onaylayın.
5. Home’da `/agents` açın. Kimliği seçip Enter ile ayrıntılara bakın. `c` ile sohbet başlatın. `/agent` ile geçerli ajanı kontrol edin. “CSV dışa aktarımı eklendi” mesajını gönderin. Yanıt yalnızca bu bilgiyi kullanmalı. Model çağrısı ücret doğurabilir.

Hazır bir editörden başlamak için `/create` menüsünde sunuluyorsa **Text reviewer agent** seçin. Aşağıda aynı işi bir dosyadan kurmayı öğreneceksiniz. Dosyayı içe aktarmadan önce aynı kimliğin kullanımda olmadığını doğrulayın.

## Dosyadan editör tanımlayın

Deneme klasörüne `editor.agent.yaml` dosyasını kaydedin. Kısa ve benzersiz bir kimlik kullanın. Buradaki model kimliği kayıtlı yanıt örneği içindir. Canlı erişimi [Modeller](../providers/models.md) bölümünden kontrol edin.

```yaml
id: editor
name: Release editor
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Write one release note using only the facts provided.
tools: []
```

Görev dosya veya komut gerektirmediğinden `tools` boştur. Sistem talimatı, editörün hangi bilgileri kullanabileceğini belirler.

## Home’a ekleyin

Yeni bir klasörde önce Home’da `/init` ile proje dizinlerini oluşturun. `/import` yazın. `./editor.agent.yaml` yolunu girip kimliği, modeli ve hedefi kontrol edin. Ctrl+Y ile kaydedin. `/agents` içinde `editor` seçip Enter ile ayrıntıları açın.

## Sohbeti deneyin

Erişiminiz olan modeli ve hesabı doğruladıktan sonra ajanın ayrıntılarında `c` tuşuna basın. `/agent` ile tanımı kontrol edin. “CSV dışa aktarımı eklendi” yazın. Yanıtın yalnızca bu bilgiyi kullandığını doğrulayın. Canlı çağrılar ücret doğurabilir. Araç eklemeden önce [izinleri](../chat/permissions.md) inceleyin. Alanlar için [ajan YAML başvurusuna](../../../reference/contracts/agent-yaml-spec.md) bakın.

## Kabuk komutlarıyla

Sihirbazı kabuktan açmak için `relavium create` kullanın. Yukarıdaki dosyayla anahtarsız test için aşağıdaki [örnek yanıt kaydını](../../../reference/cli/agent-run-fixture.md) `reply.json` olarak kaydedin. Bu dosya modelin CLI’ye döndüreceği yanıtı sağlar.

```json
{
  "schema_version": "2.0",
  "provider": "anthropic",
  "calls": [[
    {"type":"text_delta","text":"You can now export CSV files."},
    {"type":"stop","stopReason":"stop","usage":{"kind":"complete","usage":{"inputTokens":8,"outputTokens":7}}}
  ]]
}
```

Home’dan içe aktardıysanız ilk komutu atlayın.

```bash
relavium import ./editor.agent.yaml
relavium list --agents
printf '%s\n' 'We added CSV export.' | relavium agent run editor --fixture ./reply.json
```

`You can now export CSV files.` çıktısını bekleyin. Bu deneme yüklemeyi, kimliği ve yanıtın işlenmesini doğrular. İstemi değiştirseniz de kayıtlı yanıt aynı kalır. Kaydın çalışması gerçek modelin talimatlara ne kadar uyacağını göstermez.

Canlı sohbet için `relavium chat --agent editor` kullanın.
