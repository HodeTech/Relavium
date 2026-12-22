# MCP araçlarını bağlama

Model Context Protocol (MCP) sunucuları ajana araçlar sunar. Sunucu kaydetmek, bağlantıyı sınamak ve seçilen araçları sohbete açmak ayrı kararlardır. Güvendiğiniz bir kaynaktan salt okunur bir araçla başlayın.

## Sunucu kaydedin

1. Home veya sohbetten `/mcp` açın. Liste bağlantı kurmadan veya süreç başlatmadan kayıtlı durumu gösterir. **Add MCP server** seçin.
2. Yerel program için stdio seçip program yolunu, argümanları ve ortam değişkeni başvurularını inceleyin. Bağlantı testi bu programı hesabınızın yetkileriyle başlatabilir.
3. Uzak sunucu için herkese açık HTTPS üzerinden Streamable HTTP tercih edin. Tam adresi doğrulayın. Gerekiyorsa adlandırılmış Bearer kimlik bilgisi ve maskeli alanı kullanın. Adrese kimlik bilgisi yazmayın. Desteklenen yerel uç noktalar ayrıca onay gerektirir.
4. Kapsamı kontrol edip kaydedin. Sunulduğunda **Review connection test** veya sunucuda **Test connection** seçin. Başlatma ayrıntılarını okuyun. Ctrl+Y ile verilen yerel program izni cihazdaki diğer projeler için de kalıcı olabilir. Ctrl+N reddeder. Esc bu başlatmayı iptal eder.

## Araçları bağlayın ve doğrulayın

**Tools** veya testten sonra **View tools** açın. Kayıtlı sonuçlara çevrimdışı bakabilirsiniz. Özellikle başarısız bir testten sonra tarihi kontrol edin. Kısmi sonuçlarda bazı araçlar eksik olabilir. Eski bir kontrolün başka bir yerde görünebileceği uyarısını alırsanız listeyi kullanmadan önce **Test connection** ile yeniden deneyin. Enter ile aracı açıp kapsamını, kayıtlı bağlantısını ve etkin iznini karşılaştırın. **Needs review** görürseniz güncel açıklamayı ve girdileri inceleyin. **Attach tools to built-in chat** seçin. Projeyi kontrol edip tutacağınız tüm araçları seçin. Bağlantıyı inceleyin. Yeni sohbette küçük bir okuma işlemini `/details` içinde doğrulayın.

Ağ araçlarını Auto’da kullanmak ayrı onay gerektirir ve uzaktaki verileri değiştirebilir. `/permissions` içinde `m` tuşuna basıp **Manage in /mcp** seçin. **Stop Auto use** araç bağlantısını korur. **Detach tools** bu bağlantı üzerinden sonraki kullanımları engeller. Devre dışı bırakma, kaydı kaldırma ve kimlik bilgisini silme ayrı işlemlerdir. Yerel başlatma iznini geri çekmek için **This device** → **Local program approvals** altında kaydı açıp **Forget approval on this device** seçin. Programı kontrol edip onaylayın. Bu işlem tüm projelerdeki sonraki eşleşen başlatmaları etkiler.

## Kabuk komutlarıyla

Örnek adres yalnızca değişiklik önizlemesi içindir. Son iki komutta kayıtlı sunucunuzu `SERVER` ve keşfedilen aracın kimliğini `TOOL_ID` yerine yazıp etkileşimli terminalde çalıştırın.

```bash
relavium mcp list
relavium mcp add docs-demo --transport http --url https://docs.example.com/mcp --dry-run
relavium mcp test SERVER
relavium mcp attach SERVER --scope project --tool TOOL_ID
```

Yerleşik ağ bağlantıları için standart geliştirme sürümünü `--config` olmadan başlatın. Taşıma kısıtlamaları için [MCP yönetimine](../../../reference/cli/mcp-management.md), gözetimsiz kullanım için [otomasyona](../reference/automation.md) bakın.
