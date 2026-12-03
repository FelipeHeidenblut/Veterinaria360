import mysql from "mysql2/promise";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaults, publicar } from "./catalogo.js";

export { defaults };
export const diretorioDados = process.env.VET_DATA_DIR
  ? resolve(process.env.VET_DATA_DIR)
  : fileURLToPath(new URL("../dados/", import.meta.url));
export const diretorioMidia = join(diretorioDados, "midia");

const mimePorExtensao = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

let poolInstancia;
let initPromessa;

function criarPool() {
  return mysql.createPool({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    connectTimeout: 5000,
    charset: "utf8mb4",
  });
}

async function garantirColuna(p, sql) {
  try {
    await p.query(sql);
  } catch (erro) {
    if (erro?.code !== "ER_DUP_FIELDNAME" && erro?.errno !== 1060) throw erro;
  }
}

async function inicializarTabelas(p) {
  await p.query(`
    CREATE TABLE IF NOT EXISTS editorial_records (
      id VARCHAR(191) PRIMARY KEY,
      kind VARCHAR(32) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'publicado',
      publish_at VARCHAR(64) NULL,
      data LONGTEXT NOT NULL,
      revision INT NOT NULL DEFAULT 1,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS contact_messages (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL,
      subject VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      sender_hash VARCHAR(64) NOT NULL DEFAULT '',
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_contact_sender_created (sender_hash, created_at)
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS media_files (
      filename VARCHAR(128) PRIMARY KEY,
      mime_type VARCHAR(64) NOT NULL,
      data LONGBLOB NOT NULL,
      created_at VARCHAR(64) NOT NULL
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);

  await garantirColuna(
    p,
    "ALTER TABLE editorial_records ADD COLUMN revision INT NOT NULL DEFAULT 1",
  );
  await garantirColuna(
    p,
    "ALTER TABLE contact_messages ADD COLUMN sender_hash VARCHAR(64) NOT NULL DEFAULT ''",
  );
}

export async function pool() {
  if (!poolInstancia) {
    poolInstancia = criarPool();
  }
  if (!initPromessa) {
    initPromessa = inicializarTabelas(poolInstancia).catch((erro) => {
      initPromessa = undefined;
      throw erro;
    });
  }
  await initPromessa;
  return poolInstancia;
}

export async function fecharBanco() {
  if (poolInstancia) {
    const p = poolInstancia;
    poolInstancia = undefined;
    initPromessa = undefined;
    await p.end();
  }
}

export async function allEntries() {
  const registros = new Map(defaults.map((item) => [item.id, item]));
  const p = await pool();
  const [linhas] = await p.execute(
    "SELECT id, kind, status, publish_at, data, revision FROM editorial_records",
  );
  for (const linha of linhas) {
    if (linha.status === "excluido") {
      registros.delete(linha.id);
      continue;
    }
    const parsed = JSON.parse(linha.data);
    registros.set(linha.id, {
      ...parsed,
      id: linha.id,
      kind: linha.kind,
      status: linha.status || parsed.status || "publicado",
      publishAt: linha.publish_at ?? parsed.publishAt ?? "",
      rev: Number(linha.revision) || 1,
    });
  }
  return [...registros.values()];
}

export async function getPublished() {
  try {
    return publicar(await allEntries());
  } catch (erro) {
    console.error(
      "Erro ao consultar MySQL (usando catálogo base):",
      erro?.code || erro?.message || erro,
    );
    return publicar(defaults);
  }
}

export const writeAllowed = (req) =>
  req.headers.get("origin") === new URL(req.url).origin;

export function apiJson(valor, status = 200) {
  return Response.json(valor, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function readFields(req) {
  try {
    const dados = await req.json();
    return dados && typeof dados === "object" && !Array.isArray(dados)
      ? dados
      : null;
  } catch {
    return null;
  }
}

export async function guardarImagem(chave, dados, mimeType) {
  const match = chave.match(/^[a-f\d-]{36}\.(png|jpg|webp)$/);
  if (!match) throw Error("Nome de mídia inválido.");
  const tipo = mimeType || mimePorExtensao[match[1]];
  if (!tipo) throw Error("Tipo de mídia inválido.");
  const buffer = Buffer.isBuffer(dados)
    ? dados
    : Buffer.from(dados instanceof ArrayBuffer ? new Uint8Array(dados) : dados);
  const p = await pool();
  await p.execute(
    "INSERT INTO media_files (filename, mime_type, data, created_at) VALUES (?, ?, ?, ?)",
    [chave, tipo, buffer, new Date().toISOString()],
  );
  return "/midia/" + chave;
}

export async function lerImagem(chave) {
  if (!/^[a-f\d-]{36}\.(png|jpg|webp)$/.test(chave)) return null;
  const p = await pool();
  const [linhas] = await p.execute(
    "SELECT mime_type, data FROM media_files WHERE filename = ? LIMIT 1",
    [chave],
  );
  if (!linhas.length) return null;
  return {
    mimeType: linhas[0].mime_type,
    data: linhas[0].data,
  };
}
