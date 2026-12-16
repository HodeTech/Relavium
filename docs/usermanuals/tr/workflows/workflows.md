# Birden fazla ajanla iş akışı yazma

İş akışı, düğümleri yönlü bağlantılarla birbirine bağlar. Sürüm notlarında yazara gerçekleri, inceleyene hem gerçekleri hem taslağı verin. Böylece ikinci ajan metni bağımsız olarak kontrol edebilir.

## Tanımı kaydedin

Dosyayı `release-note.relavium.yaml` adıyla kaydedin. İki ajan bu dosyanın içinde tanımlanmıştır. Model kimlikleri örnektir. Çalıştırmadan önce iki rol için de [erişebildiğiniz model ve sağlayıcıları](../providers/models.md) seçin. Ajanlar farklı modeller kullanabilir.

```yaml
schema_version: '1.0'
workflow:
  id: release-note
  name: Release note
  inputs:
    - { name: changes, type: string }
  agents:
    - id: writer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Write one sentence using only supplied facts.
      tools: []
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Remove unsupported claims. Return the corrected note.
      tools: []
  nodes:
    - { id: start, type: input }
    - id: draft
      type: agent
      agent_ref: writer
      prompt_template: 'Changes: {{inputs.changes}}'
    - id: check
      type: agent
      agent_ref: reviewer
      prompt_template: |
        Facts: {{inputs.changes}}
        Draft: {{run.outputs["draft"] | json}}
    - { id: out, type: output }
  edges:
    - { from: start, to: draft }
    - { from: draft, to: check }
    - { from: check, to: out }
```

## Verinin izlediği yolu inceleyin

Akış giriş düğümüyle başlar. `agent_ref` ilgili ajanın kimliğini gösterir. İnceleme düğümü bağlantılar sayesinde `draft` adımından sonra çalıştığı için taslağa erişebilir. Şablon ilk girdiyi ve önceki sonucun JSON gösterimini ekler. Çıkış düğümü inceleyenin sonucunu alır.

İlk değişiklik olarak yazardan istenen metin uzunluğunu değiştirin. Kimlikleri ve bağımlılıkları koruyun. Hatalı alan adı, eksik başvuru veya döngü doğrulamayı durdurabilir. [İş akışı YAML başvurusuyla](../../../reference/contracts/workflow-yaml-spec.md) karşılaştırın.

## Home’dan çalıştırın

Home’da `/import` ile `./release-note.relavium.yaml` dosyasını seçip hedefi onaylayın. `/run` ile **Release note** seçin. `changes` alanına `CSV export and persistent filters` yazın. Ctrl+Y ile başlatmadan önce seçimi kontrol edin. İş akışı yapılandırılan sağlayıcılara bağlanır ve ücret doğurabilir. Modelsiz alıştırma için [paralel dönüşümleri](parallel.md) kullanın.

Son çıktıyı okuyun. İki değişiklik de var mı? Dayanaksız bir hız artışı iddiası eklenmiş mi? `/workflows` içinde `h` ile geçmişi açıp hatanın ilk oluştuğu adımı bulun. Başarılı çalıştırma adımların tamamlandığını gösterir. Bilgilerin doğruluğunu ayrıca denetleyin. Taslağa güvenmeden önce [onay adımı](approvals.md) ekleyin.

## Kabuk komutlarıyla

```bash
relavium run ./release-note.relavium.yaml --input 'changes=CSV export and persistent filters' --json
```
