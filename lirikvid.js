/*
 * Nama Plugins: lirikvid
 * Creator: Revinza
 * Type: Plugins Universal (CJS)
 * note: sesuaikan sendiri kalau ada yang kurang
 * bantu share ke group/saluran kalian
 * sumber: https://whatsapp.com/channel/0029VbAA2N8LikgGzgo5Nu1c
 * snippets: https://raw.githubusercontent.com/vinzxyz/snippets/main/lirikvid.js
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  promisify
} = require("util");
const {
  exec
} = require("child_process");
const axios = {
  async get(url, opts = {}) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(opts.params || {})) u.searchParams.set(k, v);
    const res = await fetch(u, {
      headers: opts.headers || {},
      signal: AbortSignal.timeout(opts.timeout || 30000)
    });
    let data = opts.responseType === "arraybuffer" ? Buffer.from(await res.arrayBuffer()) : await res.text();
    if (typeof data === "string" && String(res.headers.get("content-type") || "").includes("json")) {
      try {
        data = JSON.parse(data);
      } catch {}
    }
    if (!res.ok && !opts.validateStatus) throw new Error("HTTP " + res.status);
    return {
      data,
      status: res.status,
      headers: Object.fromEntries(res.headers)
    };
  },
  async post(url, body, opts = {}) {
    const res = await fetch(url, {
      method: "POST",
      headers: opts.headers || {},
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout || 30000)
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    if (!res.ok && !opts.validateStatus) throw new Error("HTTP " + res.status);
    return {
      data,
      status: res.status,
      headers: Object.fromEntries(res.headers)
    };
  }
};
const runExec = promisify(exec);
const YOUTUBE_ID_REGEX = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
let CACHE_DIR = path.join(process.cwd(), "database", "cache", "audio");
try {
  fs.mkdirSync(CACHE_DIR, {
    recursive: true
  });
} catch {
  CACHE_DIR = path.join(require("os").tmpdir(), "lirikvid-cache");
  try {
    fs.mkdirSync(CACHE_DIR, {
      recursive: true
    });
  } catch {}
}
const CACHE_MAX_FILES = 300;
const CACHE_MAX_BYTES = 800 * 1024 * 1024;
const CACHE_MAX_ITEM = 40 * 1024 * 1024;
const CACHE_MIN_ITEM = 10 * 1024;
const CACHE_ALIAS_TTL = 30 * 24 * 3600 * 1000;
const audioCache = (() => {
  const P = (...a) => path.join(CACHE_DIR, ...a);
  const safe = k => String(k || "").replace(/[^\w-]/g, "");
  const norm = q => String(q).toLowerCase().replace(/\s+/g, " ").trim();
  const aliasPath = (ns, q) => P(`q-${crypto.createHash("sha1").update(`${ns}|${norm(q)}`).digest("hex").slice(0, 24)}.json`);
  const readJson = async f => {
    try {
      return JSON.parse(await fs.promises.readFile(f, "utf8"));
    } catch {
      return null;
    }
  };
  const rm = (...files) => Promise.all(files.map(f => fs.promises.unlink(f).catch(() => null)));
  const rmKey = key => rm(P(`${key}.mp3`), P(`${key}.json`), P(`${key}.jpg`));
  async function get(key) {
    key = safe(key);
    if (!key) return null;
    const meta = await readJson(P(`${key}.json`));
    if (!meta) return null;
    try {
      const audio = await fs.promises.readFile(P(`${key}.mp3`));
      if (audio.length < CACHE_MIN_ITEM) throw new Error("cache rusak");
      const now = new Date();
      fs.promises.utimes(P(`${key}.mp3`), now, now).catch(() => null);
      const thumb = await fs.promises.readFile(P(`${key}.jpg`)).catch(() => null);
      return {
        key,
        meta,
        audio,
        thumb
      };
    } catch {
      await rmKey(key);
      return null;
    }
  }
  async function alias(ns, q, key) {
    key = safe(key);
    if (!key || !norm(q)) return;
    await fs.promises.writeFile(aliasPath(ns, q), JSON.stringify({
      key
    }));
  }
  async function findByQuery(ns, q) {
    if (!norm(q)) return null;
    const a = await readJson(aliasPath(ns, q));
    if (!a?.key) return null;
    const hit = await get(a.key);
    if (!hit) await rm(aliasPath(ns, q));
    return hit;
  }
  async function prune() {
    const names = await fs.promises.readdir(CACHE_DIR).catch(() => []);
    const now = Date.now();
    const items = [];
    for (const f of names) {
      const st = await fs.promises.stat(P(f)).catch(() => null);
      if (!st) continue;
      if (f.startsWith("q-")) {
        if (now - st.mtimeMs > CACHE_ALIAS_TTL) await rm(P(f));
        continue;
      }
      if (f.endsWith(".mp3")) {
        items.push({
          key: f.slice(0, -4),
          size: st.size,
          t: st.mtimeMs
        });
      }
    }
    items.sort((a, b) => a.t - b.t);
    let total = items.reduce((n, i) => n + i.size, 0);
    let count = items.length;
    for (const it of items) {
      if (count <= CACHE_MAX_FILES && total <= CACHE_MAX_BYTES) break;
      await rmKey(it.key);
      total -= it.size;
      count--;
    }
  }
  async function save({
    ns,
    key,
    meta,
    audio,
    thumb,
    queries = []
  }) {
    key = safe(key);
    if (!key || !Buffer.isBuffer(audio) || audio.length < CACHE_MIN_ITEM || audio.length > CACHE_MAX_ITEM) {
      return false;
    }
    const tmp = P(`${key}.mp3.tmp-${process.pid}-${Date.now()}`);
    await fs.promises.writeFile(tmp, audio);
    await fs.promises.rename(tmp, P(`${key}.mp3`));
    if (Buffer.isBuffer(thumb) && thumb.length > 1000) {
      await fs.promises.writeFile(P(`${key}.jpg`), thumb);
    }
    await fs.promises.writeFile(P(`${key}.json`), JSON.stringify(meta || {}));
    for (const q of queries) await alias(ns, q, key);
    await prune();
    return true;
  }
  return {
    get,
    alias,
    findByQuery,
    save
  };
})();
const ytKey = id => id ? `yt-${id}` : null;
function extractVideoId(url) {
  return String(url || "").match(YOUTUBE_ID_REGEX)?.[1] || null;
}
function formatNumber(num = 0) {
  if (num >= 1e9) return (num / 1e9).toFixed(1) + "B";
  if (num >= 1e6) return (num / 1e6).toFixed(1) + "M";
  if (num >= 1e3) return (num / 1e3).toFixed(1) + "K";
  return String(num);
}
async function toVnOpus(audioBuffer) {
  let tempDir = path.join(process.cwd(), "database", "tmp");
  try {
    fs.mkdirSync(tempDir, {
      recursive: true
    });
  } catch {
    tempDir = require("os").tmpdir();
  }
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, {
    recursive: true
  });
  const id = crypto.randomBytes(6).toString("hex");
  const inputPath = path.join(tempDir, `vn_in_${id}.mp3`);
  const outputPath = path.join(tempDir, `vn_out_${id}.ogg`);
  try {
    fs.writeFileSync(inputPath, audioBuffer);
    await runExec(`ffmpeg -y -i "${inputPath}" -vn -c:a libopus -b:a 64k -vbr on -compression_level 10 "${outputPath}"`, {
      timeout: 120000
    });
    const oggBuffer = fs.readFileSync(outputPath);
    if (!oggBuffer.length) throw new Error("Output OGG kosong");
    return {
      buffer: oggBuffer,
      mimetype: "audio/ogg; codecs=opus"
    };
  } catch {
    return {
      buffer: audioBuffer,
      mimetype: "audio/mpeg"
    };
  } finally {
    try {
      if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
    } catch {}
    try {
      if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    } catch {}
  }
}
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MIN_AUDIO_BYTES = 50 * 1024;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
function audioMagicOk(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  const head = buf.subarray(0, 4).toString("latin1");
  if (head === "ID3" || head === "OggS" || head === "RIFF") return true;
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return true;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return false;
}
function validateAudio(buf, {
  min = MIN_AUDIO_BYTES
} = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < min) throw new Error("audio kosong/terlalu kecil");
  if (buf.length > MAX_AUDIO_BYTES) throw new Error("audio kegedean (>25 MB)");
  if (!audioMagicOk(buf)) throw new Error("hasil download bukan audio");
  return buf;
}
async function withRetry(name, fn, attempts = 2) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < attempts - 1) await sleep(800 * (i + 1));
    }
  }
  throw new Error(`${name}: ${String(last?.message || last).slice(0, 140)}`);
}
function extractPageJson(html, markers) {
  for (const marker of markers) {
    let from = 0;
    while (true) {
      const i = html.indexOf(marker, from);
      if (i < 0) break;
      const start = html.indexOf("{", i + marker.length);
      if (start < 0) break;
      let depth = 0,
        inStr = false,
        esc = false,
        done = false;
      for (let j = start; j < html.length; j++) {
        const c = html[j];
        if (inStr) {
          if (esc) esc = false;else if (c === "\\") esc = true;else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;else if (c === "{") depth++;else if (c === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, j + 1));
            } catch {
              break;
            }
          }
        }
      }
      if (done) break;
      from = i + marker.length;
    }
  }
  return null;
}
function textOf(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.simpleText) return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map(r => r.text || "").join("");
  return "";
}
function parseDuration(ts) {
  const parts = String(ts || "").split(":").map(n => parseInt(n, 10));
  if (parts.some(n => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
async function searchYouTubeScrape(query) {
  const {
    data: html
  } = await axios.get("https://www.youtube.com/results", {
    family: 4,
    params: {
      search_query: query
    },
    timeout: 30000,
    headers: {
      "User-Agent": UA,
      "Accept-Language": "id-ID,id;q=0.9,en;q=0.8"
    }
  });
  const data = extractPageJson(String(html), ["var ytInitialData =", "ytInitialData ="]);
  const found = [];
  const seen = new Set();
  (function walk(node) {
    if (!node || typeof node !== "object" || found.length >= 20) return;
    const v = node.videoRenderer;
    if (v?.videoId && !seen.has(v.videoId)) {
      seen.add(v.videoId);
      const timestamp = (textOf(v.lengthText) || "-").replace(/\.(?=\d{2}\b)/g, ":");
      found.push({
        videoId: v.videoId,
        title: textOf(v.title) || query,
        author: textOf(v.ownerText) || textOf(v.longBylineText) || "-",
        timestamp,
        seconds: parseDuration(timestamp),
        views: parseInt(String(textOf(v.viewCountText)).replace(/[^\d]/g, ""), 10) || 0,
        ago: textOf(v.publishedTimeText) || "-",
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        thumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`
      });
    }
    for (const child of Object.values(node)) walk(child);
  })(data);
  if (found.length) return found.slice(0, 20);
  const ids = [...new Set([...String(html).matchAll(/"videoId":"([\w-]{11})"/g)].map(m => m[1]))].slice(0, 8);
  return ids.map(id => ({
    videoId: id,
    title: query,
    author: "-",
    timestamp: "-",
    seconds: 0,
    views: 0,
    ago: "-",
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
  }));
}
async function scrapeWatchPage(videoId) {
  const {
    data: html
  } = await axios.get("https://www.youtube.com/watch", {
    family: 4,
    params: {
      v: videoId
    },
    timeout: 30000,
    headers: {
      "User-Agent": UA,
      "Accept-Language": "en-US,en;q=0.9"
    }
  });
  const pr = extractPageJson(String(html), ["var ytInitialPlayerResponse =", "ytInitialPlayerResponse ="]);
  if (!pr) throw new Error("halaman watch tidak terbaca (mungkin YouTube minta verifikasi IP ini)");
  const status = pr.playabilityStatus?.status;
  if (status && status !== "OK" && status !== "LOGIN_REQUIRED") {
    throw new Error(`video tidak bisa diputar dari server ini (${status})`);
  }
  const d = pr.videoDetails || {};
  return {
    visitorData: String(html).match(/"visitorData":"([^"]+)"/)?.[1] || null,
    title: d.title || null,
    author: d.author || null,
    seconds: parseInt(d.lengthSeconds, 10) || 0,
    audioFormats: (pr.streamingData?.adaptiveFormats || []).filter(f => String(f.mimeType || "").startsWith("audio/")).map(f => ({
      itag: f.itag,
      mimeType: f.mimeType,
      bitrate: f.bitrate,
      contentLength: Number(f.contentLength) || null
    }))
  };
}
const PLAYER_CLIENTS = [{
  name: "3",
  version: "20.10.38",
  context: {
    clientName: "ANDROID",
    clientVersion: "20.10.38",
    androidSdkVersion: 30,
    osName: "Android",
    osVersion: "11",
    hl: "en",
    gl: "US"
  }
}, {
  name: "5",
  version: "20.10.4",
  context: {
    clientName: "IOS",
    clientVersion: "20.10.4",
    deviceModel: "iPhone16,2",
    osName: "iOS",
    osVersion: "18.3.2.22D82",
    hl: "en",
    gl: "US"
  }
}];
async function downloadStreamChunked(url, total) {
  const parts = [];
  let offset = 0;
  let knownTotal = total || null;
  while (knownTotal === null || offset < knownTotal) {
    const akhir = knownTotal === null ? offset + 512 * 1024 - 1 : Math.min(offset + 512 * 1024 - 1, knownTotal - 1);
    let buf = null;
    for (let attempt = 0; attempt < 2 && !buf; attempt++) {
      const res = await axios.get(url, {
        family: 4,
        timeout: 60000,
        responseType: "arraybuffer",
        validateStatus: () => true,
        headers: {
          "User-Agent": UA,
          Range: `bytes=${offset}-${akhir}`
        }
      });
      if (res.status === 200 && offset === 0) return validateAudio(Buffer.from(res.data));
      if (res.status !== 206) {
        if (attempt === 0) continue;
        throw new Error(`CDN YouTube menolak stream (HTTP ${res.status}), IP server mungkin dibatasi`);
      }
      const cocok = String(res.headers["content-range"] || "").match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (cocok) knownTotal = Number(cocok[3]);
      buf = Buffer.from(res.data);
      if (!buf.length) buf = null;
    }
    if (!buf) throw new Error("stream kosong");
    parts.push(buf);
    offset += buf.length;
    if (offset > MAX_AUDIO_BYTES) throw new Error("audio kegedean (>25 MB)");
    if (knownTotal === null && buf.length < 512 * 1024) break;
  }
  const audio = Buffer.concat(parts);
  if (knownTotal !== null && audio.length !== knownTotal) throw new Error("audio tidak terunduh utuh");
  return validateAudio(audio);
}
async function youtubeDirectAudio(video) {
  const watch = await scrapeWatchPage(video.videoId);
  if (watch.seconds > 900) throw new Error("lagu kepanjangan (>15 menit)");
  let lastErr = null;
  const clients = PLAYER_CLIENTS;
  for (const client of clients) {
    try {
      const {
        data: j
      } = await axios.post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        context: {
          client: {
            ...client.context,
            ...(watch.visitorData ? {
              visitorData: watch.visitorData
            } : {})
          }
        },
        videoId: video.videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: "HTML5_PREF_WANTS"
          }
        },
        contentCheckOk: true,
        racyCheckOk: true
      }, {
        family: 4,
        timeout: 30000,
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/json",
          "X-YouTube-Client-Name": client.name,
          "X-YouTube-Client-Version": client.version,
          ...(watch.visitorData ? {
            "X-Goog-Visitor-Id": watch.visitorData
          } : {}),
          Origin: "https://www.youtube.com"
        }
      });
      if (j?.playabilityStatus?.status && j.playabilityStatus.status !== "OK") {
        throw new Error(`YouTube menolak (${j.playabilityStatus.status})`);
      }
      const formats = (j?.streamingData?.adaptiveFormats || []).filter(f => String(f.mimeType || "").startsWith("audio/") && f.url).filter(f => !f.contentLength || Number(f.contentLength) <= MAX_AUDIO_BYTES).sort((a, b) => {
        const mp4 = f => String(f.mimeType).includes("mp4") ? 1 : 0;
        if (mp4(b) !== mp4(a)) return mp4(b) - mp4(a);
        return Math.min(Number(b.bitrate || 0), 192000) - Math.min(Number(a.bitrate || 0), 192000);
      });
      if (!formats.length) throw new Error("stream audio tidak tersedia dari YouTube");
      let fmtErr = null;
      for (const format of formats.slice(0, 3)) {
        try {
          const audio = await downloadStreamChunked(format.url, Number(format.contentLength) || null);
          return {
            audio,
            title: watch.title || j.videoDetails?.title,
            author: watch.author,
            provider: "scrape YouTube langsung"
          };
        } catch (e) {
          fmtErr = e;
          if (/HTTP 403/.test(e?.message || "")) break;
        }
      }
      throw fmtErr || new Error("semua format audio ditolak CDN YouTube");
    } catch (e) {
      lastErr = e;
      if (/HTTP 403/.test(e?.message || "")) break;
    }
  }
  throw lastErr || new Error("gagal mengambil audio dari YouTube");
}
async function getAudioBuffer(video) {
  return youtubeDirectAudio(video);
}
async function getThumb(video) {
  const urls = [video.videoId ? `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg` : null, video.thumbnail].filter(Boolean);
  for (const u of urls) {
    try {
      const res = await axios.get(u, {
        family: 4,
        responseType: "arraybuffer",
        timeout: 15000
      });
      const buf = Buffer.from(res.data);
      if (buf.length > 1000) return buf;
    } catch {}
  }
  return null;
}
const QUERY_STOPWORDS = new Set(["lagu", "music", "musik", "official", "audio", "video", "lirik", "lyrics", "lyric", "full", "bass", "viral", "tiktok", "terbaru", "download", "mp3", "hd", "hq", "yang", "dan", "the", "a", "an"]);
const JUNK_TITLE_WORDS = ["challenge", "gift", "unboxing", "reaction", "prank", "gameplay", "tutorial", "shorts", "karaoke", "instrumental", "sped up", "nightcore", "ringtone", "meme", "compilation funny"];
function titleTokens(s) {
  const str = String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const tokens = str.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  for (const m of str.matchAll(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g)) {
    const run = m[0];
    if (run.length === 1) tokens.push(run);
    for (let i = 0; i + 1 < run.length; i++) tokens.push(run.slice(i, i + 2));
  }
  return tokens;
}
function queryTokens(query) {
  const all = titleTokens(query);
  const meaningful = all.filter(t => !QUERY_STOPWORDS.has(t));
  return meaningful.length ? meaningful : all;
}
function relevance(query, video) {
  const wanted = [...new Set(queryTokens(query))];
  if (!wanted.length) return 1;
  const author = typeof video?.author === "string" ? video.author : video?.author?.name;
  const haystack = new Set([...titleTokens(video?.title), ...titleTokens(author)]);
  const matched = wanted.filter(t => haystack.has(t)).length;
  return matched / wanted.length;
}

const TRAD_TO_SIMP = { "麼": "么", "辭": "辞", "門": "门", "憶": "忆", "麼君": "么君", "鄧": "邓", "寓": "寓", "什麼": "什么", "這": "这", "裡": "里", "愛": "爱", "國": "国", "樂": "乐", "聲": "声", "聽": "听", "說": "说", "誰": "谁", "夢": "梦", "淚": "泪", "風": "风", "雲": "云", "龍": "龙", "鳳": "凤", "蘭": "兰", "華": "华", "葉": "叶", "櫻": "樱" };
function normalizeIdentity(s) {
  let out = String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  for (const [trad, simp] of Object.entries(TRAD_TO_SIMP)) out = out.split(trad).join(simp);
  return out.replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u0600-\u06ff\u0e00-\u0e7f\u0900-\u097f]+/g, "");
}
function artistAliases(name) {
  const raw = String(name || "");
  const parts = [raw.replace(/\([^)]*\)/g, " "), ...[...raw.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])];
  const out = [];
  for (const part of parts) {
    for (const piece of part.split(/\s*(?:;|,|\/|&|\bfeat\.?\b|\bft\.?\b|\bwith\b|\bx\b)\s*/i)) {
      const v = piece.trim();
      if (v.length >= 2) out.push(v);
    }
  }
  return [...new Set(out)];
}
function artistIdentityMatch(lyricArtist, audioTitle, audioAuthor) {
  const hay = normalizeIdentity(`${audioTitle || ""} ${audioAuthor || ""}`);
  if (!hay) return false;
  const hayTokens = new Set(titleTokens(`${audioTitle || ""} ${audioAuthor || ""}`));
  for (const alias of artistAliases(lyricArtist)) {
    const norm = normalizeIdentity(alias);
    if (norm.length < 2) continue;
    if (hay.includes(norm)) return true;
    const nonLatin = norm.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u0600-\u06ff\u0e00-\u0e7f\u0900-\u097f]/g) || [];
    if (nonLatin.length >= 2) {
      const chars = [...new Set(nonLatin)];
      const hit = chars.filter((c) => hay.includes(c)).length;
      if (hit >= 2 && hit / chars.length >= 0.6) return true;
      continue;
    }
    const toks = titleTokens(alias);
    if (toks.length && toks.filter((t) => hayTokens.has(t)).length / toks.length >= 0.5) return true;
  }
  return false;
}
const VERSION_MARKERS = ["remix", "dj版", "dj 版", "合唱", "伴奏", "节奏版", "降速版", "加速版", "翻唱", "slowed", "sped up", "nightcore", "mashup", "karaoke", "instrumental", "cover", "bootleg", "rearrangement", "tribute"];
function hasVersionMarker(title, query) {
  const name = String(title || "").toLowerCase();
  const q = String(query || "").toLowerCase();
  return VERSION_MARKERS.some((w) => name.includes(w) && !q.includes(w));
}

