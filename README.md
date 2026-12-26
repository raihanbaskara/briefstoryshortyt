# Brief Story & Shopee Daily Telegram Bot (GitHub Actions 24/7 Gratis)

Berjalan otomatis di cloud **GitHub Actions** setiap hari pukul **09:00 WIB (`02:00 UTC`)** walau laptop mati total, lalu mengirim laporan langsung ke chat **Telegram** HP kamu.

## Fitur
- Tarik statistik live YouTube **`@briefstory_id`** (`subs`, `total views`, selisih kenaikan `+views/+subs` sejak kemarin, likes, komentar).
- Deteksi **slot kosong `12:00 WIB`** dalam 5 hari ke depan.
- Kirim **2 video stok Shopee Affiliate siap posting** tiap pagi lengkap dengan link folder Google Drive publik, link Shopee, dan caption siap salin (`<150` karakter).
- Bisa dipicu manual kapan saja dari HP lewat tombol **Run workflow**.

---

## Panduan Setup (3 Menit)

### 1. Buat Bot Telegram
1. Buka Telegram, cari **`@BotFather`**, kirim `/newbot`, ikuti instruksi sampai dapat **`TELEGRAM_BOT_TOKEN`**.
2. Buka bot buatanmu tadi lalu klik **Start** (wajib agar bot boleh mengirim chat ke kamu).
3. Cari **`@userinfobot`**, kirim `/start`, catat angka **`Id`** milikmu sebagai **`TELEGRAM_CHAT_ID`**.

### 2. Pastikan Token YouTube Tidak Expire Tiap 7 Hari
1. Buka [Google Cloud Console → OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent).
2. Klik **Publish App** (ubah dari *Testing* → *In production*).

### 3. Push ke Repo GitHub *Private*
1. Buat repo baru di GitHub bernama **`briefstory-daily-bot`** dengan visibilitas **Private**.
2. Jalankan di PowerShell:
   ```powershell
   cd "C:\Users\HYPE AMD\.gemini\antigravity\scratch\briefstory-daily-bot"
   git remote add origin https://github.com/<USERNAME-KAMU>/briefstory-daily-bot.git
   git push -u origin main
   ```

### 4. Isi 4 Secrets di GitHub
Buka repo di GitHub → **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:
1. `YOUTUBE_CLIENT_SECRET` → paste seluruh isi file `yt-shorts-ai\secrets\client_secret.json`
2. `YOUTUBE_TOKEN_JSON` → paste seluruh isi file `yt-shorts-ai\secrets\token_briefstory.json`
3. `TELEGRAM_BOT_TOKEN` → token dari `@BotFather`
4. `TELEGRAM_CHAT_ID` → angka ID dari `@userinfobot`

### 5. Tes Langsung
Buka tab **Actions** di repo GitHub → klik **Brief Story & Shopee Daily Telegram Report** → klik **Run workflow**. Dalam ~20 detik laporan pertama langsung masuk ke Telegram HP kamu!

---

## Update Stok Shopee Affiliate (Kapan Saja)
Setiap kali menambah video baru di Brief Ops Hub, jalankan di PC lalu push:
```powershell
cd "C:\Users\HYPE AMD\.gemini\antigravity\scratch\briefstory-daily-bot"
& "C:\Users\HYPE AMD\.gemini\antigravity\scratch\yt-shorts-ai\.venv\Scripts\python.exe" export_shopee_stock.py
git add shopee_stock.json
git commit -m "chore: update shopee stock"
git push
```
