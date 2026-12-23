# 🔧 BengkelBot — Asisten Ngoprek Robotika, IoT & Elektronika

> **Final Project** — AI Productivity and AI API Integration for Developers
> Program **Maju Bareng AI** · Hacktiv8 · didukung Google.org & Asian Development Bank

**BengkelBot** adalah chatbot AI berbahasa Indonesia yang jadi teman belajar
robotika, IoT, dan elektronika — dari Arduino, ESP32, sensor, PID, sampai ROS2.
Dibangun dengan **Google Gemini AI API** (model Flash), backend
**Node.js + Express**, dan frontend **Vanilla JavaScript**.

![Screenshot BengkelBot](screenshots/ui-mentor.jpg)

---

## ✨ Fitur & Parameter Kreatif

| Fitur | Penjelasan |
|---|---|
| 🎭 **3 Mode Persona** | *System instruction* berbeda per mode: **🔧 Mentor Santai** (gaya ngobrol bengkel, analogi sehari-hari), **🎓 Dosen Formal** (akademis: definisi → konsep → rumus → contoh), **❓ Mode Kuis** (tutor interaktif: soal → penilaian → pembahasan → skor berjalan) |
| 🎛️ **Kontrol Parameter Live** | Slider `temperature` (0–2), `top_p` (0–1), `top_k` (1–40) di UI, dikirim per request. Tiap persona punya *default* yang sudah dituning (Mentor kreatif = temp 0.9, Dosen faktual = temp 0.3) |
| 🧠 **Memory Percakapan** | Riwayat multi-turn dikirim penuh ke Gemini (format `role` + `parts`), jadi bot nyambung dengan konteks sebelumnya. Dibatasi 20 pesan terakhir biar hemat token |
| 🎯 **Domain Terbatas** | Bot menolak sopan pertanyaan di luar robotika/IoT/elektronika, plus peringatan keselamatan otomatis untuk topik tegangan tinggi & LiPo |
| 📝 **Render Markdown Aman** | Code block, list, dan bold dirender tanpa `innerHTML` (aman dari XSS) |
| 💬 **UX** | Typing indicator, suggestion chips per persona, reset percakapan, responsive dark theme |

## 🖼️ Screenshots

| Mode | Tampilan |
|---|---|
| 🔧 Mentor Santai | ![Mentor Santai](screenshots/ui-mentor.jpg) |
| 🎓 Dosen Formal | ![Dosen Formal](screenshots/ui-dosen.jpg) |
| ❓ Mode Kuis | ![Mode Kuis](screenshots/ui-kuis.jpg) |

## 🏗️ Arsitektur

```
Browser (Vanilla JS)                  Server (Node.js + Express)              Google
┌──────────────────────┐   POST      ┌───────────────────────────┐          ┌────────────┐
│ chat-form            │ /api/chat   │ validasi conversation      │  SDK     │ Gemini     │
│ persona + slider     │────────────▶│ pilih system instruction   │─────────▶│ Flash      │
│ conversation[] state │             │ clamp temp/top_p/top_k     │          │            │
│ render markdown      │◀────────────│ generateContent()          │◀─────────│            │
└──────────────────────┘  {result}   └───────────────────────────┘ response  └────────────┘
```

- `POST /api/chat` — body: `{ conversation: [{role, text}], persona, temperature, topP, topK }` → respons `{ result }`
- `GET /api/personas` — metadata persona (label, deskripsi, parameter default) supaya frontend & backend selalu sinkron
- API key **hanya ada di server** (`.env`) — tidak pernah menyentuh browser

## 📁 Struktur File

```
bengkelbot/
├── index.js            # Backend Express + integrasi Gemini AI API
├── package.json
├── .env.example        # Template environment variable
├── public/             # Frontend (disajikan via express.static)
│   ├── index.html
│   ├── style.css
│   └── script.js
└── screenshots/
```

## 🚀 Cara Menjalankan

**Prasyarat:** Node.js v18+ dan [Gemini API key](https://aistudio.google.com/apikey) (gratis).

```bash
# 1. Clone repo
git clone https://github.com/Daffadikau/bengkelbot.git
cd bengkelbot

# 2. Install dependencies
npm install

# 3. Siapkan API key
cp .env.example .env
# → edit .env, isi GEMINI_API_KEY=<api-key-kamu>

# 4. Jalankan server
npm start
```

Buka **http://localhost:3000** — selesai! 🎉

## 🧪 Testing API (tanpa UI)

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "conversation": [{"role": "user", "text": "Apa itu PWM?"}],
    "persona": "dosen",
    "temperature": 0.3
  }'
```

## ⚙️ Konfigurasi Parameter per Persona

| Persona | temperature | top_p | top_k | Alasan |
|---|---|---|---|---|
| 🔧 Mentor Santai | 0.9 | 0.95 | 40 | Jawaban variatif & analogi kreatif |
| 🎓 Dosen Formal | 0.3 | 0.9 | 20 | Faktual, presisi, konsisten |
| ❓ Mode Kuis | 0.7 | 0.95 | 40 | Soal bervariasi tapi tetap terarah |

User tetap bisa override lewat slider di UI — nilai di-clamp di backend
(`temperature` 0–2, `top_p` 0–1, `top_k` 1–40) biar selalu valid.

## 🛠️ Tech Stack

- **Backend:** Node.js, Express 5, [`@google/genai`](https://www.npmjs.com/package/@google/genai) (Gemini AI SDK), dotenv, cors
- **Model:** `gemini-flash-latest` (bisa diganti via env `GEMINI_MODEL`)
- **Frontend:** HTML + CSS + Vanilla JavaScript (tanpa framework)

> **Catatan model:** materi kursus memakai `gemini-2.5-flash`, tapi model itu
> sudah **tidak tersedia untuk API key baru** (per Agustus 2026). Project ini
> memakai alias `gemini-flash-latest` yang selalu menunjuk model Flash stabil
> terbaru, plus **fallback chain + retry otomatis**: kalau model utama
> overload (HTTP 503/429), backend mencoba ulang lalu pindah ke model
> cadangan supaya chatbot tetap hidup.

## ⚠️ Keterbatasan (Scope Tugas)

Beberapa hal sengaja disederhanakan karena scope-nya tugas bootcamp, dan jadi
kandidat pengembangan lanjutan:

- **CORS terbuka & tanpa rate limiting** — untuk production sebaiknya origin
  dibatasi dan endpoint `/api/chat` diberi rate limit (mis. `express-rate-limit`)
  karena tiap request membakar kuota Gemini.
- **Riwayat percakapan dipercaya dari client** — arsitektur stateless sesuai
  materi; untuk production, simpan riwayat di server (session/DB).
- **Belum ada streaming** — respons ditampilkan setelah selesai digenerate;
  `generateContentStream()` bisa dipakai untuk efek mengetik real-time.

## 📄 Lisensi

Kode proyek ini berlisensi [MIT](LICENSE): bebas dipakai, diubah, dan disebarkan
selama pemberitahuan hak cipta dan lisensinya tetap disertakan. Pustaka yang
dipasang lewat `npm install` mengikuti lisensinya masing-masing.

---

Dibuat oleh **Daffa Adika** untuk Final Project *AI Productivity and AI API
Integration for Developers* — Hacktiv8 × Maju Bareng AI, 2026.
