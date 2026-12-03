import { randomUUID } from "node:crypto";
import {
  allEntries,
  apiJson,
  guardarImagem,
  pool,
  readFields,
  writeAllowed,
} from "../dados.js";
import { safeSlug } from "../modelo.js";

const RE_YT_ID = /^[A-Za-z0-9_-]{11}$/;
const RE_SP_ID = /^[A-Za-z0-9]{22}$/;

export function extrairYoutubeId(valor) {
  const texto = String(valor || "").trim();
  if (!texto) return "";
  if (RE_YT_ID.test(texto)) return texto;
  try {
    const u = new URL(texto);
    if (
      !["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(
        u.hostname,
      )
    )
      return "";
    let id = u.searchParams.get("v") || "";
    if (!id) {
      const partes = u.pathname.split("/").filter(Boolean);
      if (u.hostname === "youtu.be") id = partes[0] || "";
      else if (["shorts", "embed", "live", "v"].includes(partes[0]))
        id = partes[1] || "";
    }
    return RE_YT_ID.test(id) ? id : "";
  } catch {
    return "";
  }
}

export function extrairSpotifyId(valor) {
  const texto = String(valor || "").trim();
  if (!texto) return "";
  if (RE_SP_ID.test(texto)) return texto;
  try {
    const u = new URL(texto);
    if (u.hostname !== "open.spotify.com") return "";
    const id = u.pathname.match(/\/episode\/([A-Za-z0-9]{22})/)?.[1] || "";
    return RE_SP_ID.test(id) ? id : "";
  } catch {
    return "";
  }
}

export function formatarDuracaoIso(iso) {
  const m = String(iso || "").match(
    /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i,
  );
  if (!m) return "";
  const horas = Number(m[1] || 0);
  const minutos = Number(m[2] || 0) + horas * 60;
  const segundos = Number(m[3] || 0);
  if (!minutos && !segundos) return "";
  return `${minutos}:${String(segundos).padStart(2, "0")}`;
}

export function formatarDuracaoSegundos(segundosTotais) {
  const total = Number(segundosTotais);
  if (!Number.isFinite(total) || total <= 0) return "";
  const minutos = Math.floor(total / 60);
  const segundos = Math.floor(total % 60);
  return `${minutos}:${String(segundos).padStart(2, "0")}`;
}

export function formatarDescricao(texto) {
  const limpo = String(texto || "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!limpo) return { summary: "", body: "" };
  let paragrafos = limpo
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, " ").trim())
    .filter(Boolean);
  if (paragrafos.length === 1 && limpo.includes("\n")) {
    paragrafos = limpo
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);
  }
  const body = paragrafos.join("\n\n").slice(0, 12000);
  const resumoBruto = paragrafos.slice(0, 2).join("\n\n");
  const summary =
    resumoBruto.length > 600
      ? resumoBruto.slice(0, 597).trimEnd() + "…"
      : resumoBruto;
  return { summary, body };
}

