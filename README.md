# Maskan

Uy e’lonlari platformasi. Uy egasi rasm va ma’lumotni kiritadi, 20 000 so‘m to‘laydi, e’lon saytga chiqadi va Telegram kanallarga avtomatik yuboriladi.

## Ishga tushirish

Node.js 18 yoki yangi versiya kerak. Hech qanday paket o‘rnatish shart emas.

```
node server.js
```

Brauzerda http://localhost:3000 ni oching. Kalitlar kiritilmagan bo‘lsa, sayt sinov rejimida ishlaydi: to‘lov tugmasi to‘lovni taqlid qiladi.

## Haqiqiy ishga tushirish

1. `.env.example` faylini `.env` deb nusxalang va to‘ldiring.
2. Serverni internetdagi manzilga joylang (HTTPS bilan). Payme va Click serveringizga murojaat qiladi, shuning uchun localhost ishlamaydi.
3. Telegram: bot yarating, kanalga admin qiling, `TELEGRAM_BOT_TOKEN` va `TELEGRAM_CHANNELS` ni yozing.
4. Payme va Click kabinetida callback manzillarini kiriting:
   - Payme: `PUBLIC_URL/api/payme`
   - Click: `PUBLIC_URL/api/click/prepare` va `PUBLIC_URL/api/click/complete`
5. Uzum: Uzum merchant hujjatiga qarab `UZUM_PAY_URL` shablonini kiriting.

## Qanday ishlaydi

- `public/index.html`: butun interfeys (UZ/RU, qidiruv, e’lon shakli, to‘lov).
- `server.js`: API, rasm saqlash, to‘lov (Payme Merchant API va Click SHOP API), Telegram.
- `data/`: e’lonlar (`db.json`) va rasmlar (`uploads/`). Zaxira nusxasini oling.

## Hali qilinmagan

- Instagram: Meta Graph API, biznes akkaunt va Meta tasdiqlashi kerak.
- Boshqa saytlar (masalan OLX): ularning ochiq API’si va ruxsati kerak.
- Admin panel, e’lonni tahrirlash va o‘chirish.
- Payme va Click rasmiy sinov (sandbox) testidan o‘tkazilmagan. Ishga tushirishdan oldin ularning test rejimida tekshiring.