function scriptVariants(s) {
  const raw = String(s || "").trim();
  if (!raw) return [];
  let simp = raw;
  for (const [trad, simple] of Object.entries(TRAD_TO_SIMP)) simp = simp.split(trad).join(simple);
  const simpToTrad = {};
  for (const [trad, simple] of Object.entries(TRAD_TO_SIMP)) {
    if (trad.length === 1 && simple.length === 1 && trad !== simple && !simpToTrad[simple]) simpToTrad[simple] = trad;
  }
  const trad = [...simp].map((c) => simpToTrad[c] || c).join("");
  return [...new Set([raw, simp, trad].filter(Boolean))];
}
function soundCloudQueriesForLyric(lir, initialQuery) {
  const track = String(lir?.trackName || "").trim();
  const artist = String(lir?.artistName || "").trim();
  const aliases = artistAliases(artist);
  const out = [];
  const add = (q) => { const v = String(q || "").replace(/\s+/g, " ").trim(); if (v && !out.includes(v)) out.push(v); };
  for (const t of scriptVariants(track)) for (const a of scriptVariants(artist)) add(`${t} ${a}`);
  for (const a of scriptVariants(artist)) for (const t of scriptVariants(track)) add(`${a} ${t}`);
  for (const t of scriptVariants(track)) add(t);
  for (const a of [...scriptVariants(artist), ...aliases.flatMap((x) => scriptVariants(x))]) add(a);
  for (const alias of aliases) for (const t of scriptVariants(track)) add(`${t} ${alias}`);
  add(initialQuery);
  return out;
}

