# Betikler ve CI

Önce Home'daki `/workflows` üzerinden tanımı inceleyin ve örnek veriyle çalıştırın. Gözetimsiz işlerde açık komutları kullanın. CI ortamında istediğiniz CLI derlemesi, iş akışı dosyaları ve başvurulan ajanlar bulunmalıdır.

## Yapılandırılmış sonuçları alın

Deneme klasörünüze kaydettiğiniz [hello.relavium.yaml örneğini](../getting-started/first-run.md) kullanın. Her seferinde yeni bir çıktı yolu seçin. `run --json` için stdout satırlarını ayrı JSON kayıtları olarak okuyun. stderr akışını ayrı tutun. Yardım ve sürüm istekleri metin döndürür. Yönlendirme veya CI insanlara yönelik komutlarda sade çıktı seçer. `--quiet` ilerlemeyi gizleyebilir, uyarılar ve sonuçlar kalır. `--verbose` ile birlikte kullanılırsa çıkış kodu `2` olur.

```bash
result=0
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json > events.ndjson || result=$?
case "$result" in
  0) tail -n 1 events.ndjson ;;
  3) relavium status --json >&2; exit 3 ;;
  *) exit "$result" ;;
esac
```

Başarı durumunda son olayı ve beklenen değerleri kontrol edin. İş duraklarsa bir kullanıcının aynı ortamdan [onay adımını sürdürebilmesi](../workflows/approvals.md) için yerel geçmişi ve kimlikleri koruyun. Yalnızca olay dosyasının bulunduğu yeni bir geçici ortamda veritabanı eksik kalır.

`human_gate:paused` sonrasında diğer adımlar sürebilir. Çalıştırmanın son olayını kontrol edin. `1` işlem hatası anlamına gelebilir. Bağımsız sohbet `4` ile sonlanabilir.

## Tek turluk komut seçin

İlk örnek sağlayıcıya istek gönderebilir ve sürdürülebilir bir sohbet kaydeder. İkinci örnek [editörü ve yanıt kaydını](../agents/build-an-agent.md) kullanır, konuşma dökümü kaydetmez. `-p` ile baştaki eğik çizgi, `@` ve `!` düz metin sayılır.

`chat -p` içinde `/rename` düz metindir. MCP kapalıdır ve ajanın tanımladığı stdio sunucuları reddedilir. Token sınırı gönderimden önce `2` ile çıkışa neden olabilir. `--allow-mcp-stdio`, `agent run` gibi destekleyen komutlar içindir.

```bash
printf '%s\n' 'Summarize this fact: CSV export is available.' | relavium chat -p -
printf '%s\n' 'We added CSV export.' | relavium agent run editor --fixture ./reply.json
```

## Girdileri koruyun ve hataları yönetin

[Tanılama modu](diagnose-mode.md) açıkken aynı kullanıcı dizininde başlatılan yeni komutlar özel yerel kayıtlar yazabilir. Betiklerin başlattığı komutlar da kapsama girer. Cihazı paylaşmadan önce kapsamı kontrol edin. İşiniz bitince `/settings diagnostics` içinde **Stop and save** seçin.

`RELAVIUM_ANTHROPIC_API_KEY` gibi desteklenen sağlayıcı değişkenlerini CI'ın gizli bilgi yönetiminden alın. İş akışında gizli olarak tanımlanmış girdileri `name=value` satırları halinde `run --secret-inputs-stdin` komutuna standart girdiden iletin. Devam ettirirken `--secret-stdin` kullanılır. Gizli değerleri argümanlara, onay yanıtlarına veya yüklenen günlüklere koymayın.

Yerel MCP süreci bu çalıştırma için `--allow-mcp-stdio` ile incelenmiş bir doğrulama özeti isteyebilir. Özet beklenmedik biçimde değişirse durun. Yeniden denemeden önce hatayı inceleyin. `2` geçersiz çağrıyı, `3` duraklamayı ve `4` sohbet oturumunun sonlandığını gösterir. `5` ile `9` arasında [kurtarma rehberine](troubleshooting.md) bakın. [Makine çıktısı başvurusunu](../../../reference/cli/commands.md) inceleyin.
