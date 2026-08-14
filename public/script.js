// ===========================================================================
// BengkelBot — frontend Vanilla JS
// Alur: input user → POST /api/chat (riwayat + persona + parameter) → render
// Catatan keamanan: seluruh output model dirender via createElement/textContent
// (tanpa innerHTML) sehingga aman dari XSS.
// ===========================================================================

const chatBox = document.getElementById("chat-box");
const chatForm = document.getElementById("chat-form");
const userInput = document.getElementById("user-input");
const sendBtn = document.getElementById("send-btn");
const personaList = document.getElementById("persona-list");
const personaDesc = document.getElementById("persona-desc");
const suggestionsEl = document.getElementById("suggestions");

const PARAM_IDS = ["temperature", "topP", "topK"];

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let personas = {};            // metadata dari GET /api/personas
let activePersona = "mentor";
let conversation = [];        // [{role: "user"|"model", text: string}] — memory chatbot

const SUGGESTIONS = {
  mentor: [
    "Bedanya Arduino sama ESP32 apa sih?",
    "Jelasin PWM pakai analogi dong",
    "Cara baca sensor ultrasonik HC-SR04?",
  ],
  dosen: [
    "Jelaskan prinsip kerja kontrol PID",
    "Apa itu kinematika holonomik pada robot mobile?",
    "Perbedaan protokol I2C dan SPI",
  ],
  kuis: [
    "Kuis dasar mikrokontroler dong!",
    "Uji aku soal sensor & aktuator",
    "Latihan soal ROS2 level pemula",
  ],
};

// ---------------------------------------------------------------------------
// Renderer markdown sederhana → DOM murni (tanpa innerHTML)
// ---------------------------------------------------------------------------

// Parse token inline (`code`, ***bold-italic***, **bold**, *italic*) → nodes
function inlineNodes(text) {
  const nodes = [];
  const pattern = /(`[^`\n]+`)|(\*\*\*[^*]+\*\*\*)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) nodes.push(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    let el;
    if (tok.startsWith("`")) {
      el = document.createElement("code");
      el.textContent = tok.slice(1, -1);
    } else if (tok.startsWith("***")) {
      el = document.createElement("strong");
      const em = document.createElement("em");
      em.textContent = tok.slice(3, -3);
      el.appendChild(em);
    } else if (tok.startsWith("**")) {
      el = document.createElement("strong");
      el.textContent = tok.slice(2, -2);
    } else {
      el = document.createElement("em");
      el.textContent = tok.slice(1, -1);
    }
    nodes.push(el);
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(document.createTextNode(text.slice(last)));
  return nodes;
}

// Render kumpulan baris tabel markdown (| a | b |) jadi <table>
function tableFromLines(lines) {
  const table = document.createElement("table");
  let isHeader = true;
  for (const line of lines) {
    // baris separator |---|---| dilewati
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-")) {
      isHeader = false;
      continue;
    }
    const cells = line
      .replace(/^\s*\|/, "")
      .replace(/\|\s*$/, "")
      .split("|");
    const tr = document.createElement("tr");
    for (const cell of cells) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.append(...inlineNodes(cell.trim()));
      tr.appendChild(el);
    }
    table.appendChild(tr);
  }
  return table;
}