function extrairObjetoJson(texto, marcador) {
  const idx = texto.indexOf(marcador);
  if (idx < 0) return null;
  const inicio = texto.indexOf("{", idx + marcador.length);
  if (inicio < 0) return null;
  let profundidade = 0;
  let emString = false;
  let escape = false;
  for (let i = inicio; i < texto.length; i++) {
    const ch = texto[i];
    if (emString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') emString = false;
      continue;
    }
    if (ch === '"') emString = true;
    else if (ch === "{") profundidade++;
    else if (ch === "}") {
      profundidade--;
      if (profundidade === 0) {
        try {
          return JSON.parse(texto.slice(inicio, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

const YOUTUBE_HEADERS = {
  "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
  Cookie: "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb",
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

async function consultarPaginaYoutube(videoId) {
  try {
    const resp = await fetch(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=pt`,
      {
        headers: YOUTUBE_HEADERS,
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!resp.ok) return null;
    const html = await resp.text();
    const player =
      extrairObjetoJson(html, "var ytInitialPlayerResponse =") ||
      extrairObjetoJson(html, "ytInitialPlayerResponse =");
    if (!player) return null;
    const vd = player.videoDetails || {};
    const mf = player.microformat?.playerMicroformatRenderer || {};
    return {
      title: vd.title ? String(vd.title).trim() : "",
      description: vd.shortDescription ? String(vd.shortDescription) : "",
      duration: formatarDuracaoSegundos(vd.lengthSeconds),
      date: String(mf.publishDate || mf.uploadDate || "").slice(0, 10),
      keywords: Array.isArray(vd.keywords)
        ? vd.keywords.slice(0, 6).join(", ")
        : "",
    };
  } catch {
    return null;
  }
}

async function baixarESalvarImagem(url) {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return "";
    const contentType = (resp.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const extPorTipo = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    };
    const ext = extPorTipo[contentType] || "jpg";
    const mime = extPorTipo[contentType] ? contentType : "image/jpeg";
    const buf = await resp.arrayBuffer();
    if (buf.byteLength < 100 || buf.byteLength > 6e6) return "";
    const chave = `${randomUUID()}.${ext}`;
    return await guardarImagem(chave, buf, mime);
  } catch {
    return "";
  }
}

export async function baixarCapaYoutube(videoId) {
  const maxres = await baixarESalvarImagem(
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
  );
  if (maxres) return maxres;
  return await baixarESalvarImagem(
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  );
}

export async function extrairMetadadosIA(titulo, descricao) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!geminiKey && !openaiKey) return null;

  const prompt = [
    "Você é um editor do podcast brasileiro 'Veterinária 360°'.",
    "A partir do título e da descrição do episódio abaixo, extraia os metadados em JSON válido com exatamente estas chaves (todas strings, deixe vazia se não houver informação confiável):",
    "- guest: Nome do convidado principal",
    "- role: Cargo, especialidade ou instituição do convidado",
    "- tags: Temas principais separados por vírgula (ex.: Cães e gatos, Gestão, Agronegócio)",
    "- summary: Resumo limpo de 2 a 3 linhas em português, sem links promocionais, hashtags ou timestamps",
    "- seoTitle: Título otimizado para buscadores (máximo 60 caracteres)",
    "- seoDescription: Meta descrição otimizada para buscadores (máximo 155 caracteres)",
    "",
    `Título: ${titulo || ""}`,
    `Descrição:\n${(descricao || "").slice(0, 4000)}`,
  ].join("\n");

  try {
    let textoJson = "";
    if (geminiKey) {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.2,
            },
          }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (resp.ok) {
        const data = await resp.json();
        textoJson =
          data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      }
    } else if (openaiKey) {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          response_format: { type: "json_object" },
          temperature: 0.2,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const data = await resp.json();
        textoJson = data?.choices?.[0]?.message?.content || "";
      }
    }

    if (!textoJson) return null;
    const limpo = textoJson
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    const parsed = JSON.parse(limpo);
    if (!parsed || typeof parsed !== "object") return null;

    const str = (v, max) =>
      typeof v === "string" ? v.trim().slice(0, max) : "";
    return {
      guest: str(parsed.guest, 200),
      role: str(parsed.role, 200),
      tags: str(parsed.tags, 300),
      summary: str(parsed.summary, 1000),
      seoTitle: str(parsed.seoTitle, 60),
      seoDescription: str(parsed.seoDescription, 155),
    };
  } catch {
    return null;
  }
}

async function importarYoutube(videoId) {
  const resultado = {
    youtube: videoId,
    title: "",
    slug: "",
    date: "",
    duration: "",
    guest: "",
    role: "",
    tags: "",
    summary: "",
    body: "",
    image: "",
    seoTitle: "",
    seoDescription: "",
  };

  let descricaoBruta = "";

  try {
    const oembedResp = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (oembedResp.ok) {
      const oembed = await oembedResp.json();
      if (oembed.title) resultado.title = String(oembed.title).trim();
    }
  } catch {}

  const ytKey = process.env.YOUTUBE_API_KEY;
  if (ytKey) {
    try {
      const apiResp = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(ytKey)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (apiResp.ok) {
        const apiData = await apiResp.json();
        const item = apiData?.items?.[0];
        if (item) {
          const snippet = item.snippet || {};
          const details = item.contentDetails || {};
          if (snippet.title) resultado.title = String(snippet.title).trim();
          if (snippet.publishedAt) {
            resultado.date = String(snippet.publishedAt).slice(0, 10);
          }
          if (snippet.description) {
            descricaoBruta = String(snippet.description);
            const { summary, body } = formatarDescricao(descricaoBruta);
            resultado.summary = summary;
            resultado.body = body;
          }
          if (details.duration) {
            resultado.duration = formatarDuracaoIso(details.duration);
          }
        }
      }
    } catch {}
  }

  if (!descricaoBruta || !resultado.duration || !resultado.date) {
    const pagina = await consultarPaginaYoutube(videoId);
    if (pagina) {
      if (!resultado.title && pagina.title) resultado.title = pagina.title;
      if (!resultado.date && /^\d{4}-\d{2}-\d{2}$/.test(pagina.date)) {
        resultado.date = pagina.date;
      }
      if (!resultado.duration && pagina.duration) {
        resultado.duration = pagina.duration;
      }
      if (!descricaoBruta && pagina.description) {
        descricaoBruta = pagina.description;
        const { summary, body } = formatarDescricao(descricaoBruta);
        resultado.summary = summary;
        resultado.body = body;
      }
      if (!resultado.tags && pagina.keywords) {
        resultado.tags = pagina.keywords;
      }
    }
  }

  const [capa, ia] = await Promise.all([
    baixarCapaYoutube(videoId),
    extrairMetadadosIA(resultado.title, descricaoBruta),
  ]);

  if (capa) resultado.image = capa;
  if (ia) {
    if (ia.guest) resultado.guest = ia.guest;
    if (ia.role) resultado.role = ia.role;
    if (ia.tags) resultado.tags = ia.tags;
    if (ia.summary) resultado.summary = ia.summary;
    if (ia.seoTitle) resultado.seoTitle = ia.seoTitle;
    if (ia.seoDescription) resultado.seoDescription = ia.seoDescription;
  }

  if (resultado.title) {
    resultado.slug = safeSlug(resultado.title);
    if (!resultado.seoTitle) {
      resultado.seoTitle =
        resultado.title.length > 60
          ? resultado.title.slice(0, 57).trimEnd() + "…"
          : resultado.title;
    }
  }
  if (!resultado.seoDescription && resultado.summary) {
    const plano = resultado.summary.replace(/\s+/g, " ").trim();
    resultado.seoDescription =
      plano.length > 155 ? plano.slice(0, 152).trimEnd() + "…" : plano;
  }

  return resultado;
}

async function importarSpotify(episodeId) {
  const resultado = {
    spotify: episodeId,
    title: "",
    slug: "",
    image: "",
  };

  try {
    const resp = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/episode/${episodeId}`)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (resp.ok) {
      const data = await resp.json();
      if (data.title) {
        resultado.title = String(data.title).trim();
        resultado.slug = safeSlug(resultado.title);
      }
      if (data.thumbnail_url) {
        resultado.image = await baixarESalvarImagem(data.thumbnail_url);
      }
    }
  } catch {}

  return resultado;
}

async function resolverPlaylistId(urlTexto) {
  const texto = String(urlTexto || "").trim();
  if (!texto) return "";
  if (/^(PL|UU|OL|LL)[A-Za-z0-9_-]{10,}$/.test(texto)) return texto;
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(texto)) return "UU" + texto.slice(2);
  try {
    const u = new URL(texto);
    const list = u.searchParams.get("list");
    if (list) return list;
    const mCanal = u.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{20,})/);
    if (mCanal) return "UU" + mCanal[1].slice(2);
    if (
      ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(u.hostname)
    ) {
      const resp = await fetch(u.href, {
        headers: YOUTUBE_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        const html = await resp.text();
        const cid =
          html.match(/"channelId":"(UC[A-Za-z0-9_-]{20,})"/)?.[1] ||
          html.match(/"externalId":"(UC[A-Za-z0-9_-]{20,})"/)?.[1] ||
          "";
        if (cid) return "UU" + cid.slice(2);
      }
    }
  } catch {}
  return "";
}

function coletarVideosDaLista(no, destino) {
  if (!no || typeof no !== "object") return;
  if (Array.isArray(no)) {
    for (const item of no) coletarVideosDaLista(item, destino);
    return;
  }
  if (no.playlistVideoRenderer?.videoId) {
    const id = String(no.playlistVideoRenderer.videoId);
    if (RE_YT_ID.test(id)) destino.add(id);
    return;
  }
  for (const val of Object.values(no)) {
    if (val && typeof val === "object") coletarVideosDaLista(val, destino);
  }
}

function encontrarContinuacao(no) {
  if (!no || typeof no !== "object") return "";
  if (Array.isArray(no)) {
    for (const item of no) {
      const token = encontrarContinuacao(item);
      if (token) return token;
    }
    return "";
  }
  if (no.continuationCommand?.token) {
    return String(no.continuationCommand.token);
  }
  for (const val of Object.values(no)) {
    if (val && typeof val === "object") {
      const token = encontrarContinuacao(val);
      if (token) return token;
    }
  }
  return "";
}

async function listarVideosPlaylist(playlistId) {
  const ids = new Set();
  const ytKey = process.env.YOUTUBE_API_KEY;
  if (ytKey) {
    let pageToken = "";
    for (let pagina = 0; pagina < 20; pagina++) {
      const params = new URLSearchParams({
        part: "snippet",
        maxResults: "50",
        playlistId,
        key: ytKey,
      });
      if (pageToken) params.set("pageToken", pageToken);
      const resp = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?${params}`,
        { signal: AbortSignal.timeout(10000) },
      );
      if (!resp.ok) break;
      const data = await resp.json();
      for (const item of data.items || []) {
        const id = item?.snippet?.resourceId?.videoId;
        if (id && RE_YT_ID.test(id)) ids.add(id);
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    if (ids.size) return [...ids];
  }

  const resp = await fetch(
    `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}&hl=pt`,
    {
      headers: YOUTUBE_HEADERS,
      signal: AbortSignal.timeout(12000),
    },
  );
  if (resp.ok) {
    const html = await resp.text();
    const ytData =
      extrairObjetoJson(html, "var ytInitialData =") ||
      extrairObjetoJson(html, "ytInitialData =");
    if (ytData) {
      coletarVideosDaLista(ytData, ids);

      const apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || "";
      const clientVersion =
        html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] ||
        "2.20241101.00.00";
      let token = encontrarContinuacao(ytData);
      for (let pagina = 0; pagina < 15 && token && apiKey; pagina++) {
        try {
          const contResp = await fetch(
            `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Cookie: YOUTUBE_HEADERS.Cookie,
              },
              body: JSON.stringify({
                context: {
                  client: {
                    clientName: "WEB",
                    clientVersion,
                    hl: "pt",
                    gl: "BR",
                  },
                },
                continuation: token,
              }),
              signal: AbortSignal.timeout(10000),
            },
          );
          if (!contResp.ok) break;
          const contData = await contResp.json();
          const antes = ids.size;
          coletarVideosDaLista(contData, ids);
          token = encontrarContinuacao(contData);
          if (ids.size === antes) break;
        } catch {
          break;
        }
      }
    }
  }

  if (!ids.size) {
    try {
      const rssResp = await fetch(
        `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
        { signal: AbortSignal.timeout(10000) },
      );
      if (rssResp.ok) {
        const xml = await rssResp.text();
        for (const m of xml.matchAll(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/g)) {
          ids.add(m[1]);
        }
      }
    } catch {}
  }

  return [...ids];
}

export async function GET(req) {
  const params = new URL(req.url).searchParams;
  const listaParam = params.get("lista") || "";
  if (listaParam.trim()) {
    const playlistId = await resolverPlaylistId(listaParam);
    if (!playlistId) {
      return apiJson(
        {
          error:
            "Não foi possível identificar o canal ou playlist do YouTube. Use o link do canal (@...) ou de uma playlist (?list=...).",
        },
        400,
      );
    }
    const videoIds = await listarVideosPlaylist(playlistId);
    if (!videoIds.length) {
      return apiJson(
        { error: "Nenhum vídeo público encontrado nessa playlist ou canal." },
        404,
      );
    }
    return apiJson({
      playlistId,
      total: videoIds.length,
      urls: videoIds.map((id) => `https://www.youtube.com/watch?v=${id}`),
    });
  }

  const urlParam = params.get("url") || "";
  if (!urlParam.trim()) {
    return apiJson(
      { error: "Informe um link ou ID do YouTube ou Spotify." },
      400,
    );
  }

  const ytId = extrairYoutubeId(urlParam);
  if (ytId) {
    const dados = await importarYoutube(ytId);
    return apiJson(dados);
  }

  const spId = extrairSpotifyId(urlParam);
  if (spId) {
    const dados = await importarSpotify(spId);
    return apiJson(dados);
  }

  return apiJson(
    {
      error:
        "Não foi possível reconhecer um link ou ID válido do YouTube ou Spotify.",
    },
    400,
  );
}

