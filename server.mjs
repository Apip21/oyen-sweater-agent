// Oyen Sweater Agent — Fly.io Hack-mas 2026
// Personal agent for a phone-only cartoon creator: type an idea in Indonesian,
// it recalls past episodes (Pinecone via Sprites connector when configured,
// local seed memory otherwise) and drafts the next episode without repeating
// what already worked. No API keys live in this code or on the Sprite:
// connector calls go through the Sprites gateway, which attaches credentials.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const seed = JSON.parse(await readFile(join(here, 'seed-memori-oyen.json'), 'utf8'));
const PORT = process.env.PORT || 8080;

// Set inside the Sprite after `sprite-env connectors find pinecone`:
// PINECONE_GATEWAY_URL = connector.gateway_base_url (no Authorization header).
const PINECONE_GATEWAY_URL = process.env.PINECONE_GATEWAY_URL || '';
// Optional model connector (Custom API / OpenAI-compatible gateway base URL).
const MODEL_GATEWAY_URL = process.env.MODEL_GATEWAY_URL || '';
const MODEL_NAME = process.env.MODEL_NAME || '';
// Optional Box connector gateway base URL (save script+caption as a file).
const BOX_GATEWAY_URL = process.env.BOX_GATEWAY_URL || '';

const words = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));

function recallLocal(idea, k = 3) {
  const q = words(idea);
  q.delete('oyen'); q.delete('besok'); q.delete('lagi');
  return seed.episodes
    .map((ep) => {
      const text = words(`${ep.title} ${ep.hook} ${ep.menu || ''} ${ep.voting || ''}`);
      let score = 0;
      const title = words(ep.title);
      for (const w of q) { if (text.has(w)) score += 1; if (title.has(w)) score += 2; }
      // The proven voting format is always relevant memory.
      if (ep.voting) score += 0.5;
      return { ep, score };
    })
    .sort((a, b) => b.score - a.score || b.ep.ep - a.ep.ep)
    .slice(0, k)
    .map(({ ep }) => ep);
}

// Pinecone hosted rerank through the Sprites connector gateway.
// Falls back silently to local recall when the connector is not attached yet.
async function recall(idea) {
  const local = recallLocal(idea, 6);
  if (!PINECONE_GATEWAY_URL) return { episodes: local.slice(0, 3), source: 'memori lokal (seed ep.1-10)' };
  try {
    const res = await fetch(`${PINECONE_GATEWAY_URL.replace(/\/$/, '')}/rerank`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'bge-reranker-v2-m3',
        query: idea,
        documents: local.map((ep) => ({ id: String(ep.ep), text: `Ep.${ep.ep} ${ep.title}: ${ep.hook}` })),
        top_n: 3,
        return_documents: false,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`pinecone ${res.status}`);
    const data = await res.json();
    const ranked = (data.data || []).map((d) => local[d.index]).filter(Boolean);
    if (!ranked.length) throw new Error('pinecone empty');
    return { episodes: ranked, source: 'Pinecone via Sprites connector' };
  } catch {
    return { episodes: local.slice(0, 3), source: 'memori lokal (connector Pinecone belum tersambung)' };
  }
}

function draftLocal(idea, memory) {
  const top = memory[0];
  const proven = seed.episodes.filter((e) => e.views && e.voting).sort((a, b) => b.views - a.views)[0];
  return {
    judul: `Oyen: ${idea.replace(/\.$/, '')}`,
    ingatan: memory.map((ep) => `Ep.${ep.ep} "${ep.title}" — ${ep.hook}${ep.views ? ` (${ep.views} views tercatat)` : ''}`),
    sudut_baru: `Jangan ulang hook ep.${top.ep} "${top.title}". Ambil konfliknya, balik posisinya: kali ini Ayam yang pegang kendali dan Oyen yang kena akibatnya, lalu kegagalannya tetap jadi menu baru warung.`,
    naskah_25_detik: [
      `0-3s HOOK: Oyen sudah kena akibat "${idea}" sebelum penonton sempat mikir.`,
      '3-10s REWIND: Ayam datang dengan masalahnya, Oyen sok bisa.',
      '10-18s ESKALASI: solusi Oyen makin besar, makin salah, warung ikut kacau.',
      '18-22s PUNCHLINE: kegagalan berubah jadi menu baru + harga di papan warung.',
      '22-25s VOTING: dua kubu di layar, penonton pilih di komentar.',
    ],
    caption: `${idea} 🐱🍗 Tim Oyen atau Tim Ayam? Komentar di bawah! #kartunlucu #oyen`,
    catatan: `Format voting kubu dipertahankan karena terbukti di ep.${proven.ep} "${proven.title}". Angka views hanya yang tercatat asli.`,
  };
}

async function draft(idea, memory) {
  if (!MODEL_GATEWAY_URL || !MODEL_NAME) return draftLocal(idea, memory);
  try {
    const res = await fetch(`${MODEL_GATEWAY_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL_NAME,
        messages: [
          { role: 'system', content: 'Kamu agent kreator kartun Oyen. Balas JSON saja: {judul, ingatan[], sudut_baru, naskah_25_detik[], caption, catatan}. Bahasa Indonesia. Jangan mengarang angka views; pakai hanya memori yang diberikan. Usulkan sudut baru, jangan mengulang hook lama.' },
          { role: 'user', content: `Ide: ${idea}\nMemori episode relevan: ${JSON.stringify(memory)}` },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`model ${res.status}`);
    const data = await res.json();
    return JSON.parse(data.choices[0].message.content.replace(/^```json|```$/g, ''));
  } catch {
    return draftLocal(idea, memory);
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/idea' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const idea = (JSON.parse(body || '{}').idea || '').trim();
    if (!idea) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'idea kosong' })); }
    const { episodes, source } = await recall(idea);
    const result = await draft(idea, episodes);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ idea, memory_source: source, ...result }));
  }
  if (url.pathname === '/api/save' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const d = JSON.parse(body || '{}');
    if (!BOX_GATEWAY_URL) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: false, error: 'box connector belum tersambung' })); }
    try {
      const text = `${d.judul || 'Episode Oyen'}\n\nSUDUT BARU:\n${d.sudut_baru || ''}\n\nNASKAH 25 DETIK:\n${(d.naskah_25_detik || []).join('\n')}\n\nCAPTION:\n${d.caption || ''}\n`;
      const name = `oyen-${Date.now()}.txt`;
      const form = new FormData();
      form.append('attributes', JSON.stringify({ name, parent: { id: '0' } }));
      form.append('file', new Blob([text], { type: 'text/plain' }), name);
      const up = await fetch(`${BOX_GATEWAY_URL.replace(/\/$/, '')}/upload/files/content`, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
      const data = await up.json().catch(() => ({}));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: up.ok, status: up.status, file: data.entries?.[0]?.name || name }));
    } catch (e) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
    }
  }
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, episodes: seed.episodes.length, pinecone_connector: Boolean(PINECONE_GATEWAY_URL), box_connector: Boolean(BOX_GATEWAY_URL), model_connector: Boolean(MODEL_GATEWAY_URL && MODEL_NAME) })); }
  const html = await readFile(join(here, 'public', 'index.html'), 'utf8');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});

server.listen(PORT, () => console.log(`Oyen Sweater Agent on :${PORT}`));
