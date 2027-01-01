# Komut bulucu

Home'u açmak için `relavium` yazın. Kullanılabilir komutlara `/` ile göz atın veya `/help` ile listeyi okuyun. `/run` gibi komutları Relavium içinde yazın. `relavium` ile başlayan satırları kabukta çalıştırın.

## Home'da

- **Kurulum** — `/providers` hesap bağlar. `/models` model seçer. `/pricing` yerleşik modeller için özel fiyatları değiştirir. `/mode` başlangıç modunu seçer.
- **İşi açma** — `/resume` oturum bulur. `/agents` ajanları listeler. `/workflows` ardından `h` çalıştırma geçmişini açar. `/run` listeden iş akışı başlatır.
- **Oluşturma** — `/init` proje hazırlar. `/import` tanım ekler. `/create`, `/author` ve `/library` farklı [oluşturma yolları](../agents/authoring.md) sunar.
- **Kontrol** — `/settings` tercihleri açar. `/doctor` kurulumu denetler. `/doctor --deep` için onay vermeden önce canlı kontrolleri inceleyin.

## Sohbet içinde

Ctrl+P turlar arasında taslağınızı koruyarak ayarları açar. [Yerel kayıt ve destek raporları](diagnose-mode.md) için Home’da veya sohbette `/settings diagnostics` kullanın.

- **İnceleme** — `/agent` etkin ajanı, `/activity` alt ajanları ve iş akışlarını, `/details` araç etkinliğini, `/cost` ise token kullanımını, tahmini maliyeti, modelleri, bağlamı ve bütçeleri gösterir. Raporu kopyalamak için `c` tuşuna basın.
- **Görevlendirme** — `/spawn <agent> <task>` ile görevi inceleyip başlatın. `/tell <worker> <message>` ile doğrudan çalışana talimat verin. [Activity ile izleyin](../agents/delegation.md).
- **Denetim** — `/mode` davranışı değiştirir. `/permissions` izinleri, `/undo` geri alınabilir dosya değişikliklerini gösterir. `/models` modeli değiştirir. `/effort` akıl yürütme düzeyini gösterir. `/thinking` destekleniyorsa ilgili görünümü açıp kapatır.
- **Bağlam** — `/context` içinde bir kaynak veya bölüm seçin ve ayrıntılar için Enter tuşuna basın. Yönlendirmeleri `/notes`, `/remember` ve `/skills` ile yönetin. `/compact` özetler. `/trim` bağlamı daraltır. `/clear` yeni konuşma başlatır.
- **Çalışmayı saklayın** — `/rename` ile [sohbet adını](../chat/sessions.md) düzenleyin. Ctrl+X ardından `r` taslağı korur. `/copy-last` ve `/copy` panoya kopyalamayı dener. `/scrollback` terminal geçmişini kullanır ve `/export` iş akışı hazırlar.
- **Sohbette arama** — `/edit --here` salt okunur sohbet dökümünü açar. Son iletileri süzmek için yazın. Seçtiğiniz iletiyi okumak için Enter, kopyalamak için `c`, geri dönmek için Esc tuşuna basın. Bir editör tanımladıysanız `/edit` dökümü orada açar. Kopyadaki değişiklikler sohbete yansımaz.
- **Çıkış** — `/cancel` oturumu sonlandırır. `/exit` sohbetten çıkar. Home'da programdan çıkmak için tekrar `/exit` yazın.

Home’da ve sohbette `/permissions`, `/models`, `/mode`, `/workflows`, `/notes`, `/skills`, `/mcp`, `/doctor`, `/create`, `/author`, `/library` ve `/settings` bulunur. İşlemler bulunduğunuz ekrana göre değişebilir. Örneğin Home’da `/mode` başlangıç modunu seçer. Sohbette `/mode plan` geçerli sohbeti Plan moduna geçirir. `/resume` Home’da ve orada başlattığınız sohbette bulunur.

Tercihleri aramak için [ayarları](../getting-started/settings.md) açıp `/` tuşuna basın. Tuşlar için [Home](../getting-started/home.md) ve [sohbet](../chat/chat.md) bölümlerine bakın.

## Kabuk komutlarıyla

```bash
relavium --help
relavium chat --help
relavium provider --help
relavium models --help
relavium mcp --help
relavium run --help
relavium gate --help
```

Argümanlar, seçenekler ve çıkış kodları için [tam komut başvurusuna](../../../reference/cli/commands.md) bakın.
