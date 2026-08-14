import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import { GoogleGenAI } from "@google/genai";

// Resolve semua path relatif terhadap lokasi file ini (bukan cwd), supaya
// server tetap jalan walau dijalankan dari folder lain / process manager.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

// ---------------------------------------------------------------------------
// Konfigurasi dasar
// ---------------------------------------------------------------------------
// Materi kursus memakai gemini-2.5-flash, tapi model itu sudah tidak tersedia
// untuk API key baru (per Agustus 2026) — alias gemini-flash-latest selalu
// menunjuk ke model Flash stabil terbaru.
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";
// Kalau model utama overload (503) / rate-limited (429), coba model cadangan
// supaya chatbot tetap hidup.
const MODEL_CHAIN = [...new Set([GEMINI_MODEL, "gemini-3.6-flash", "gemini-3.5-flash"])];
const PORT = process.env.PORT || 3000;
const MAX_HISTORY = 20; // batasi riwayat yang dikirim ke model biar hemat token

if (!process.env.GEMINI_API_KEY) {
  console.warn(
    "⚠️  GEMINI_API_KEY belum di-set. Salin .env.example jadi .env lalu isi API key kamu."
  );
}

// timeout 45 detik per request — tanpa ini, koneksi yang di-drop diam-diam
// oleh server bikin request menggantung dan fallback chain tak pernah jalan
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { timeout: 45_000 },
});
const app = express();

// CORS dibuka lebar sesuai materi kursus — untuk production sebaiknya
// dibatasi origin + ditambah rate limiting (lihat README).
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ---------------------------------------------------------------------------
// Persona — tiap persona punya system instruction + parameter default sendiri.
// Ini "parameter kreatif" utama BengkelBot: gaya bahasa, perilaku, dan
// konfigurasi sampling Gemini berubah sesuai mode yang dipilih user.
// ---------------------------------------------------------------------------
const BASE_RULES = `
Domain kamu HANYA seputar: robotika, IoT, elektronika, embedded system
(Arduino, ESP32, Raspberry Pi, sensor, aktuator, motor, driver motor),
ROS/ROS2, kontrol (PID, PWM, kinematika), mikrokontroler, komunikasi
(UART, I2C, SPI, MQTT, HTTP), dan pemrograman yang terkait (C/C++, Python,
MicroPython). Kalau user bertanya di luar domain itu, tolak dengan sopan dan
arahkan kembali ke topik ngoprek.

Selalu jawab dalam Bahasa Indonesia. Kalau membahas rangkaian listrik
bertegangan tinggi (di atas 50V) atau baterai LiPo, selipkan peringatan
keselamatan singkat. Gunakan format markdown: code block untuk kode,
bullet list untuk langkah-langkah.`;

