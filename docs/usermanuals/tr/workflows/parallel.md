# Paralel adımlar ve dallanma

Aynı girdiler üzerinde birbirinden bağımsız işler için paralel yollar kullanın. Birleştirmeyi model olmadan görmek için normal ve indirimli fiyatı hesaplayın. Dosyayı `compare.relavium.yaml` olarak kaydedin.

## Ayırın ve birleştirin

```yaml
schema_version: '1.0'
workflow:
  id: compare
  name: Compare prices
  inputs:
    - { name: price, type: number }
  nodes:
    - { id: start, type: input }
    - { id: split, type: parallel, parallel_of: [regular, sale] }
    - { id: regular, type: transform, transform: '({ regular: inputs.price })' }
    - { id: sale, type: transform, transform: '({ sale: inputs.price * 0.8 })' }
    - { id: both, type: merge, merge_strategy: object_merge }
    - { id: result, type: output }
  edges:
    - { from: start, to: split }
    - { from: regular, to: both }
    - { from: sale, to: both }
    - { from: both, to: result }
```

Ayırma adımı dalları `parallel_of` ile tanımlar. Dönüşümler farklı alan adları döndürür. `both` düğümüne gelen iki bağlantı sonuçları birleştirir. Dönüşüm alanına doğrudan `inputs.price` ifadesini yazın. Çift süslü parantezler şablon alanlarında kullanılır.

## Sonucu sınayın

Home’da `/import` ile `./compare.relavium.yaml` dosyasını içe aktarın. `/run` içinde **Compare prices** seçip `price` için `50` girin. Ctrl+Y ile başlatın. Sonraki denemelerde proje kataloğundaki kopyayı düzenleyin.

Sonuçta `regular` değerinin 50, `sale` değerinin 40 olduğunu doğrulayın. Çarpanı `0.9` yapın. Aynı girdiyle indirimli fiyat 45 olmalıdır. `first` ile birleştirme, tamamlanma sırasından bağımsız olarak tanımda ilk sıradaki dalı seçer.

## Yalnızca bir yol çalışacaksa

Yalnızca 50 ve üzeri fiyatlara indirim uygulamak için `condition` kullanın. Aşağıdaki tanımı `pricing.relavium.yaml` adıyla kaydedin. Koşulun sonucu mantıksal bir değerdir. Bu nedenle `when` alanına tırnaksız `true` yazılır. Eşleşme yoksa `default` ile belirtilen dal çalışır.

```yaml
schema_version: '1.0'
workflow:
  id: pricing
  name: Apply discount
  inputs:
    - { name: price, type: number }
  nodes:
    - { id: start, type: input }
    - id: check
      type: condition
      expression: 'inputs.price >= 50'
      branches:
        - { when: true, target_node: discount }
      default: regular
    - { id: discount, type: transform, transform: '({ due: inputs.price * 0.8 })' }
    - { id: regular, type: transform, transform: '({ due: inputs.price })' }
    - { id: result, type: output }
  edges:
    - { from: start, to: check }
    - { from: discount, to: result }
    - { from: regular, to: result }
```

Home’da `/import` ile `./pricing.relavium.yaml` dosyasını ekleyin. `/run` içinde **Apply discount** seçin. `price` için önce `49`, sonra ayrı bir çalıştırmada `50` girin. `/workflows` içinden `h` ile geçmişi açın. İki çalıştırmanın `result` düğümlerindeki `due` değerlerini karşılaştırın. İlkinde indirim adımı atlanır ve tutar `49` kalır. İkincisinde normal fiyat adımı atlanır ve tutar `40` olur.

Dönüşümler yerine ajanlar kullanırsanız eş zamanlı sağlayıcı çağrılarını, maliyet sınırlarını ve yeniden denemeleri hesaba katın. [Düğüm türlerine](../../../reference/shared-core/node-types.md) ve [iş akışı sözdizimine](../../../reference/contracts/workflow-yaml-spec.md) bakın.

## Kabuk komutlarıyla

```bash
relavium run ./compare.relavium.yaml --input price=50 --json
relavium run ./pricing.relavium.yaml --input price=49 --json
relavium run ./pricing.relavium.yaml --input price=50 --json
```
