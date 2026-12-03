import { randomUUID } from "node:crypto";
import { apiJson, guardarImagem } from "../dados.js";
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

async function consultarPaginaYoutube(videoId) {
  try {
    const resp = await fetch(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=pt`,
      {
        headers: {
          "Accept-Language": "pt-BR,pt;q=0.9",
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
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

export async function GET(req) {
  const urlParam = new URL(req.url).searchParams.get("url") || "";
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