function scoreVideo(query, video, index, wantLong) {
  const rel = relevance(query, video);
  let score = rel * 100 - index * 1.5;
  const title = String(video?.title || "").toLowerCase();
  const wanted = new Set(queryTokens(query));
  for (const junk of JUNK_TITLE_WORDS) {
    if (title.includes(junk) && ![...wanted].some(t => junk.includes(t))) {
      score -= 25;
    }
  }
  if (/\b(official audio|official music video|official video|audio only)\b/.test(title)) {
    score += 6;
  }
  const seconds = Number(video?.seconds) || 0;
  if (wantLong) {
    if (seconds >= 600) score += 8;else if (seconds > 0 && seconds < 120) score -= 15;
  } else if (seconds >= 60 && seconds <= 600) {
    score += 8;
  } else if (seconds > 900) {
    score -= 20;
  } else if (seconds > 0 && seconds < 45) {
    score -= 20;
  }
  score += Math.min(5, Math.log10((Number(video?.views) || 0) + 1));
  return score;
}
function pickVideos(query, videos, limit = 3) {
  const wantLong = /\b(dj|mix|mixtape|full album|nonstop)\b/i.test(query);
  return [...videos].map((video, index) => ({
    video,
    score: scoreVideo(query, video, index, wantLong)
  })).sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.video);
}
function pickVideo(query, videos) {
  return pickVideos(query, videos, 1)[0];
}
function buildCaption(info) {
  return `🎵 *NOW PLAYING*\n\n` + `📌 *Judul:* ${info.title}\n` + `👤 *Channel:* ${info.author || "-"}\n` + `⏱️ *Durasi:* ${info.timestamp || "-"}\n` + `👀 *Views:* ${formatNumber(info.views)}\n` + `📅 *Upload:* ${info.ago || "-"}\n\n` + `🔗 *YouTube:* ${info.url}`;
}
async function fetchYouTube(query, deps = {}) {
  const cache = deps.audioCache || audioCache;
  const linkedId = extractVideoId(query);
  let hit = linkedId ? null : await cache.findByQuery("yt", query);
  if (hit && queryTokens(query).length >= 1 && relevance(query, hit.meta) < 0.34) hit = null;
  if (hit) {
    const info = {
      source: "youtube",
      ...hit.meta
    };
    return {
      info,
      audio: hit.audio,
      thumb: hit.thumb,
      caption: buildCaption(info)
    };
  }
  let candidates;
  if (linkedId) {
    candidates = [{
      videoId: linkedId,
      title: query,
      author: "-",
      timestamp: "-",
      url: `https://www.youtube.com/watch?v=${linkedId}`,
      thumbnail: `https://i.ytimg.com/vi/${linkedId}/hqdefault.jpg`
    }];
  } else {
    const searchFn = deps.searchYouTubeScrape || searchYouTubeScrape;
    const queries = [...new Set([query, query + " audio"])];
    const byId = new Map();
    for (const q of queries) {
      try {
        for (const v of await searchFn(q)) if (v.videoId && !byId.has(v.videoId)) byId.set(v.videoId, v);
      } catch {}
      if (byId.size >= 16) break;
    }
    const videos = [...byId.values()];
    if (!videos.length) throw new Error("Lagu/video tidak ditemukan");
    candidates = pickVideos(query, videos, 3);
  }
  let lastError;
  for (const video of candidates) {
    const info = {
      source: "youtube",
      videoId: video.videoId,
      title: video.title,
      author: video.author?.name || video.author || "-",
      timestamp: video.timestamp || "-",
      views: video.views || 0,
      ago: video.ago || "-",
      url: video.url || `https://www.youtube.com/watch?v=${video.videoId}`,
      thumbnail: video.thumbnail
    };
    const key = ytKey(info.videoId);
    const cached = key ? await cache.get(key) : null;
    if (cached) {
      cache.alias("yt", query, key).catch(() => null);
      const hitInfo = {
        source: "youtube",
        ...cached.meta
      };
      return {
        info: hitInfo,
        audio: cached.audio,
        thumb: cached.thumb,
        caption: buildCaption(hitInfo)
      };
    }
    try {
      const [result, thumb] = await Promise.all([(deps.getAudioBuffer || getAudioBuffer)(video), (deps.getThumb || getThumb)(video)]);
      if (key) {
        cache.save({
          ns: "yt",
          key,
          meta: info,
          audio: result.audio,
          thumb,
          queries: [query]
        }).catch(e => console.error("[PLAY CACHE]", e.message));
      }
      return {
        info,
        audio: result.audio,
        thumb,
        caption: buildCaption(info),
        provider: result.provider
      };
    } catch (e) {
      console.error("[PLAY kandidat]", video.videoId, e?.message || e);
      lastError = e;
    }
  }
  throw lastError || new Error("Gagal mengambil audio.");
}
let scClientIdCache = null;
async function soundCloudClientId() {
  if (scClientIdCache) return scClientIdCache;
  const {
    data: html
  } = await axios.get("https://soundcloud.com/", {
    timeout: 30000,
    headers: {
      "User-Agent": UA
    }
  });
  const scripts = [...String(html).matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map(m => m[0]).reverse();
  for (const src of scripts) {
    try {
      const {
        data: js
      } = await axios.get(src, {
        timeout: 30000,
        headers: {
          "User-Agent": UA
        }
      });
      const m = String(js).match(/client_id:"([a-zA-Z0-9]{32})"/);
      if (m) {
        scClientIdCache = m[1];
        return m[1];
      }
    } catch {}
  }
  throw new Error("client SoundCloud tidak ketemu");
}
async function fetchCanonical(query) {
  try {
    const res = await fetch("https://itunes.apple.com/search?media=music&entity=song&limit=10&term=" + encodeURIComponent(query), {
      headers: {
        "User-Agent": UA
      }
    });
    if (!res.ok) return null;
    const j = await res.json();
    const items = (j.results || []).filter(i => i.trackName && i.artistName).map(i => ({
      i,
      score: relevance(query, {
        title: i.trackName,
        author: i.artistName
      }) * 100 - (/acoustic|live|remix|cover|karaoke|instrumental/i.test(`${i.trackName} ${i.collectionName || ""}`) ? 30 : 0)
    })).sort((a, b) => b.score - a.score);
    if (!items.length || items[0].score < 50) return null;
    const i = items[0].i;
    return {
      title: i.trackName,
      artist: i.artistName,
      duration: Number(i.trackTimeMillis) > 0 ? Number(i.trackTimeMillis) / 1000 : 0
    };
  } catch {
    return null;
  }
}
async function fetchSoundCloudCandidates(query, limit = 4, opts = {}) {
  let cid = await soundCloudClientId();
  const searches = [...new Set([query, ...(Array.isArray(opts.queries) ? opts.queries : [])].map((x) => String(x || "").replace(/\s+/g, " ").trim()).filter(Boolean))];
  const byId = new Map();
  const searchOnce = async (q2) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data: j2 } = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
          timeout: 30000,
          headers: { "User-Agent": UA },
          params: { q: q2, client_id: cid, limit: 50 }
        });
        const collection = Array.isArray(j2?.collection) ? j2.collection : [];
        console.error(`[LIRIKVID] SoundCloud q="${q2}" hasil=${collection.length}${attempt ? " (retry)" : ""}`);
        if (collection.length || attempt) return collection;
      } catch (e) {
        console.error(`[LIRIKVID] SoundCloud q="${q2}" gagal${attempt ? " (retry)" : ""}:`, e?.message || e);
        if (attempt) return [];
        scClientIdCache = null;
        cid = await soundCloudClientId().catch(() => cid);
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    return [];
  };
  for (const q2 of searches) {
    for (const t of await searchOnce(q2)) {
      const prev = byId.get(t.id);
      if (!prev) byId.set(t.id, { t, hits: 1 });
      else prev.hits++;
    }
  }
  const j = { collection: [...byId.values()].map((x) => x.t) };
  const hitsById = new Map([...byId.entries()].map(([id, x]) => [id, x.hits]));
  console.error(`[LIRIKVID] SoundCloud gabungan unik=${j.collection.length} dari ${searches.length} query`);

  const q = String(query || "").toLowerCase();
  const junk = ["remix", "slowed", "reverb", "sped up", "nightcore", "karaoke", "instrumental", "backing track", "cover", "live", "acoustic", "dj ", "breakbeat", "funkot", "koplo", "keroncong", "guitar", "acapella", "edit audio", "looped", "chip", "pitched", "demo", "music video", "official video", "rearrangement", "mashup", "tribute", "dj版", "合唱", "伴奏", "节奏版", "降速版", "加速版", "翻唱"];
  const cands = (j.collection || []).filter(t => t.duration >= 60000 && t.duration <= 900000).map(t => {
    const plain = (t.media?.transcodings || []).filter(x => x.format?.protocol === "hls" || x.format?.protocol === "progressive");
    let score = relevance(query, { title: t.title, author: "" }) * 70 + relevance(query, { title: t.title, author: t.user?.username }) * 30 + relevance(query, { title: "", author: t.user?.username }) * 10;
    const name = `${t.title || ""} ${t.user?.username || ""}`.toLowerCase();
    for (const w of junk) if (name.includes(w) && !q.includes(w)) score -= 35;
      const sameArtist = opts.artist ? artistIdentityMatch(opts.artist, t.title, t.user?.username || "") : false;
      if (sameArtist) score += 120;
      if (opts.track && normalizeIdentity(t.title).includes(normalizeIdentity(opts.track))) score += 60;
      if (opts.artist && hasVersionMarker(t.title, query)) score -= 80;
      score += Math.min(15, ((hitsById.get(t.id) || 1) - 1) * 5);
      if (opts.duration) score -= Math.min(90, Math.abs((t.duration || 0) / 1000 - opts.duration) * 2);
    return { t, plain, score, sameArtist };
  }).filter((c) => c.plain.length && (c.score >= 40 || (c.sameArtist && c.score >= 20)))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(32, Math.max(limit * 4, 16)));
  console.error(`[LIRIKVID] SoundCloud kandidat pool=${cands.length} limit=${limit}: ` + cands.slice(0, 12).map((c) => `"${c.t.title || ""}" - ${c.t.user?.username || ""} (${Math.round((c.t.duration || 0) / 1000)}dtk, skor=${Math.round(c.score)}${c.sameArtist ? ", seartis" : ""})`).join(" | "));
  const results = [];
  let lastErr = null;
  for (const {
    t,
    plain,
    score
  } of cands) {
    if (results.length >= limit) break;
    try {
      const tr = plain.find(x => x.format.protocol === "progressive") || plain.find(x => x.quality === "sq" && String(x.format.mime_type).includes("mp4")) || plain.find(x => String(x.format.mime_type).includes("mp4")) || plain[0];
      const sep = tr.url.includes("?") ? "&" : "?";
      const {
        data: resolved
      } = await axios.get(`${tr.url}${sep}client_id=${cid}`, {
        timeout: 30000,
        headers: {
          "User-Agent": UA
        }
      });
      if (!resolved?.url) throw new Error("stream SoundCloud tidak tersedia");
      let audio;
      if (tr.format.protocol === "progressive") {
        const {
          data
        } = await axios.get(resolved.url, {
          timeout: 120000,
          responseType: "arraybuffer",
          headers: {
            "User-Agent": UA
          }
        });
        audio = validateAudio(Buffer.from(data));
      } else {
        const {
          data: m3u
        } = await axios.get(resolved.url, {
          timeout: 30000,
          headers: {
            "User-Agent": UA
          }
        });
        const lines = String(m3u).split(/\r?\n/);
        const segs = [];
        for (const line of lines) {
          const map = line.match(/#EXT-X-MAP:URI="([^"]+)"/);
          if (map) segs.push(new URL(map[1], resolved.url).href);else if (line && !line.startsWith("#")) segs.push(new URL(line.trim(), resolved.url).href);
        }
        if (!segs.length) throw new Error("segmen HLS kosong");
        const parts = [];
        for (const seg of segs) {
          const {
            data
          } = await axios.get(seg, {
            timeout: 60000,
            responseType: "arraybuffer",
            headers: {
              "User-Agent": UA
            }
          });
          parts.push(Buffer.from(data));
          if (parts.reduce((a, b) => a + b.length, 0) > MAX_AUDIO_BYTES) {
            throw new Error("audio kegedean (>25 MB)");
          }
        }
        audio = validateAudio(Buffer.concat(parts));
      }
      const secs = Math.round(t.duration / 1000);
      const info = {
        source: "soundcloud",
        title: t.title,
        author: t.user?.username || "-",
        channel: t.user?.username || "-",
        timestamp: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`,
        views: t.playback_count || 0,
        ago: "-",
        url: t.permalink_url || "",
        thumbnail: t.artwork_url ? t.artwork_url.replace("-large", "-t500x500") : null
      };
      let thumb = null;
      if (info.thumbnail) {
        const tRes = await fetch(info.thumbnail).catch(() => null);
        if (tRes?.ok) thumb = Buffer.from(await tRes.arrayBuffer());
      }
      results.push({
        info,
        audio,
        thumb,
        caption: buildCaption(info),
        provider: "SoundCloud publik",
        score
      });
    } catch (e) { lastErr = e; console.error("[LIRIKVID] SoundCloud kandidat gagal unduh:", t.title, "-", t.user?.username || "", "alasan:", e?.message || e); }
  }
  if (!results.length) throw lastErr || new Error("SoundCloud tidak punya versi full yang cocok");
  return results;
}
async function fetchPreviewFallback(query) {
  const res = await fetch("https://itunes.apple.com/search?media=music&entity=song&limit=10&term=" + encodeURIComponent(query), {
    headers: {
      "User-Agent": UA
    }
  });
  if (!res.ok) throw new Error("preview tidak tersedia");
  const j = await res.json();
  const q = String(query || "").toLowerCase();
  const items = (j.results || []).filter(item => item.previewUrl).map(item => {
    let score = relevance(query, {
      title: item.trackName,
      author: item.artistName
    }) * 100;
    const name = `${item.trackName || ""} ${item.collectionName || ""}`.toLowerCase();
    for (const junk of ["acoustic", "live", "remix", "cover", "karaoke", "instrumental", "sped up", "nightcore"]) {
      if (name.includes(junk) && !q.includes(junk)) score -= 30;
    }
    return {
      item,
      score
    };
  }).sort((a, b) => b.score - a.score).map(o => o.item);
  for (const item of items) {
    try {
      const a = await fetch(item.previewUrl, {
        headers: {
          "User-Agent": UA
        }
      });
      if (!a.ok) continue;
      const audio = Buffer.from(await a.arrayBuffer());
      validateAudio(audio, {
        min: 50 * 1024
      });
      let thumb = null;
      const art = String(item.artworkUrl100 || "").replace("100x100", "600x600");
      if (art) {
        const t = await fetch(art).catch(() => null);
        if (t?.ok) thumb = Buffer.from(await t.arrayBuffer());
      }
      const info = {
        source: "preview",
        title: item.trackName || query,
        author: item.artistName || "-",
        channel: item.artistName || "-",
        timestamp: "0:30",
        views: 0,
        ago: "-",
        url: item.trackViewUrl || "",
        thumbnail: art || null,
        fullDuration: Number(item.trackTimeMillis) > 0 ? Number(item.trackTimeMillis) / 1000 : 0
      };
      return {
        info,
        audio,
        thumb,
        caption: buildCaption(info),
        provider: "preview publik",
        preview: true
      };
    } catch {}
  }
  throw new Error("preview tidak tersedia");
}
async function fetchSoundCloud(query) {
  return (await fetchSoundCloudCandidates(query, 1))[0];
}
async function fetchPlayCandidates(query, deps = {}) {
  query = String(query || "").trim();
  try {
    return [await fetchYouTube(query, deps)];
  } catch (e) {
    console.error("[PLAY YouTube gagal, coba SoundCloud]", e?.message || e);
  }
  try {
    return await fetchSoundCloudCandidates(query, 8);
  } catch (e) {
    console.error("[PLAY fallback preview]", e?.message || e);
  }
  return [await fetchPreviewFallback(query)];
}
async function fetchPlay(query, deps = {}) {
  query = String(query || "").trim();
  try {
    return await fetchYouTube(query, deps);
  } catch (e) {
    console.error("[PLAY YouTube gagal, coba SoundCloud]", e?.message || e);
    try {
      return await fetchSoundCloud(query);
    } catch (e2) {
      console.error("[PLAY fallback preview]", e2?.message || e2);
    }
    try {
      return await fetchPreviewFallback(query);
    } catch {
      throw new Error("Lagunya lagi nggak bisa diambil. Coba judul + nama artisnya ya.");
    }
  }
}
const os = require("os");
const {
  execFile
} = require("child_process");
function run(cmd, args, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024
    }, (e, stdout, stderr) => {
      if (e) reject(new Error(String(stderr || e.message).slice(-800)));else resolve(stdout);
    });
  });
}
function parseLrc(lrc) {
  let offsetMs = 0;
  const entries = [];
  for (const raw of String(lrc || "").split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) {
      offsetMs = Number(off[1]) || 0;
      continue;
    }
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    for (const m of stamps) {
      entries.push({
        t: Number(m[1]) * 60 + Number(m[2]),
        text
      });
    }
  }
  entries.sort((a, b) => a.t - b.t);
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text) continue;
    const nextT = i + 1 < entries.length ? entries[i + 1].t : e.t + 5;
    lines.push({
      t: Math.max(0, e.t - offsetMs / 1000),
      end: Math.max(0, nextT - offsetMs / 1000),
      text: e.text
    });
  }
  return lines;
}
function cleanTitle(title) {
  return String(title || "").replace(/\[[^\]]*\]|\([^)]*(official|video|audio|lyrics?|mv|hd)[^)]*\)/gi, " ").replace(/\s+/g, " ").trim();
}
const minedTitleCache = new Map();
function stripDiacritics(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}
function titleParts(s) {
  const out = [];
  const str = String(s || "");
  for (const m of str.matchAll(/[《【「]([^》】」]{2,60})[》】」]/g)) out.push(m[1].trim());
  for (const m of str.matchAll(/\(([^)]{2,60})\)/g)) out.push(m[1].trim());
  for (const p of str.split(/\s*[×✕|/]\s*|\s+-\s+/)) if (p.trim().length >= 3) out.push(p.trim());
  return out;
}
function isSpecificTry(q) {
  const cjk = String(q).match(/[぀-ヿ㐀-鿿가-힯]/g);
  return (cjk && cjk.length >= 3) || titleTokens(q).length >= 3;
}
const NON_LATIN_RUN = /[぀-ヿ㐀-鿿가-힯؀-ۿ฀-๿ऀ-ॿ][぀-ヿ㐀-鿿가-힯؀-ۿ฀-๿ऀ-ॿ·・\s]{1,40}/g;
function nonLatinRuns(text) {
  const out = [];
  for (const p of titleParts(text)) {
    const clean = p.replace(/[^\p{L}\p{N}\s·・-]/gu, " ").replace(/\s+/g, " ").trim();
    const letters = clean.match(/\p{L}/gu) || [];
    const nonLatin = clean.match(/[぀-ヿ㐀-鿿가-힯؀-ۿ฀-๿ऀ-ॿ]/g) || [];
    if (letters.length && nonLatin.length / letters.length >= 0.6) out.push(clean);
  }
  for (const m of String(text || "").matchAll(NON_LATIN_RUN)) out.push(m[0].trim());
  return out.filter(v => v.length >= 2 && v.length <= 60);
}
const scTitleCache = new Map();
async function searchSoundCloudTitles(query) {
  const key = String(query || "").toLowerCase().trim();
  if (!key) return [];
  if (scTitleCache.has(key)) return scTitleCache.get(key);
  let out = [];
  try {
    const cid = await soundCloudClientId();
    const { data } = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
      timeout: 30000,
      headers: { "User-Agent": UA },
      params: { q: query, client_id: cid, limit: 50 }
    });
    out = (Array.isArray(data?.collection) ? data.collection : []).map(t => ({
      title: t.title || "",
      author: t.user?.username || "",
      duration: (Number(t.duration) || 0) / 1000
    })).filter(t => t.title);
  } catch {}
  scTitleCache.set(key, out);
  return out;
}
function queryFragments(query) {
  const toks = queryTokens(query);
  const out = [];
  const add = q => { const v = String(q || "").trim(); if (v && !out.includes(v)) out.push(v); };
  add(query);
  if (toks.length >= 2) add(toks.slice(-2).join(" "));
  if (toks.length >= 3) add(toks.slice(0, 2).join(" "));
  if (toks.length >= 3) add(toks.filter((_, i) => i !== 0).join(" "));
  if (toks.length >= 3) add(toks.filter((_, i) => i !== toks.length - 1).join(" "));
  return out;
}
async function searchLrclibRaw(q) {
  try {
    const res = await fetch("https://lrclib.net/api/search?q=" + encodeURIComponent(q), {
      headers: { "User-Agent": "lirikvid" },
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) return [];
    const list = await res.json().catch(() => []);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
async function webSearchTexts(query) {
  try {
    const res = await fetch("https://www.bing.com/search?q=" + encodeURIComponent(`"${query}" song lyrics`), {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    for (const m of html.matchAll(/<(?:h2|p)[^>]*>([\s\S]*?)<\/(?:h2|p)>/gi)) {
      const t = m[1].replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
      if (t.length >= 4) out.push(t);
    }
    return out.slice(0, 30);
  } catch {
    return [];
  }
}
async function mineOriginalTitles(query, clean) {
  const key = String(query || "").toLowerCase().trim();
  if (minedTitleCache.has(key)) return minedTitleCache.get(key);
  const found = [];
  const freq = new Map();
  const add = (t, w = 1) => {
    const v = String(t || "").trim();
    if (v.length < 2 || v.length > 60) return;
    const k = v.toLowerCase();
    if (!freq.has(k)) found.push(v);
    freq.set(k, (freq.get(k) || 0) + w);
  };
  for (const q of [...new Set([query, clean].filter(Boolean))]) {
    try {
      const videos = await searchYouTubeScrape(q);
      for (const v of videos.slice(0, 12)) for (const run of nonLatinRuns(v.title)) add(run, 2);
    } catch {}
  }
  for (const q of queryFragments(query)) {
    for (const t of await searchSoundCloudTitles(q)) {
      for (const run of nonLatinRuns(t.title)) add(run, 2);
      for (const run of nonLatinRuns(t.author)) add(run, 1);
    }
    if (found.length) break;
  }
  const score = v => (freq.get(v.toLowerCase()) || 0) + Math.min(6, v.length);
  const out = [...found].sort((a, b) => score(b) - score(a)).slice(0, 8);
  minedTitleCache.set(key, out);
  return out;
}
async function discoverOriginalLyric(query, candidateInfos = []) {
  const sources = [];
  for (const info of candidateInfos || []) sources.push({ text: `${info?.title || ""} ${info?.author || info?.channel || ""}`, weight: 3 });
  for (const q of queryFragments(query)) {
    for (const t of await searchSoundCloudTitles(q)) sources.push({ text: `${t.title} ${t.author}`, weight: 2 });
  }
  for (const q of queryFragments(query).slice(1)) {
    for (const x of (await searchLrclibRaw(q)).slice(0, 10)) sources.push({ text: `${x.trackName || ""} ${x.artistName || ""}`, weight: 1 });
  }
  for (const t of await webSearchTexts(query)) sources.push({ text: t, weight: 1 });
  const freq = new Map();
  const cooccur = new Map();
  for (const { text, weight } of sources) {
    const runs = [...new Set(nonLatinRuns(text).map(v => v.trim()).filter(v => v.length >= 2))];
    for (const run of runs) {
      freq.set(run, (freq.get(run) || 0) + weight);
      if (!cooccur.has(run)) cooccur.set(run, new Set());
      for (const other of runs) if (other !== run) cooccur.get(run).add(other);
    }
  }
  const mined = [...freq.keys()].sort((a, b) => ((freq.get(b) || 0) + Math.min(6, b.length)) - ((freq.get(a) || 0) + Math.min(6, a.length))).slice(0, 10);
  console.error(`[LIRIKVID] gali judul asli (YouTube tidak dipakai): sumber=${sources.length} kandidat=${mined.join(" | ") || "-"}`);
  let best = null;
  for (const term of mined) {
    const list = await searchLrclibRaw(term);
    const variants = new Map();
    for (const x of list) {
      if (!x.syncedLyrics || !(Number(x.duration) >= 60) || Number(x.duration) > 900) continue;
      const gk = `${x.trackName || ""}|${x.artistName || ""}`.toLowerCase();
      if (!variants.has(gk)) variants.set(gk, []);
      variants.get(gk).push(Number(x.duration));
    }
    for (const x of list) {
      if (!x.syncedLyrics || !(Number(x.duration) >= 60) || Number(x.duration) > 900) continue;
      const lines = parseLrc(x.syncedLyrics);
      if (lines.length < 4) continue;
      const trackNorm = normalizeIdentity(x.trackName);
      const artistNorm = normalizeIdentity(x.artistName);
      const termNorm = normalizeIdentity(term);
      let score = 0;
      if (trackNorm === termNorm) score += 50;
      else if (trackNorm.includes(termNorm)) score += 30;
      if (artistNorm.includes(termNorm)) score += 40;
      for (const other of cooccur.get(term) || []) {
        const otherNorm = normalizeIdentity(other);
        if (otherNorm.length >= 2 && (trackNorm.includes(otherNorm) || artistNorm.includes(otherNorm))) score += 50;
      }
      if (score < 50) continue;
      const ds = (variants.get(`${x.trackName || ""}|${x.artistName || ""}`.toLowerCase()) || []).sort((a, b) => a - b);
      const median = ds.length ? ds[Math.floor(ds.length / 2)] : Number(x.duration);
      score -= Math.min(20, Math.abs(Number(x.duration) - median));
      if (!best || score > best.score) best = { x, lines, score };
    }
  }
  if (!best) {
    console.error("[LIRIKVID] gali judul asli: tidak ketemu lirik sinkron yang cocok");
    return null;
  }
  console.error(`[LIRIKVID] gali judul asli ketemu: lirik="${best.x.trackName || ""}" - ${best.x.artistName || ""} (${Math.round(Number(best.x.duration) || 0)}dtk, skor=${Math.round(best.score)})`);
  return {
    lines: best.lines,
    trackName: best.x.trackName,
    artistName: best.x.artistName,
    synced: true,
    duration: Number(best.x.duration) || 0,
    durationDiff: null
  };
}
async function fetchLyrics(query, title, opts = {}) {
  const artist = String(opts.artist || "").trim();
  const audioDuration = Number(opts.audioDuration) || 0;
  const clean = cleanTitle(title);
  const baseTries = [artist && clean ? `${artist} ${clean}` : "", clean, artist ? `${query} ${artist}` : "", query, ...titleParts(clean), ...titleParts(query)];
  const tries = [...new Set(baseTries.flatMap(t => t ? [t, stripDiacritics(t)] : []).filter(Boolean))];
  const byId = new Map();
  const searchLrclib = async q => {
    const res = await fetch("https://lrclib.net/api/search?q=" + encodeURIComponent(q), {
      headers: {
        "User-Agent": "lirikvid"
      }
    }).catch(() => null);
    if (!res || !res.ok) return;
    const list = await res.json().catch(() => []);
    for (const x of Array.isArray(list) ? list : []) {
      const key = x.id ?? `${x.trackName}|${x.artistName}|${x.duration}`;
      const prev = byId.get(key);
      if (!prev) byId.set(key, {
        x,
        specific: isSpecificTry(q)
      });else if (isSpecificTry(q)) prev.specific = true;
    }
  };
  const hasCloseSynced = () => [...byId.values()].some(({x}) => x.syncedLyrics && audioDuration > 40 && Number(x.duration) >= 30 && Math.abs(Number(x.duration) - audioDuration) <= 8);
  for (const q of tries) {
    await searchLrclib(q);
    if (hasCloseSynced()) break;
  }
  if (!hasCloseSynced() && audioDuration > 40) {
    for (const mined of await mineOriginalTitles(query, clean)) {
      await searchLrclib(mined);
      if (hasCloseSynced()) break;
    }
  }
  const wanted = `${query} ${clean} ${artist}`;
  const q = String(query || "").toLowerCase();
  const medianByTrack = new Map();
  const groups = new Map();
  for (const {x} of byId.values()) {
    if (!x.syncedLyrics || !(Number(x.duration) >= 30)) continue;
    const gk = `${x.trackName || ""}|${x.artistName || ""}`.toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, "");
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(Number(x.duration));
  }
  for (const [gk, ds] of groups) {
    if (ds.length < 3) continue;
    const sorted = [...ds].sort((a, b) => a - b);
    medianByTrack.set(gk, sorted[Math.floor(sorted.length / 2)]);
  }
  let best = null;
  for (const {x, specific} of byId.values()) {
    const synced = Boolean(x.syncedLyrics);
    if (!synced) continue;
    if (audioDuration > 40 && Number(x.duration) >= 30 && Math.abs(Number(x.duration) - audioDuration) > 8) continue;
    const rel = relevance(wanted, {
      title: x.trackName,
      author: x.artistName
    });
    let score = rel * 100 + (synced ? 35 : 0);
    const candDur = Number(x.duration) || 0;
    let durationDiff = null;
    if (audioDuration > 40) {
      if (candDur >= 30) {
        durationDiff = Math.abs(candDur - audioDuration);
        score += durationDiff <= 3 ? 45 : durationDiff <= 8 ? 32 : durationDiff <= 15 ? 12 : durationDiff <= 30 ? -25 : -70 - Math.min(30, (durationDiff - 30) / 4);
      } else {
        score -= 10;
      }
    }
    const median = medianByTrack.get(`${x.trackName || ""}|${x.artistName || ""}`.toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, ""));
    if (median && candDur >= 30 && rel < 0.5) score -= Math.min(60, Math.abs(candDur - median) * 4);
    const name = `${x.trackName || ""} ${x.albumName || ""}`.toLowerCase();
    for (const junk of ["acoustic", "live", "remix", "cover", "karaoke", "instrumental"]) {
      if (name.includes(junk) && !q.includes(junk) && !String(title || "").toLowerCase().includes(junk)) score -= 20;
    }
    if (!best || score > best.score) best = {
      x,
      score,
      rel,
      synced,
      durationDiff,
      specific
    };
  }
  const closeEnough = best && best.synced && best.specific && best.durationDiff !== null && (best.durationDiff <= 3 || (best.durationDiff <= 8 && best.rel >= 0.25));
  if (!best || (best.rel < 0.5 && !closeEnough)) {
    throw new Error("Liriknya nggak ketemu. Coba judul + nama artisnya ya.");
  }
  const {
    x
  } = best;
  if (best.synced) {
    const lines = parseLrc(x.syncedLyrics);
    if (lines.length >= 4) {
      return {
        lines,
        trackName: x.trackName,
        artistName: x.artistName,
        synced: true,
        duration: Number(x.duration) || 0,
        durationDiff: best.durationDiff
      };
    }
  }
  const raw = String(x.plainLyrics || "").split(/\r?\n/).map(t => t.trim()).filter(Boolean).slice(0, 80);
  if (raw.length >= 4) {
    const dur = Number(x.duration) || raw.length * 4;
    const step = Math.max(2, dur / raw.length);
    const lines = raw.map((text, i) => ({
      t: i * step,
      end: (i + 1) * step,
      text
    }));
    return {
      lines,
      trackName: x.trackName,
      artistName: x.artistName,
      synced: false,
      duration: Number(x.duration) || 0,
      durationDiff: best.durationDiff
    };
  }
  throw new Error("Liriknya nggak ketemu. Coba judul + nama artisnya ya.");
}
const FONT_DEFS = [
  ["cjk", "NotoSansCJKsc-Regular.otf", "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf"],
  ["cjkBold", "NotoSansCJKsc-Bold.otf", "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Bold.otf"],
  ["sans", "NotoSans-Regular.ttf", "https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf"],
  ["sansBold", "NotoSans-Bold.ttf", "https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Bold.ttf"],
  ["arabic", "NotoNaskhArabic-Regular.ttf", "https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoNaskhArabic/NotoNaskhArabic-Regular.ttf"],
  ["thai", "NotoSansThai-Regular.ttf", "https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoSansThai/NotoSansThai-Regular.ttf"],
  ["devanagari", "NotoSansDevanagari-Regular.ttf", "https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoSansDevanagari/NotoSansDevanagari-Regular.ttf"]
];
let ACTIVE_FONTS = null;
let fontsPromise = null;
async function ensureFonts() {
  if (ACTIVE_FONTS) return ACTIVE_FONTS;
  if (fontsPromise) return fontsPromise;
  fontsPromise = (async () => {
    const dir = path.join(CACHE_DIR, "fonts");
    const out = { dir };
    try { fs.mkdirSync(dir, { recursive: true }); } catch { return null; }
    await Promise.all(FONT_DEFS.map(async ([key, name, url]) => {
      const file = path.join(dir, name);
      try {
        if (fs.existsSync(file) && fs.statSync(file).size > 20000) { out[key] = file; return; }
        const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
        if (!res.ok) return;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 20000) return;
        const tmp = file + ".part";
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, file);
        out[key] = file;
      } catch {}
    }));
    if (!out.cjk && !out.sans) return null;
    ACTIVE_FONTS = out;
    return out;
  })();
  try { return await fontsPromise; } finally { fontsPromise = null; }
}
function scriptKind(text) {
  const t = String(text || "");
  if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u1100-\u11ff]/.test(t)) return "cjk";
  if (/[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/.test(t)) return "arabic";
  if (/[\u0e00-\u0e7f]/.test(t)) return "thai";
  if (/[\u0900-\u097f]/.test(t)) return "devanagari";
  return "sans";
}
function assFontName(text, fonts) {
  if (!fonts) return "DejaVu Sans";
  const kind = scriptKind(text);
  if (kind === "cjk" && fonts.cjk) return "Noto Sans CJK SC";
  if (kind === "arabic" && fonts.arabic) return "Noto Naskh Arabic";
  if (kind === "thai" && fonts.thai) return "Noto Sans Thai";
  if (kind === "devanagari" && fonts.devanagari) return "Noto Sans Devanagari";
  if (fonts.sans) return "Noto Sans";
  return "DejaVu Sans";
}
function assTime(sec) {
  sec = Math.max(0, sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec % 3600 / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}
function assEscape(text) {
  return String(text).replace(/[{}\\]/g, " ").replace(/\s+/g, " ").trim();
}
function wrapRows(text, maxChars) {
  const words = assEscape(text).split(" ").filter(Boolean);
  const rows = [];
  let cur = "";
  for (const w of words) {
    if (w.length > maxChars) {
      if (cur) rows.push(cur);
      for (let i = 0; i < w.length; i += maxChars) rows.push(w.slice(i, i + maxChars));
      cur = "";
    } else if ((cur + " " + w).trim().length > maxChars && cur) {
      rows.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) rows.push(cur);
  return rows;
}
function lyricBlock(text) {
  const sizes = [{
    fs: 46,
    maxChars: 20
  }, {
    fs: 42,
    maxChars: 22
  }, {
    fs: 38,
    maxChars: 24
  }, {
    fs: 34,
    maxChars: 27
  }, {
    fs: 30,
    maxChars: 30
  }];
  for (const opt of sizes) {
    const rows = wrapRows(text, opt.maxChars);
    if (rows.length * opt.fs * 1.18 <= 188) {
      return {
        text: rows.join("\\N"),
        fs: opt.fs
      };
    }
  }
  const rows = wrapRows(text, 30);
  return {
    text: rows.join("\\N"),
    fs: 28
  };
}
function buildAss(lines, duration, waveFrames = [], fonts = null) {
  const fontName = assFontName(lines.map(l => l.text).join(" "), fonts);
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Lirik,${fontName},46,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Titik,${fontName},26,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Wave,${fontName},10,&H14FFFFFF,&H14FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const shown = lines.filter(l => l.t < duration);
  const events = [];
  const ikonMusik = (start, end) => {
    if (end - start < 0.8) return;
    for (let t0 = start; t0 < end; t0 += 1.2) {
      const t1 = Math.min(t0 + 1.2, end);
      for (let i = 0; i < 3; i++) {
        const x = 88 + i * 30;
        const a = i * 200,
          b = a + 400;
        events.push(`Dialogue: 0,${assTime(t0)},${assTime(t1)},Titik,,0,0,0,,{\\pos(${x},448)\\alpha&H66&\\t(${a},${b},\\alpha&H00&)\\t(${b},${b + 400},\\alpha&H66&)}●`);
      }
    }
  };
  if (!shown.length) ikonMusik(0, duration);else if (shown[0].t > 1.5) ikonMusik(0, shown[0].t);
  for (let i = 0; i < shown.length; i++) {
    const l = shown[i];
    let end = Math.min(l.end, duration);
    if (end - l.t > 9) end = l.t + 7;
    {
      const b = lyricBlock(l.text);
      events.push(`Dialogue: 0,${assTime(l.t)},${assTime(end)},Lirik,,0,0,0,,{\\move(88,480,88,448,0,520)\\fs${b.fs}\\fscx97\\fscy97\\t(0,520,\\fscx100\\fscy100)\\fad(380,280)}${b.text}`);
    }
    const next = shown[i + 1];
    if (next && next.t - end > 2) ikonMusik(end, next.t);else if (!next && duration - end > 2) ikonMusik(end, duration);
  }
  const waveFps = 15;
  for (let f = 0; f < waveFrames.length; f++) {
    const t0 = f / waveFps;
    if (t0 >= duration) break;
    const t1 = Math.min(t0 + 1 / waveFps, duration);
    let d = "";
    const bars = waveFrames[f];
    for (let i = 0; i < bars.length; i++) {
      const x = i * 8;
      const h = Math.max(3, Math.round(bars[i] * 30));
      d += `m ${x} 0 l ${x} ${-h + 3} b ${x} ${-h} ${x + 5} ${-h} ${x + 5} ${-h + 3} l ${x + 5} 0 `;
    }
    events.push(`Dialogue: 1,${assTime(t0)},${assTime(t1)},Wave,,0,0,0,,{\\pos(489,848)\\p1}${d}{\\p0}`);
  }
  return head + events.join("\n") + "\n";
}
function fitText(text, maxChars) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > maxChars ? t.slice(0, maxChars - 1).trimEnd() + "…" : t;
}
function fontFile(bold, text) {
  const f = ACTIVE_FONTS;
  if (f) {
    const kind = scriptKind(text);
    if (kind === "cjk" && (bold ? f.cjkBold : f.cjk)) return bold ? f.cjkBold : f.cjk;
    if (kind !== "sans" && f[kind]) return f[kind];
    if (bold ? f.sansBold : f.sans) return bold ? f.sansBold : f.sans;
    if (f.cjk) return f.cjk;
  }
  const cands = bold ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"] : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"];
  return cands.find(p => fs.existsSync(p)) || null;
}
function drawText(text, x, y, size, bold, color = "white") {
  const f = fontFile(bold, text);
  const esc = String(text || "").replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%");
  return `drawtext=${f ? `fontfile='${f}':` : ""}text='${esc}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}`;
}
async function probeAudioDuration(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-probe-"));
  try {
    const file = path.join(dir, "audio.bin");
    fs.writeFileSync(file, buffer);
    return await audioDuration(file);
  } catch {
    return 0;
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}
async function audioDuration(file) {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], 30000);
  return Number(out.trim()) || 0;
}
function runBuffer(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      encoding: "buffer"
    }, (e, stdout, stderr) => {
      if (e) reject(new Error(String(stderr || e.message).slice(-400)));else resolve(stdout);
    });
  });
}
async function analyzeWaveBars(audioPath, duration) {
  const SR = 16000,
    WIN = 1024,
    FPS = 15,
    BARS = 18;
  const pcm = await runBuffer("ffmpeg", ["-v", "error", "-i", audioPath, "-t", String(duration), "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"]);
  const total = Math.floor(pcm.length / 2);
  if (total < WIN) return [];
  const samples = new Float32Array(total);
  let sumSq = 0;
  for (let i = 0; i < total; i++) {
    const v = pcm.readInt16LE(i * 2) / 32768;
    samples[i] = v;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / total) || 1e-4;
  const hann = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1));
  const bands = [];
  for (let b = 0; b < BARS; b++) {
    const freq = 70 * Math.pow(6000 / 70, b / (BARS - 1));
    const w = 2 * Math.PI * freq / SR;
    bands.push({
      coeff: 2 * Math.cos(w),
      cos: Math.cos(w),
      sin: Math.sin(w)
    });
  }
  const frames = Math.max(1, Math.floor(duration * FPS));
  const rawDb = [];
  for (let f = 0; f < frames; f++) {
    const center = Math.floor((f + 0.5) / FPS * SR);
    const start = Math.min(Math.max(center - WIN / 2, 0), Math.max(total - WIN, 0));
    const row = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const {
        coeff,
        cos,
        sin
      } = bands[b];
      let s1 = 0,
        s2 = 0;
      for (let i = 0; i < WIN; i++) {
        const s0 = samples[start + i] * hann[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = Math.max(s1 * s1 + s2 * s2 - coeff * s1 * s2, 0);
      const amp = 2 * Math.sqrt(power) / (WIN * 0.5);
      row[b] = 20 * Math.log10(amp / rms + 1e-6);
    }
    rawDb.push(row);
  }
  const all = [];
  for (const row of rawDb) for (const v of row) all.push(v);
  all.sort((a, b) => a - b);
  const globalPeakDb = all[Math.floor(all.length * 0.95)] ?? 0;
  const peakDb = new Float32Array(BARS);
  for (let b = 0; b < BARS; b++) {
    const col = rawDb.map(row => row[b]).sort((a, c) => a - c);
    const bandPeak = col[Math.floor(col.length * 0.95)] ?? globalPeakDb;
    peakDb[b] = Math.max(bandPeak, globalPeakDb - 18);
  }
  let prev = new Float32Array(BARS);
  const out = [];
  for (const row of rawDb) {
    const level = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      level[b] = Math.min(1, Math.max(0, (row[b] - (peakDb[b] - 28)) / 28));
      level[b] = Math.pow(level[b], 1.15);
    }
    const spatial = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const l = level[Math.max(b - 1, 0)],
        r = level[Math.min(b + 1, BARS - 1)];
      spatial[b] = 0.25 * l + 0.5 * level[b] + 0.25 * r;
    }
    const smooth = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const target = spatial[b];
      const k = target > prev[b] ? 0.45 : 0.14;
      let v = prev[b] + (target - prev[b]) * k;
      v = Math.min(prev[b] + 0.22, Math.max(prev[b] - 0.08, v));
      smooth[b] = Math.min(1, Math.max(0, v));
    }
    prev = smooth;
    out.push(smooth);
  }
  return out;
}
function makeVinylPam(file) {
  const S = 256,
    C = 128,
    R = 124;
  const head = `P7\nWIDTH ${S}\nHEIGHT ${S}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`;
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x - C + 0.5,
        dy = y - C + 0.5;
      const r = Math.hypot(dx, dy);
      const i = (y * S + x) * 4;
      if (r > R) continue;
      const ang = Math.atan2(dy, dx);
      let v = 16 + 7 * Math.sin(r * 1.35);
      const shine = Math.pow(Math.max(0, Math.cos(ang - 0.75)), 6) + Math.pow(Math.max(0, Math.cos(ang - 0.75 - Math.PI)), 6);
      v += shine * 34 * Math.min(1, Math.max(0, (r - 46) / 30));
      if (r > R - 3) v = 92;else if (r >= 42 && r <= 46) v = 150;else if (r < 42) v = 28;
      const a = r > R - 1.5 ? Math.round(255 * (R - r + 0.5)) : 255;
      px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
      px[i + 3] = Math.max(0, Math.min(255, a));
    }
  }
  fs.writeFileSync(file, Buffer.concat([Buffer.from(head, "ascii"), px]));
}
async function detectLeadingSilence(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-sil-"));
  try {
    const file = path.join(dir, "audio.bin");
    fs.writeFileSync(file, buffer);
    const pcm = await runBuffer("ffmpeg", ["-v", "error", "-i", file, "-t", "15", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], 60000);
    const win = 800;
    const total = Math.floor(pcm.length / 2);
    let quiet = 0;
    for (let start = 0; start + win <= total; start += win) {
      let sum = 0;
      for (let i = 0; i < win; i++) {
        const v = pcm.readInt16LE((start + i) * 2) / 32768;
        sum += v * v;
      }
      const db = 10 * Math.log10(sum / win + 1e-12);
      if (db < -45) {
        quiet = start + win;
        continue;
      }
      break;
    }
    const secs = quiet / 16000;
    return secs >= 0.4 && secs <= 10 ? secs : 0;
  } catch {
    return 0;
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}
const NON_LATIN_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u0600-\u06ff\u0750-\u077f\u0e00-\u0e7f\u0900-\u097f]/g;
const LATIN_RE = /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/g;
function isMostlyNonLatin(lines) {
  const text = (lines || []).map(l => l.text || "").join(" ");
  const nonLatin = (text.match(NON_LATIN_RE) || []).length;
  const latin = (text.match(LATIN_RE) || []).length;
  return nonLatin >= 10 && nonLatin > latin;
}
async function romanizeChunk(texts) {
  const q = texts.join("\n");
  const res = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=rm&q=" + encodeURIComponent(q), {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error("romanize " + res.status);
  const j = await res.json();
  const seg = Array.isArray(j?.[0]) ? j[0] : [];
  const out = seg.length ? String(seg[seg.length - 1]?.[3] || "") : "";
  return out.split("\n").map(s => s.trim());
}
async function romanizeLinesIfNeeded(lines) {
  if (!Array.isArray(lines) || !lines.length || !isMostlyNonLatin(lines)) return lines;
  const out = lines.map(l => ({ ...l }));
  for (let i = 0; i < out.length; i += 10) {
    const chunk = out.slice(i, i + 10);
    try {
      const translated = await romanizeChunk(chunk.map(l => l.text));
      if (translated.length === chunk.length && translated.every(t => t && (t.match(NON_LATIN_RE) || []).length <= (t.match(LATIN_RE) || []).length)) {
        chunk.forEach((l, k) => { l.text = translated[k]; });
        continue;
      }
      for (const l of chunk) {
        try {
          const single = await romanizeChunk([l.text]);
          if (single[0] && (single[0].match(NON_LATIN_RE) || []).length <= (single[0].match(LATIN_RE) || []).length) l.text = single[0];
        } catch {}
      }
    } catch {}
  }
  return out;
}
async function renderLirikVideo({
  title,
  artist,
  cover,
  audio,
  lines,
  maxSeconds = 0,
  synced = true,
  preview = false
}) {
  if (!audio?.length) throw new Error("Audionya kosong.");
  if (!lines?.length) throw new Error("Liriknya kosong.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-"));
  try {
    const audioPath = path.join(dir, "audio.bin");
    const coverPath = path.join(dir, "cover.jpg");
    const assPath = path.join(dir, "lirik.ass");
    const outPath = path.join(dir, "out.mp4");
    fs.writeFileSync(audioPath, audio);
    if (cover?.length) fs.writeFileSync(coverPath, cover);else await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x223344:s=600x600", "-frames:v", "1", coverPath], 30000);
    let duration = await audioDuration(audioPath);
    if (!duration) duration = lines[lines.length - 1].end + 2;
    if (maxSeconds > 0) duration = Math.min(duration, maxSeconds);
    duration = Math.min(duration, 420);
    let displayLines = lines;
    if (preview) {
      displayLines = [];
    } else if (!synced) {
      const start = duration * 0.04;
      const step = Math.max(2, duration * 0.9 / Math.max(1, lines.length));
      displayLines = lines.map((l, i) => ({
        text: l.text,
        t: start + i * step,
        end: start + (i + 1) * step
      }));
    }
    if (displayLines.length) displayLines = await romanizeLinesIfNeeded(displayLines).catch(() => displayLines);
    const fonts = await ensureFonts().catch(() => null);
    const waveFrames = await analyzeWaveBars(audioPath, duration).catch(() => []);
    fs.writeFileSync(assPath, buildAss(displayLines, duration, waveFrames, fonts));
    let displayTitle = cleanTitle(title);
    const artistPrefix = String(artist || "").split(",")[0].trim();
    if (artistPrefix && displayTitle.toLowerCase().startsWith(artistPrefix.toLowerCase())) {
      displayTitle = displayTitle.slice(artistPrefix.length).replace(/^\s*[-–—:]\s*/, "");
    }
    const shortTitle = fitText(displayTitle, 20) || "Lagu";
    const shortArtist = fitText(artist || "-", 24);
    const bgPath = path.join(dir, "bg.png");
    const vinylPamPath = path.join(dir, "vinyl.pam");
    const vinylPath = path.join(dir, "vinyl.png");
    const cardAlpha = "if(lte(pow(max(abs(X-312)-266,0),2)+pow(max(abs(Y-240)-194,0),2),2116)," + "if(gt(pow(max(abs(X-312)-266,0),2)+pow(max(abs(Y-240)-194,0),2),1936),150,118),0)";
    const coverAlpha = "if(lte(pow(max(abs(X-52)-38,0),2)+pow(max(abs(Y-52)-38,0),2),196),255,0)";
    const labelAlpha = "if(lte(pow(X-42,2)+pow(Y-42,2),1764),255,0)";
    const bgFilter = ["[0:v]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,gblur=sigma=22,scale=720:1280,eq=brightness=-0.06:saturation=1.45,drawbox=x=0:y=0:w=720:h=1280:color=black@0.22:t=fill,vignette=angle=PI/5[bg]", "color=c=black:s=624x480,format=rgba," + `geq=r='18':g='18':b='22':a='${cardAlpha}'[cardmask]`, "[bg][cardmask]overlay=x=48:y=400[cardbg]", `[cardbg]drawbox=x=88:y=680:w=544:h=2:color=white@0.22:t=fill,` + `${drawText(shortTitle, 272, 724, 28, true)},` + `${drawText(shortArtist, 272, 764, 24, false, "white@0.82")}[out]`].join(";");
    await run("ffmpeg", ["-y", "-v", "error", "-i", coverPath, "-filter_complex", bgFilter, "-map", "[out]", "-frames:v", "1", bgPath], 60000);
    makeVinylPam(vinylPamPath);
    const vinylFilter = ["[1:v]scale=84:84:force_original_aspect_ratio=increase,crop=84:84,format=rgba," + `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${labelAlpha}'[label]`, "[0:v][label]overlay=x=86:y=86,format=rgba," + "geq=r='if(lte(hypot(X-128,Y-128),8),12,r(X,Y))'" + ":g='if(lte(hypot(X-128,Y-128),8),12,g(X,Y))'" + ":b='if(lte(hypot(X-128,Y-128),8),14,b(X,Y))'" + ":a='alpha(X,Y)'[out]"].join(";");
    await run("ffmpeg", ["-y", "-v", "error", "-i", vinylPamPath, "-i", coverPath, "-filter_complex", vinylFilter, "-map", "[out]", "-frames:v", "1", vinylPath], 60000);
    const assEsc = assPath.replace(/\\/g, "/").replace(/:/g, "\\:");
    const finalFilter = ["[2:v]scale=104:104,format=rgba,rotate='2*PI*t/3.6':ow=104:oh=104:c=none[vinyl]", "[0:v][vinyl]overlay=x=150:y=712[tmp1]", "[3:v]scale=104:104:force_original_aspect_ratio=increase,crop=104:104,format=rgba," + `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${coverAlpha}'[cover]`, "[tmp1][cover]overlay=x=88:y=712[tmp2]", `[tmp2]ass='${assEsc}'${fonts?.dir ? `:fontsdir='${fonts.dir.replace(/\\/g, "/").replace(/:/g, "\\:")}'` : ""}[outv]`].join(";");
    await run("ffmpeg", ["-y", "-v", "error", "-loop", "1", "-framerate", "30", "-i", bgPath, "-i", audioPath, "-loop", "1", "-framerate", "30", "-i", vinylPath, "-loop", "1", "-framerate", "30", "-i", coverPath, "-filter_complex", finalFilter, "-map", "[outv]", "-map", "1:a", "-t", String(duration), "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "60", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", outPath]);
    return {
      buffer: fs.readFileSync(outPath),
      duration
    };
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}
async function runLirikvid(ctx = {}) {
  const conn = ctx.conn || ctx.sock || ctx.client || ctx.bot;
  const m = ctx.m || ctx.msg || ctx.message || {};
  let text = String(ctx.text ?? ctx.q ?? (Array.isArray(ctx.args) ? ctx.args.join(" ") : "") ?? "").trim();
  if (!text) {
    const bodyText = String(m.text || m.body || m.message?.conversation || m.message?.extendedTextMessage?.text || "");
    text = bodyText.replace(/^[.!/#]?\s*lirikvid\b/i, "").trim();
  }
  const prefix = ctx.prefix || ctx.usedPrefix;
  const command = ctx.command || "lirikvid";
  const Reply = typeof ctx.Reply === "function" ? ctx.Reply : typeof m.reply === "function" ? async t => {
    try {
      return await m.reply(t);
    } catch {
      return conn.sendMessage(m.chat || m.key?.remoteJid, {
        text: String(t)
      }, {
        quoted: m
      });
    }
  } : undefined;
  const reaction = ctx.reaction;
  const qloc = ctx.qloc;
  if (!conn || !(m.chat || m.key?.remoteJid || ctx.chatId || ctx.jid)) throw new Error("lirikvid: conn/chat tidak ditemukan di handler base ini.");
  if (!m.chat) m.chat = ctx.chatId || ctx.jid || m.key?.remoteJid;
  const chatId = m.chat || m.key?.remoteJid;
  const activePrefix = prefix || (Array.isArray(global.prefix) ? global.prefix[0] : global.prefix) || ".";
  const quoteTarget = qloc || m;
  const react = async emoji => {
    try {
      if (typeof reaction === "function") return await reaction(chatId, emoji);
      await conn.sendMessage(chatId, {
        react: {
          text: emoji,
          key: m.key
        }
      });
    } catch {}
  };
  const replySafe = async msg => {
    if (typeof Reply === "function") return Reply(msg);
    return conn.sendMessage(chatId, {
      text: String(msg)
    }, {
      quoted: m
    });
  };
  const query = String(text || "").trim();
  if (!query) return replySafe(`Contoh:\n${activePrefix + command} dear god avenged sevenfold`);
  await react("🕐");
  try {
    let chosen = null;
      let crossLangLyric = null;
      const seenAudio = new Set();
      const seenInfos = [];
      const tryCandidates = async (candidates, lyricQuery) => {
        for (let ci = 0; ci < candidates.length; ci++) {
          const cand = candidates[ci];
          const audioKey = `${cand.info.title || ""}|${cand.info.author || cand.info.channel || ""}`.toLowerCase();
          if (seenAudio.has(audioKey)) { console.error("[LIRIKVID] kandidat dilewati (duplikat):", cand.info.title, "-", cand.info.author || cand.info.channel || ""); continue; }
          seenAudio.add(audioKey);
          seenInfos.push(cand.info);
          const dur = await probeAudioDuration(cand.audio);
          console.error(`[LIRIKVID] kandidat audio: "${cand.info.title || ""}" - ${cand.info.author || cand.info.channel || ""} sumber=${cand.info.source || "?"} durasi=${Math.round(dur)}dtk${cand.preview ? " preview" : ""}`);
          try {
            const lir = await fetchLyrics(lyricQuery, cand.info.title, {
              artist: cand.info.author || cand.info.channel || "",
              audioDuration: cand.preview ? (cand.info.fullDuration || 0) : dur,
            });
            const crossLang = isMostlyNonLatin(lir.lines);
            const sameArtist = artistIdentityMatch(lir.artistName, cand.info.title, cand.info.author || cand.info.channel || "");
            if (crossLang && !crossLangLyric) crossLangLyric = lir;
            if (crossLang && !sameArtist) {
              console.error(`[LIRIKVID] pasangan ditolak (artis beda): audio="${cand.info.title || ""}" - ${cand.info.author || cand.info.channel || ""} (${Math.round(dur)}dtk) vs lirik="${lir.trackName || ""}" - ${lir.artistName || ""} (${Math.round(lir.duration || 0)}dtk, selisih=${Math.round(lir.durationDiff || 0)}dtk)`);
              continue;
            }
            const artistTokens = titleTokens(lir.artistName);
            const hay = new Set(titleTokens(`${cand.info.title} ${cand.info.author || ""}`));
            const tokenMatch = artistTokens.length ? artistTokens.filter((x) => hay.has(x)).length / artistTokens.length : 0;
            const artistMatch = sameArtist ? 1 : tokenMatch;
            const exactAuthor = normalizeIdentity(cand.info.author || cand.info.channel || "") === normalizeIdentity(lir.artistName);
            const exactTitle = normalizeIdentity(cleanTitle(cand.info.title)) === normalizeIdentity(lir.trackName);
            const pairScore = artistMatch * 60 - (lir.durationDiff || 0) * 4 + (cand.score || 0) * 0.2 + (candidates.length - ci) * 3 + (exactAuthor ? 25 : 0) + (exactTitle ? 15 : 0) - (crossLang && hasVersionMarker(cand.info.title, query) ? 80 : 0);
            if (!chosen || pairScore > chosen.pairScore) chosen = { ...cand, lirik: lir, pairScore, audioDuration: dur };
            console.error(`[LIRIKVID] pasangan diterima: audio="${cand.info.title || ""}" - ${cand.info.author || cand.info.channel || ""} (${Math.round(dur)}dtk) lirik="${lir.trackName || ""}" - ${lir.artistName || ""} (${Math.round(lir.duration || 0)}dtk, selisih=${Math.round(lir.durationDiff || 0)}dtk, skor=${Math.round(pairScore)})`);
            if (sameArtist && !cand.preview && (lir.durationDiff || 0) <= 1.5 && !hasVersionMarker(cand.info.title, query)) break;
          } catch (e) { console.error("[LIRIKVID] kandidat ditolak (lirik tidak cocok/ketemu):", cand.info.title, "-", cand.info.author || cand.info.channel || "", "alasan:", e?.message || e); }
        }
      };
      await tryCandidates(await fetchPlayCandidates(query), query);
      if ((!chosen || chosen.pairScore < 0) && !crossLangLyric) {
        try { crossLangLyric = await discoverOriginalLyric(query, seenInfos); } catch (e) { console.error("[LIRIKVID gali judul asli gagal]", e?.message || e); }
      }
      if ((!chosen || chosen.pairScore < 0) && crossLangLyric) {
        const originalQuery = `${crossLangLyric.trackName || ""} ${crossLangLyric.artistName || ""}`.trim();
        if (originalQuery && originalQuery.toLowerCase() !== query.toLowerCase()) {
          let extra = [];
          try { extra = await fetchPlayCandidates(originalQuery); } catch (e) { console.error("[LIRIKVID cari audio artis asli]", e?.message || e); }
          if (extra.length) await tryCandidates(extra, originalQuery);
          if (!chosen || chosen.pairScore < 0) {
            const scQueries = soundCloudQueriesForLyric(crossLangLyric, query);
            console.error("[LIRIKVID] cari SoundCloud multi-query:", scQueries.join(" | "));
            try { await tryCandidates(await fetchSoundCloudCandidates(originalQuery, 8, { queries: scQueries, artist: crossLangLyric.artistName, track: crossLangLyric.trackName, duration: crossLangLyric.duration }), originalQuery); }
            catch (e) { console.error("[LIRIKVID cari audio artis asli SoundCloud]", e?.message || e); }
          }
        }
      }
      if (!chosen) throw new Error("Lirik sinkron yang cocok sama audionya nggak ketemu. Coba judul + nama artisnya ya.");
    let {
      info,
      audio,
      thumb,
      preview
    } = chosen;
    const lirik = chosen.lirik;
    if (!thumb && info.thumbnail) {
      thumb = await fetch(info.thumbnail).then(async r => r.ok ? Buffer.from(await r.arrayBuffer()) : null).catch(() => null);
    }
    if (!preview && lirik.synced) {
      const silence = await detectLeadingSilence(audio);
        const firstLineAt = lirik.lines[0]?.t || 0;
        const signedDiff = (chosen.audioDuration || 0) - (lirik.duration || 0);
        if (silence > 0 && (firstLineAt < 10 || signedDiff >= silence - 0.5)) {
          lirik.lines = lirik.lines.map((l) => ({ ...l, t: l.t + silence, end: l.end + silence }));
          console.error(`[LIRIKVID] hening awal ${silence.toFixed(2)} dtk, lirik digeser`);
        }
    }
    const {
      buffer
    } = await renderLirikVideo({
      title: info.title || lirik.trackName,
      artist: info.author || info.channel || lirik.artistName,
      cover: thumb,
      audio,
      lines: lirik.lines,
      synced: lirik.synced,
      preview: Boolean(preview)
    });
    await conn.sendMessage(chatId, {
      video: buffer,
      mimetype: "video/mp4",
      caption: `🎵 *${info.title || lirik.trackName}* — ${info.author || info.channel || lirik.artistName}` + (preview ? "\n_(preview 30 detik, lagu full lagi nggak bisa diambil)_" : "")
    }, {
      quoted: quoteTarget
    });
    await react("✅");
  } catch (e) {
    console.error("[LIRIKVID]", e);
    await react("❌");
    return replySafe(`❌ *LIRIKVID GAGAL*\n\n${e?.message || "Gagal membuat video lirik."}`);
  }
}
async function handler(m, opts = {}) {
  return runLirikvid({
    ...opts,
    m,
    conn: opts.conn || opts.sock || this
  });
}
handler.command = ["lirikvid"];
handler.help = ["lirikvid <judul lagu>"];
handler.tags = ["downloader"];
handler.run = ctx => runLirikvid(ctx || {});
handler.handler = handler;
handler.runCase = (conn, m, text) => runLirikvid({
  conn,
  m,
  text
});
handler._renderLirikVideo = renderLirikVideo;
handler._fetchLyrics = fetchLyrics;
handler._discoverOriginalLyric = discoverOriginalLyric;
handler._fetchPlay = fetchPlay;
handler._fetchPlayCandidates = fetchPlayCandidates;
handler._fetchSoundCloudCandidates = fetchSoundCloudCandidates;
handler._detectLeadingSilence = detectLeadingSilence;
handler._buildAss = buildAss;
handler._parseLrc = parseLrc;
handler._romanizeLines = romanizeLinesIfNeeded;
handler._probeAudioDuration = probeAudioDuration;
handler._artistIdentityMatch = artistIdentityMatch;
handler._soundCloudQueriesForLyric = soundCloudQueriesForLyric;
handler._titleTokens = titleTokens;
module.exports = handler;