export async function POST(req) {
  if (!writeAllowed(req))
    return apiJson({ error: "Acesso reservado à equipe editorial." }, 403);
  const body = await readFields(req);
  if (!body || !body.url)
    return apiJson({ error: "Informe o link do vídeo." }, 400);
  const ytId = extrairYoutubeId(body.url);
  if (!ytId)
    return apiJson({ error: "Link do YouTube inválido." }, 400);

  const statusVal = body.status === "publicado" ? "publicado" : "rascunho";
  const existentes = await allEntries();
  if (existentes.some((e) => e.kind === "episodio" && e.youtube === ytId)) {
    return apiJson({ skipped: true, youtube: ytId });
  }

  const dados = await importarYoutube(ytId);
  if (!dados.title) {
    return apiJson(
      { error: "Não foi possível obter os dados deste vídeo." },
      422,
    );
  }

  const idsExistentes = new Set(existentes.map((e) => e.id));
  const baseSlug = dados.slug || safeSlug(dados.title) || `episodio-${ytId.toLowerCase()}`;
  let id = baseSlug;
  if (idsExistentes.has(id)) {
    id = `${baseSlug.slice(0, 84)}-${ytId.toLowerCase()}`;
  }

  const registro = {
    status: statusVal,
    title: dados.title,
    slug: id,
    date: dados.date || new Date().toISOString().slice(0, 10),
    guest: dados.guest || "",
    role: dados.role || "",
    num: "",
    summary: dados.summary || "",
    body: dados.body || "",
    tags: dados.tags || "",
    location: "",
    youtube: ytId,
    spotify: "",
    image: dados.image || "",
    portrait: "",
    duration: dados.duration || "",
    seoTitle: dados.seoTitle || "",
    seoDescription: dados.seoDescription || "",
    publishAt: "",
  };

  const p = await pool();
  const agora = new Date().toISOString();
  await p.execute(
    "INSERT IGNORE INTO editorial_records (id, kind, status, publish_at, data, revision, created_at, updated_at) VALUES (?, 'episodio', ?, NULL, ?, 1, ?, ?)",
    [id, statusVal, JSON.stringify(registro), agora, agora],
  );

  return apiJson({
    entry: { ...registro, id, kind: "episodio", rev: 1 },
  });
}