// Render seluruh teks markdown ke dalam elemen container
function renderMarkdownInto(container, text) {
  // Pisahkan code fence ```...``` dari teks biasa (label fence = apapun s/d newline)
  const blocks = text.split(/```([^\n]*)\n?([\s\S]*?)```/g);
  // Hasil split: [teks, label, kode, teks, label, kode, ..., teks]
  for (let i = 0; i < blocks.length; i++) {
    if (i % 3 === 2) {
      // blok kode
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = blocks[i].trim();
      pre.appendChild(code);
      container.appendChild(pre);
    } else if (i % 3 === 0) {
      // teks biasa → heading, tabel, list (ol/ul), paragraf — per baris
      let list = null;      // elemen <ul>/<ol> yang sedang dibangun
      let listTag = null;
      let tableLines = [];  // baris tabel markdown berurutan

      const flushTable = () => {
        if (tableLines.length > 0) {
          container.appendChild(tableFromLines(tableLines));
          tableLines = [];
        }
      };

      for (const line of blocks[i].split("\n")) {
        // baris tabel: diawali |
        if (/^\s*\|.*\|/.test(line)) {
          list = null;
          tableLines.push(line);
          continue;
        }
        flushTable();

        const heading = line.match(/^\s*#{1,6}\s+(.*)/);
        const li = line.match(/^\s*([-*•]|\d+\.)\s+(.*)/);

        if (heading) {
          list = null;
          const h = document.createElement("p");
          h.className = "md-heading";
          const strong = document.createElement("strong");
          strong.append(...inlineNodes(heading[1]));
          h.appendChild(strong);
          container.appendChild(h);
        } else if (li) {
          const tag = /^\d+\.$/.test(li[1]) ? "ol" : "ul";
          if (!list || listTag !== tag) {
            list = document.createElement(tag);
            listTag = tag;
            container.appendChild(list);
          }
          const item = document.createElement("li");
          item.append(...inlineNodes(li[2]));
          list.appendChild(item);
        } else {
          list = null;
          if (line.trim() !== "") {
            const p = document.createElement("p");
            p.append(...inlineNodes(line));
            container.appendChild(p);
          }
        }
      }
      flushTable();
    }
    // i % 3 === 1 → label bahasa code fence, dilewati
  }
}

// ---------------------------------------------------------------------------
// Render pesan ke chat box
// ---------------------------------------------------------------------------
function addMessage(role, text, { error = false, typing = false } = {}) {
  const wrap = document.createElement("div");
  wrap.className = `message ${role === "user" ? "user" : "bot"}${error ? " error" : ""}${typing ? " typing" : ""}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "🧑‍💻" : "🔧";

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (typing) {
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement("span");
      dot.className = "dot";
      bubble.appendChild(dot);
    }
  } else if (role === "user") {
    bubble.textContent = text;
  } else {
    renderMarkdownInto(bubble, text);
  }

  wrap.append(avatar, bubble);
  chatBox.appendChild(wrap);
  chatBox.scrollTop = chatBox.scrollHeight;
  return wrap;
}

// ---------------------------------------------------------------------------
// Persona & parameter UI
// ---------------------------------------------------------------------------
function setParams(defaults) {
  for (const id of PARAM_IDS) {
    const slider = document.getElementById(id);
    slider.value = defaults[id];
    document.getElementById(`${id}-value`).textContent = defaults[id];
  }
}

function renderSuggestions() {
  suggestionsEl.replaceChildren();
  for (const s of SUGGESTIONS[activePersona] || []) {
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.type = "button";
    chip.textContent = s;
    chip.addEventListener("click", () => {
      userInput.value = s;
      userInput.focus();
    });
    suggestionsEl.appendChild(chip);
  }
}

function selectPersona(key) {
  activePersona = key;
  document.querySelectorAll(".persona-btn").forEach((b) => {
    const on = b.dataset.key === key;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  });
  personaDesc.textContent = personas[key]?.description || "";
  if (personas[key]) setParams(personas[key].defaults);
  renderSuggestions();
}

async function loadPersonas() {
  try {
    const res = await fetch("/api/personas");
    ({ personas } = await res.json());
  } catch {
    // fallback kalau fetch gagal — UI tetap jalan dengan default backend
    personas = {
      mentor: { label: "🔧 Mentor Santai", description: "", defaults: { temperature: 0.9, topP: 0.95, topK: 40 } },
    };
  }
  personaList.replaceChildren();
  for (const [key, p] of Object.entries(personas)) {
    const btn = document.createElement("button");
    btn.className = "persona-btn";
    btn.type = "button";
    btn.dataset.key = key;
    btn.setAttribute("role", "radio");
    btn.textContent = p.label;
    btn.addEventListener("click", () => selectPersona(key));
    personaList.appendChild(btn);
  }
  selectPersona(activePersona);
}

// Update angka di samping slider saat digeser
for (const id of PARAM_IDS) {
  document.getElementById(id).addEventListener("input", (e) => {
    document.getElementById(`${id}-value`).textContent = e.target.value;
  });
}

document.getElementById("reset-params").addEventListener("click", () => {
  if (personas[activePersona]) setParams(personas[activePersona].defaults);
});

document.getElementById("clear-chat").addEventListener("click", () => {
  conversation = [];
  chatBox.replaceChildren();
  addMessage("model", "Percakapan direset. Mulai dari awal — mau ngoprek apa hari ini? 🔧");
});

// ---------------------------------------------------------------------------
// Submit chat
// ---------------------------------------------------------------------------
chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = userInput.value.trim();
  if (!text) return;

  addMessage("user", text);
  conversation.push({ role: "user", text });
  userInput.value = "";
  userInput.disabled = true;
  sendBtn.disabled = true;

  const typingEl = addMessage("model", "", { typing: true });

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation,
        persona: activePersona,
        temperature: parseFloat(document.getElementById("temperature").value),
        topP: parseFloat(document.getElementById("topP").value),
        topK: parseInt(document.getElementById("topK").value, 10),
      }),
    });

    const data = await res.json().catch(() => ({}));
    typingEl.remove();

    if (!res.ok || !data.result) {
      // pesan yang gagal dikeluarkan dari riwayat supaya retry tidak dobel
      conversation.pop();
      addMessage("model", data.error || "Tidak ada respons dari AI. Coba kirim ulang, ya.", { error: true });
    } else {
      addMessage("model", data.result);
      conversation.push({ role: "model", text: data.result });
    }
  } catch {
    typingEl.remove();
    conversation.pop();
    addMessage("model", "Gagal terhubung ke server. Pastikan server jalan (npm start) & API key valid.", { error: true });
  } finally {
    userInput.disabled = false;
    sendBtn.disabled = false;
    userInput.focus();
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
loadPersonas();
userInput.focus();
