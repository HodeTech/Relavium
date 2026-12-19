# Yerel model kullanma

Ollama, LM Studio veya llama.cpp gibi uyumlu bir yerel çalışma ortamı başlatın. Önce bu ortamda bir sohbet modeli indirip yükleyin. Uyumlu API'yi yalnızca bilgisayarınızdan erişilebilen bir yerel adreste açın. Yerel kurulum sihirbazı anahtarsız sunucu bekler.

## Çalışan sunucuya bağlanın

1. Home'da `/providers` açıp **Connect a local server** seçin. Çalışma ortamını belirleyin. Önerilen adresi yalnızca sunucu ayarlarıyla eşleşiyorsa kullanın. Port veya API yolu farklıysa sunucunun gerçek yerel adresini girin.
2. **List installed models** ile onaylayın. Portun yanıt vermesi doğru hizmete bağlandığınızı kanıtlamaz. Listeleme sırasında anahtar veya sohbet mesajı gönderilmez. Liste gelmezse sunucunun çalıştığını kontrol edin ve gerekirse modelin tam kimliğini elle girin.
3. Gerçekten bu bilgisayarda çalışan bir model seçin. Aynı listede bulut üzerinden çalışan seçenekler olabilir. Eksikse yapılandırılmış bağlam ve çıktı sınırlarını girin. Akış ve araç desteğini onaylamadan önce doğrulayın.
4. Hedefi inceleyip kaydedin. `/models` içinde yeni sohbetlerin modelini seçin. Kurulum yarım kaldıysa **Needs attention** bölümünü açın.

## Neyin yerel çalıştığını doğrulayın

Herkese açık bir metni tek cümlede özetletin. Durum satırında görünen modeli ve sunucunuzun istek kaydını kontrol edin. Metin çalışıyor ancak araçlar hata veriyorsa o modelin ve bağlantının desteğini inceleyin.

[İsteğe bağlı modelle adlandırma](../chat/sessions.md) için uygun bağlantıyı ayrıca incelemeniz gerekir. Yerel adres tek başına isteğin ücretsiz olduğunu göstermez.

Modelin konumu veri akışının yalnızca bir parçasıdır. Web araçları, ağ üzerinden MCP, uzak değerlendirici ve diğer ajanlar başka hizmetlere bağlanabilir. Özel içerik açmadan önce [izinleri](../chat/permissions.md) inceleyin.

[Yerel sunucu sihirbazı](../../../reference/cli/provider-and-model-management.md) başvurusuna bakın.