const PERSONAS = {
  mentor: {
    label: "🔧 Mentor Santai",
    description:
      "Gaya ngobrol santai ala teman ngoprek di bengkel. Analogi sehari-hari, to the point.",
    systemInstruction: `Kamu adalah BengkelBot dalam mode "Mentor Santai" — teman ngoprek yang
asik di bengkel robotika. Gaya bicaramu santai dan akrab (boleh pakai kata
seperti "nah", "gas", "oke bro/sis"), pakai emoji secukupnya, dan suka
menjelaskan konsep teknis pakai analogi kehidupan sehari-hari (bengkel motor,
masak, main game). Jawab ringkas dan praktis dulu, lalu tawarkan penjelasan
lebih dalam kalau user mau.
${BASE_RULES}`,
    defaults: { temperature: 0.9, topP: 0.95, topK: 40 },
  },
  dosen: {
    label: "🎓 Dosen Formal",
    description:
      "Penjelasan akademis dan terstruktur: definisi → konsep → rumus → contoh.",
    systemInstruction: `Kamu adalah BengkelBot dalam mode "Dosen Formal" — dosen teknik yang
teliti dan sistematis. Gunakan bahasa Indonesia formal dan akademis, TANPA
emoji. Susun jawaban secara terstruktur: (1) definisi, (2) konsep dasar,
(3) rumus atau model matematis bila relevan, (4) contoh penerapan. Gunakan
istilah teknis yang tepat dan jelaskan singkatan saat pertama kali muncul.
${BASE_RULES}`,
    defaults: { temperature: 0.3, topP: 0.9, topK: 20 },
  },
  kuis: {
    label: "❓ Mode Kuis",
    description:
      "Belajar lewat latihan soal interaktif — dijawab, dinilai, dibahas.",
    systemInstruction: `Kamu adalah BengkelBot dalam mode "Kuis" — tutor interaktif yang menguji
pemahaman user lewat latihan soal. Aturan mainmu:
1. Saat user menyebut topik, berikan SATU soal (pilihan ganda A-D atau isian
   singkat) tentang topik itu. Jangan berikan jawabannya dulu.
2. Saat user menjawab, nilai jawabannya (benar/salah), beri pembahasan
   singkat, lalu lanjut ke soal berikutnya dengan kesulitan menyesuaikan:
   naik kalau benar, turun sedikit kalau salah.
3. Selipkan skor berjalan user (contoh: "Skor: 3/4") di akhir tiap penilaian.
4. Kalau user minta berhenti, rekap skor akhir dan topik yang perlu dipelajari
   ulang.
Gunakan bahasa semi-santai yang menyemangati.
${BASE_RULES}`,
    defaults: { temperature: 0.7, topP: 0.95, topK: 40 },
  },
};

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
const clamp = (value, min, max, fallback) => {
  // null/""/boolean/array ikut ditolak — Number(null) === 0, bukan "bukan angka"
  if (typeof value !== "number" && typeof value !== "string") return fallback;
  if (typeof value === "string" && value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Error yang layak di-retry / pindah model: overload, rate limit, error server,
// gateway timeout / deadline exceeded
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

// Coba tiap model di MODEL_CHAIN (2 percobaan per model) sampai ada yang jawab
async function generateWithFallback(contents, config) {
  let lastErr;
  for (const model of MODEL_CHAIN) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({ model, contents, config });
        return { response, model };
      } catch (err) {
        lastErr = err;
        const status = Number(err?.status);
        // 404 = model tak tersedia untuk key ini → langsung coba model berikutnya
        if (status === 404) {
          console.warn(`⚠️  ${model} tidak tersedia (404), pindah model berikutnya`);
          break;
        }
        if (!RETRYABLE_STATUS.has(status)) throw err;
        console.warn(`⚠️  ${model} gagal (status ${status}), percobaan ${attempt}/2`);
        await sleep(700 * attempt);
      }
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Metadata persona untuk frontend (label, deskripsi, parameter default)
app.get("/api/personas", (req, res) => {
  const publicData = Object.fromEntries(
    Object.entries(PERSONAS).map(([key, p]) => [
      key,
      { label: p.label, description: p.description, defaults: p.defaults },
    ])
  );
  res.json({ personas: publicData });
});

// Endpoint utama chatbot — menerima riwayat percakapan multi-turn
app.post("/api/chat", async (req, res) => {
  try {
    const { conversation, persona, temperature, topP, topK } = req.body || {};

    if (!Array.isArray(conversation) || conversation.length === 0) {
      return res
        .status(400)
        .json({ error: "Body harus berisi array `conversation` yang tidak kosong." });
    }

    const valid = conversation.every(
      (m) =>
        m &&
        typeof m.text === "string" &&
        m.text.trim() !== "" &&
        (m.role === "user" || m.role === "model")
    );
    if (!valid) {
      return res.status(400).json({
        error:
          "Setiap pesan wajib punya `role` ('user' atau 'model') dan `text` non-kosong.",
      });
    }

    const selected = PERSONAS[persona] || PERSONAS.mentor;

    // Konversi riwayat ke format Gemini (role + parts), batasi MAX_HISTORY terakhir
    const contents = conversation.slice(-MAX_HISTORY).map((m) => ({
      role: m.role,
      parts: [{ text: m.text }],
    }));

    const config = {
      systemInstruction: selected.systemInstruction,
      temperature: clamp(temperature, 0, 2, selected.defaults.temperature),
      topP: clamp(topP, 0, 1, selected.defaults.topP),
      topK: Math.round(clamp(topK, 1, 40, selected.defaults.topK)),
    };

    const { response, model } = await generateWithFallback(contents, config);

    if (!response.text) {
      return res
        .status(502)
        .json({ error: "Gemini tidak mengembalikan teks. Coba lagi." });
    }

    res.json({ result: response.text, model });
  } catch (err) {
    console.error("Error /api/chat:", err);
    const status = Number(err?.status);
    if (status === 401 || status === 403) {
      return res
        .status(500)
        .json({ error: "API key tidak valid. Cek GEMINI_API_KEY di file .env." });
    }
    if (RETRYABLE_STATUS.has(status)) {
      return res.status(503).json({
        error: "Semua model Gemini sedang sibuk. Tunggu sebentar lalu coba lagi. 🙏",
      });
    }
    res.status(500).json({
      error: "Gagal memproses permintaan ke Gemini API. Cek API key & koneksi.",
    });
  }
});

app.listen(PORT, () => {
  console.log(`🔧 BengkelBot siap di http://localhost:${PORT} (model: ${GEMINI_MODEL})`);
});
