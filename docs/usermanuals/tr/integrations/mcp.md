# MCP araçlarını bağlama

Model Context Protocol (MCP) sunucuları ajana araçlar sunar. Sunucu kaydetmek, bağlantıyı sınamak ve seçilen araçları sohbete açmak ayrı kararlardır. Güvendiğiniz bir kaynaktan salt okunur bir araçla başlayın.

## Sunucu kaydedin

1. Home veya sohbetten `/mcp` açın. Liste bağlantı kurmadan veya süreç başlatmadan kayıtlı durumu gösterir. **Add MCP server** seçin.
2. Yerel program için stdio seçip program yolunu, argümanları ve ortam değişkeni başvurularını inceleyin. Bağlantı testi bu programı hesabınızın yetkileriyle başlatabilir.
3. Uzak sunucu için herkese açık HTTPS üzerinden Streamable HTTP tercih edin. Tam adresi doğrulayın. Gerekiyorsa adlandırılmış Bearer kimlik bilgisi ve maskeli alanı kullanın. Adrese kimlik bilgisi yazmayın. Desteklenen yerel uç noktalar ayrıca onay gerektirir.
4. Kapsamı ve ayar değişikliğini inceleyin. Kaydedip **Test connection** ile sunucunun sunduğu araçları keşfedin. Gerçek araç adlarını ve girdileri kontrol edin.

## Araçları bağlayın ve doğrulayın

**Attach to built-in chat agent** seçin. Projeyi ve yalnızca gerekli araçları belirleyin. Hedefi ve listeyi onaylayın. Yeni sohbette küçük bir okuma isteyip `/details` ile inceleyin. Bağlantı testinin başarılı olması ajana araç erişimi vermez.

Auto modunda gözetimsiz ağ araçları ayrıca izin gerektirir ve uzak verileri değiştirebilir. `/permissions` içinde `m` ile MCP erişimini inceleyin. İşiniz bitince Auto iznini kaldırın veya araçları ayırın. Devre dışı bırakma, kaydı kaldırma ve kimlik bilgisini silme farklı sonuçlar doğurur. Yeni araçlar veya şema değişiklikleri yeniden inceleme gerektirebilir.

## Kabuk komutlarıyla

Örnek adres yalnızca değişiklik önizlemesi içindir. Son iki komutta kayıtlı sunucunuzu `SERVER` ve keşfedilen aracın kimliğini `TOOL_ID` yerine yazıp etkileşimli terminalde çalıştırın.

```bash
relavium mcp list
relavium mcp add docs-demo --transport http --url https://docs.example.com/mcp --dry-run
relavium mcp test SERVER
relavium mcp attach SERVER --scope project --tool TOOL_ID
```

Yerleşik ağ bağlantıları için standart geliştirme sürümünü `--config` olmadan başlatın. Taşıma kısıtlamaları için [MCP yönetimine](../../../reference/cli/mcp-management.md), gözetimsiz kullanım için [otomasyona](../reference/automation.md) bakın.
