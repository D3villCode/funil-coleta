// @ts-nocheck
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import snapshotJson from "../../data/radar.json" with { type: "json" };

const BASE = "https://api-publica.transferegov.gestao.gov.br";
const PAGE = 40;
const OPEN = ["EXPIRACAO_PROG_DISTANTE", "EXPIRACAO_PROG_PROX", "EXPIRACAO_PROG_MUITO_PROX"];
const WINDOW_FIELDS = [
  ["voluntaria", "dt_prog_ini_receb_prop", "dt_prog_fim_receb_prop", "expiracao_prog_prop_voluntaria"],
  ["emenda", "dt_prog_ini_emenda_par", "dt_prog_fim_emenda_par", "expiracao_prog_emenda_par"],
  ["especifico", "dt_prog_ini_benef_esp", "dt_prog_fim_benef_esp", "expiracao_prog_benef_esp"],
];
const UFS = ["AC","AL","AM","AP","BA","CE","DF","ES","GO","MA","MG","MS","MT","PA","PB","PE","PI","PR","RJ","RN","RO","RR","RS","SC","SE","SP","TO"];
const SMALL = new Set(["da", "de", "do", "das", "dos", "e", "em", "para", "com"]);
const LIVE = join(process.cwd(), "data", "radar-live.json");
const EMBUTIDO = join(process.cwd(), "src", "data", "radar.json");
const FUSO = "America/Sao_Paulo";

const MODALIDADE = [
  ["TERMO DE FOMENTO", "Termo de Fomento"],
  ["TERMO DE COLABORACAO", "Termo de Colaboração"],
  ["TERMO DE COLABORAÇÃO", "Termo de Colaboração"],
  ["ACORDO DE COOPERACAO", "Acordo de Cooperação"],
  ["ACORDO DE COOPERAÇÃO", "Acordo de Cooperação"],
  ["TERMO DE PARCERIA", "Termo de Parceria"],
  ["TERMO DE COMPROMISSO", "Termo de Compromisso"],
  ["CONTRATO DE REPASSE", "Contrato de Repasse"],
  ["CONTRATO DE GESTAO", "Contrato de Gestão"],
  ["CONTRATO DE GESTÃO", "Contrato de Gestão"],
  ["CONVENIO", "Convênio"],
  ["CONVÊNIO", "Convênio"],
  ["RECICLAGEM", "Lei de incentivo à reciclagem"],
  ["PRONON", "Lei de incentivo à saúde"],
  ["PRONAS", "Lei de incentivo à saúde"],
  ["FUNDO A FUNDO", "Fundo a Fundo"],
  ["FAF SAUDE", "Fundo a Fundo"],
  ["FAF", "Fundo a Fundo"],
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function hojeISO(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function diffDays(from, to) {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function partesSP(agora = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: FUSO,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const bag = {};
  for (const part of fmt.formatToParts(agora)) {
    if (part.type !== "literal") bag[part.type] = Number(part.value);
  }
  return bag;
}

function relogioSP(year, month, day, hour, minute) {
  const chute = Date.UTC(year, month - 1, day, hour, minute, 0);
  const visto = partesSP(new Date(chute));
  const vistoUtc = Date.UTC(visto.year, visto.month - 1, visto.day, visto.hour, visto.minute, visto.second);
  return chute - (vistoUtc - chute);
}

function deslocarDia(year, month, day, delta) {
  const data = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: data.getUTCFullYear(), month: data.getUTCMonth() + 1, day: data.getUTCDate() };
}

const HORAS = [0, 6, 12];
const LOCK = join(process.cwd(), "data", "radar-coleta.lock");

function horaDoDia(year, month, day, hour) {
  return relogioSP(year, month, day, hour, 0);
}

export function proximoHorario(agora = new Date()) {
  const p = partesSP(agora);
  const agoraMs = agora.getTime();
  for (const hour of HORAS) {
    const alvo = horaDoDia(p.year, p.month, p.day, hour);
    if (alvo > agoraMs) return alvo;
  }
  const amanha = deslocarDia(p.year, p.month, p.day, 1);
  return horaDoDia(amanha.year, amanha.month, amanha.day, HORAS[0]);
}

export function ultimoHorario(agora = new Date()) {
  const p = partesSP(agora);
  const agoraMs = agora.getTime();
  let escolhido = null;
  for (const hour of HORAS) {
    const alvo = horaDoDia(p.year, p.month, p.day, hour);
    if (alvo <= agoraMs) escolhido = alvo;
  }
  if (escolhido != null) return escolhido;
  const ontem = deslocarDia(p.year, p.month, p.day, -1);
  return horaDoDia(ontem.year, ontem.month, ontem.day, HORAS[HORAS.length - 1]);
}

export function proxima6(agora = new Date()) {
  return proximoHorario(agora);
}

export function ultimo6(agora = new Date()) {
  return ultimoHorario(agora);
}

function keepCase(match, out) {
  if (match === match.toUpperCase() && /[A-Z]/.test(match)) return out.toUpperCase();
  const first = match.charAt(0);
  if (first !== "?" && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return out.charAt(0).toUpperCase() + out.slice(1);
  }
  return out;
}

function swap(text, pattern, out) {
  return text.replace(pattern, (match) => keepCase(match, typeof out === "function" ? out(match) : out));
}

export function repairPt(value) {
  let text = String(value ?? "")
    .replaceAll("??es", "ções")
    .replaceAll("??o", "ção")
    .replaceAll("??a", "ça")
    .replaceAll("??", "çã");
  const rules = [
    [/or\?ament/gi, "orçament"],
    [/\?rg\?os/gi, "órgãos"],
    [/\?rg\?o/gi, "órgão"],
    [/agroecol\?gic/gi, "agroecológic"],
    [/econ\?mic/gi, "econômic"],
    [/biocombust\?veis/gi, "biocombustíveis"],
    [/biocombust\?vel/gi, "biocombustível"],
    [/sustent\?veis/gi, "sustentáveis"],
    [/sustent\?vel/gi, "sustentável"],
    [/ist\?ri/gi, "istéri"],
    [/exerc\?cio/gi, "exercício"],
    [/not\?rio/gi, "notório"],
    [/agropecu\?ri/gi, "agropecuári"],
    [/crit\?rios/gi, "critérios"],
    [/m\?quinas/gi, "máquinas"],
    [/m\?xim/gi, "máxim"],
    [/m\?dia/gi, "mídia"],
    [/m\?dios/gi, "médios"],
    [/m\?dulo/gi, "módulo"],
    [/espa\?os/gi, "espaços"],
    [/espa\?o/gi, "espaço"],
    [/cach\?s/gi, "cachês"],
    [/car\?ter/gi, "caráter"],
    [/tamb\?m/gi, "também"],
    [/n\?cleos/gi, "núcleos"],
    [/hip\?tese/gi, "hipótese"],
    [/an\?lise/gi, "análise"],
    [/pr\?tica/gi, "prática"],
    [/princ\?pios/gi, "princípios"],
    [/p\?blic/gi, "públic"],
    [/munic\?pios/gi, "municípios"],
    [/agr\?colas/gi, "agrícolas"],
    [/pol\?tic/gi, "polític"],
    [/energ\?tic/gi, "energétic"],
    [/s\?cio/gi, "sócio"],
    [/\?mbito/gi, "âmbito"],
    [/inclus\?o/gi, "inclusão"],
    [/extens\?o/gi, "extensão"],
    [/gest\?o/gi, "gestão"],
    [/comiss\?o/gi, "comissão"],
    [/cobran\?a/gi, "cobrança"],
    [/mudan\?a/gi, "mudança"],
    [/provid\?ncias/gi, "providências"],
    [/disp\?e/gi, "dispõe"],
    [/efic\?cia/gi, "eficácia"],
    [/t\?cnic/gi, "técnic"],
    [/ser\?o(?![A-Za-zÀ-ÿ])/gi, "serão"],
    [/(?<![A-Za-zÀ-ÿ])ser\?(?![A-Za-zÀ-ÿ])/gi, "será"],
    [/dever\?(?![A-Za-zÀ-ÿ])/gi, "deverá"],
    [/consistir\?(?![A-Za-zÀ-ÿ])/gi, "consistirá"],
    [/(?<![A-Za-zÀ-ÿ])est\?(?![A-Za-zÀ-ÿ])/gi, "está"],
    [/(?<![A-Za-zÀ-ÿ])n\?o(?![A-Za-zÀ-ÿ])/gi, "não"],
    [/(?<![A-Za-zÀ-ÿ])s\?o(?![A-Za-zÀ-ÿ])/gi, "são"],
    [/(?<![A-Za-zÀ-ÿ])e d\?(?![A-Za-zÀ-ÿ])/gi, "e dá"],
    [/(?<![A-Za-zÀ-ÿ])d\?(?![A-Za-zÀ-ÿ])/gi, "dá"],
    [/(?<![A-Za-zÀ-ÿ])[nN]\?(?=\s*\d)/g, (match) => (match.startsWith("N") ? "Nº" : "nº")],
    [/(?<![A-Za-zÀ-ÿ])\?s(?![A-Za-zÀ-ÿ])/g, "às"],
    [/(?<![A-Za-zÀ-ÿ])\?(?![A-Za-zÀ-ÿ])/g, "à"],
    [/l\?gic/gi, "lógic"],
    [/ol\?tic/gi, "olític"],
    [/g\?tic/gi, "gétic"],
    [/st\?v/gi, "stív"],
    [/\?nci/gi, "ênci"],
    [/\?stic/gi, "ístic"],
    [/(?<!st)\?veis\b/gi, "áveis"],
    [/(?<!st)\?vel\b/gi, "ável"],
    [/\?rios\b/gi, "ários"],
    [/\?rias\b/gi, "árias"],
    [/\?rio\b/gi, "ário"],
    [/\?ria\b/gi, "ária"],
    [/([bcdfghjklmnpqrstvwxyzBCDFGHJKLMNPQRSTVWXYZ])\?o\b/g, "$1ão"],
    [/([bcdfghjklmnpqrstvwxyzBCDFGHJKLMNPQRSTVWXYZ])\?a\b/g, "$1ça"],
    [/([A-Za-zÀ-ÿ]{2,}r)\?(?![A-Za-zÀ-ÿ])/g, "$1á"],
  ];
  for (const [pattern, out] of rules) text = swap(text, pattern, out);
  return text;
}

function clip(value, max) {
  const text = repairPt(value).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trim()}…`;
}

export function titlePt(value) {
  const raw = repairPt(value).replace(/\s+/g, " ").trim();
  if (!raw) return "Órgão não informado";
  return raw
    .toLowerCase()
    .split(" ")
    .map((word, index) => {
      if (index > 0 && SMALL.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

export function modalidadeLabel(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "Modalidade não informada";
  const upper = raw.toUpperCase();
  for (const [needle, label] of MODALIDADE) {
    if (upper.includes(needle)) return label;
  }
  return titlePt(raw);
}

function parseFlag(exp) {
  if (!exp) return null;
  const flag = String(exp).toUpperCase();
  if (flag.includes("EXPIRADO")) return "expirado";
  if (flag.includes("MUITO")) return "muito";
  if (flag.includes("DISTANTE")) return "distante";
  if (flag.includes("PROX")) return "prox";
  return null;
}

function buildWindow(kind, inicio, fim, exp, today) {
  const flag = parseFlag(exp);
  const start = inicio || null;
  const end = fim || null;
  if (flag === "expirado") return null;
  if (end && end < today) return null;
  const apiOpen = flag === "muito" || flag === "prox" || flag === "distante";
  const futureEnd = Boolean(end && end >= today);
  if (!apiOpen && !futureEnd) return null;
  const fase = start && start > today ? "a_abrir" : "aberta";
  const dias = fase === "a_abrir" && start ? diffDays(today, start) : end ? diffDays(today, end) : null;
  return { kind, inicio: start, fim: end, fase, dias };
}

function publicoDe(naturezas, modalidade) {
  const set = new Set();
  for (const natureza of naturezas) {
    const text = String(natureza || "").toLowerCase();
    if (/sociedade civil|organiza[cç][aã]o social|entidade privada|filantr|osc\b|associa/.test(text)) set.add("osc");
    else if (/administra|municipal|estadual|distrit|cons[oó]rc|p[uú]blic|fundo/.test(text)) set.add("ente");
    else if (text) set.add("outro");
  }
  if (!set.size) {
    const text = modalidade.toLowerCase();
    if (/fomento|colabora|coopera|parceria|gest[aã]o|incentivo|pronon|pronas|reciclagem/.test(text)) set.add("osc");
    else if (/fundo|conv[eê]nio|repasse|compromisso/.test(text)) set.add("ente");
    else set.add("outro");
  }
  return [...set];
}

function upsert(map, edital) {
  const current = map.get(edital.id);
  if (!current) {
    map.set(edital.id, edital);
    return;
  }
  const ufs = new Set([...current.ufs, ...edital.ufs]);
  const natureza = new Set([...current.natureza, ...edital.natureza]);
  const janelas = new Map(current.janelas.map((janela) => [janela.kind, janela]));
  for (const janela of edital.janelas) {
    const prev = janelas.get(janela.kind);
    if (!prev || (janela.fim && (!prev.fim || janela.fim > prev.fim))) janelas.set(janela.kind, janela);
  }
  current.ufs = [...ufs].sort();
  current.nacional = current.ufs.length >= UFS.length;
  current.natureza = [...natureza];
  current.publicos = publicoDe(current.natureza, current.modalidade);
  current.janelas = [...janelas.values()];
  applyFase(current);
  if (edital.chamamento) current.chamamento = true;
  if (!current.descricao && edital.descricao) current.descricao = edital.descricao;
  if (!current.criterios && edital.criterios) current.criterios = edital.criterios;
  if (!current.objetivo && edital.objetivo) current.objetivo = edital.objetivo;
}

function applyFase(edital) {
  const abertas = edital.janelas.filter((janela) => janela.fase === "aberta");
  const pool = abertas.length ? abertas : edital.janelas;
  edital.fase = abertas.length ? "aberta" : "a_abrir";
  const dias = pool.map((janela) => janela.dias).filter((dia) => dia != null);
  edital.dias = dias.length ? Math.min(...dias) : null;
}

function fromDisc(row, today) {
  const janelas = WINDOW_FIELDS.map(([kind, ini, fim, exp]) => buildWindow(kind, row[ini], row[fim], row[exp], today)).filter(Boolean);
  if (!janelas.length) return null;
  const modalidade = modalidadeLabel(row.modalidade_programa_agrupada || row.modalidade_programa);
  const natureza = row.natureza_juridica_programa ? [repairPt(String(row.natureza_juridica_programa))] : [];
  const uf = row.uf_programa ? [String(row.uf_programa)] : [];
  const edital = {
    id: `d:${row.id_programa}`,
    modulo: "discricionarias",
    codigo: String(row.cod_programa ?? row.id_programa ?? ""),
    ano: String(row.ano_programa ?? ""),
    nome: clip(row.nome_programa || "Programa sem nome", 220),
    orgao: titlePt(row.desc_orgao_sup_programa || row.orgao_executor),
    modalidade,
    natureza,
    publicos: publicoDe(natureza, modalidade),
    ufs: uf,
    nacional: false,
    chamamento: String(row.chamamento_projeto || "").toUpperCase() === "SIM",
    janelas,
    fase: "aberta",
    dias: null,
    descricao: clip(row.descricao, 700),
    criterios: clip(row.criterios_de_selecao, 500),
    objetivo: "",
  };
  applyFase(edital);
  return edital;
}

function ufsParceria(row) {
  const list = Array.isArray(row.ufs_habilitadas) ? row.ufs_habilitadas : [];
  const siglas = [];
  for (const item of list) {
    if (typeof item === "string") siglas.push(item);
    else if (item && typeof item === "object") {
      const sigla = item.sg_uf || item.uf_habilitada_sg_uf || item.sigla;
      if (sigla) siglas.push(String(sigla));
    }
  }
  return [...new Set(siglas)];
}

function fromParceria(row, today) {
  const janelas = [
    buildWindow("voluntaria", row.dt_inicio_beneficiario_espontaneo, row.dt_fim_beneficiario_espontaneo, row.expiracao_prog_beneficiario_espotaneo, today),
    buildWindow("emenda", row.dt_inicio_beneficiario_emenda, row.dt_fim_beneficiario_emenda, row.expiracao_prog_beneficiario_emenda, today),
    buildWindow("especifico", row.dt_inicio_beneficiario_especifico, row.dt_fim_beneficiario_especifico, row.expiracao_prog_beneficiario_especifico, today),
  ].filter(Boolean);
  if (!janelas.length) return null;
  const modalidade = modalidadeLabel(row.tp_instrumento || row.cd_tipo_instrumento);
  const edital = {
    id: `p:${row.id_programa}`,
    modulo: "parcerias",
    codigo: String(row.cd_programa ?? row.id_programa ?? ""),
    ano: String(row.ano_programa ?? ""),
    nome: clip(row.nm_programa || "Programa sem nome", 220),
    orgao: titlePt(row.nm_ente_repassador || row.nm_ente_superior),
    modalidade,
    natureza: [],
    publicos: publicoDe([], modalidade),
    ufs: ufsParceria(row),
    nacional: false,
    chamamento: false,
    janelas,
    fase: "aberta",
    dias: null,
    descricao: clip(row.ds_publico_alvo, 400),
    criterios: "",
    objetivo: clip(row.ds_objetivo, 700),
  };
  edital.nacional = edital.ufs.length >= UFS.length;
  applyFase(edital);
  return edital;
}

async function getJson(url, attempt = 0) {
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "MotorFunil/1.0" },
      signal: AbortSignal.timeout(55000),
    });
  } catch (error) {
    if (attempt < 3) {
      await sleep(800 * (attempt + 1));
      return getJson(url, attempt + 1);
    }
    throw error instanceof Error ? error : new Error("tempo esgotado");
  }
  if (!response.ok) {
    if (attempt < 3 && [429, 500, 502, 503, 504].includes(response.status)) {
      await sleep(800 * (attempt + 1));
      return getJson(url, attempt + 1);
    }
    throw new Error(`HTTP ${response.status}`);
  }
  const text = await response.text();
  try {
    return JSON.parse(semPropostas(text));
  } catch {
    return JSON.parse(text);
  }
}

function semPropostas(text) {
  const key = '"programas_propostas"';
  if (!text.includes(key)) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf(key, i);
    if (at < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, at);
    let j = at + key.length;
    while (j < text.length && text[j] <= " ") j += 1;
    if (text[j] !== ":") {
      out += key;
      i = at + key.length;
      continue;
    }
    j += 1;
    while (j < text.length && text[j] <= " ") j += 1;
    if (text[j] !== "[") {
      out += key;
      i = at + key.length;
      continue;
    }
    const fim = fecharColchete(text, j);
    if (fim < 0) return text;
    out += '"programas_propostas":[]';
    i = fim;
  }
  return out;
}

function fecharColchete(text, start) {
  let depth = 0;
  let string = false;
  let escape = false;
  for (let k = start; k < text.length; k += 1) {
    const ch = text[k];
    if (string) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') string = false;
      continue;
    }
    if (ch === '"') string = true;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return k + 1;
    }
  }
  return -1;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
    }
  }
  const size = Math.min(limit, items.length);
  if (size > 0) await Promise.all(Array.from({ length: size }, () => worker()));
  return out;
}

async function fetchPaged(path, params, avisos, onProgress) {
  const query = new URLSearchParams({ ...params, pagina: "1", tamanho_da_pagina: String(PAGE) });
  let first;
  try {
    first = await getJson(`${BASE}${path}?${query}`);
  } catch (error) {
    avisos.push(`Falha ao abrir ${path}: ${error instanceof Error ? error.message : "erro"}`);
    return [];
  }
  const pages = Number(first.total_pages || 1);
  const rows = [...(first.data || [])];
  onProgress?.(`Lendo o Transferegov · página 1 de ${pages}`);
  const rest = [];
  for (let page = 2; page <= pages; page += 1) rest.push(page);
  const pageRows = await mapPool(rest, 2, async (page) => {
    const pageQuery = new URLSearchParams({ ...params, pagina: String(page), tamanho_da_pagina: String(PAGE) });
    try {
      const data = await getJson(`${BASE}${path}?${pageQuery}`);
      onProgress?.(`Lendo o Transferegov · página ${page} de ${pages}`);
      return data.data || [];
    } catch (error) {
      avisos.push(`Página ${page} ignorada (${error instanceof Error ? error.message : "erro"}).`);
      return [];
    }
  });
  for (const chunk of pageRows) rows.push(...chunk);
  return rows;
}

async function countDisponibilizados() {
  try {
    const data = await getJson(
      `${BASE}/discricionarias/todos-programas?sit_programa=DISPONIBILIZADO&pagina=1&tamanho_da_pagina=1`,
    );
    return Number(data.total_items ?? null);
  } catch {
    return null;
  }
}

export async function buildRadar(onProgress) {
  const today = hojeISO();
  const avisos = [];
  const buckets = WINDOW_FIELDS.flatMap(([, , , field]) =>
    OPEN.map((value) => ({ [field]: value, sit_programa: "DISPONIBILIZADO" })),
  );
  const jobs = [
    ...buckets.map((params) => ({ path: "/discricionarias/todos-programas", params, disc: true })),
    { path: "/parcerias/programa", params: { situacao_programa: "Disponibilizado" }, disc: false },
    { path: "/parcerias/programa", params: { situacao_programa: "Em Elaboração" }, disc: false },
  ];
  let feitas = 0;
  const avancar = (texto) => {
    feitas += 1;
    onProgress?.(texto || `Lendo o Transferegov · ${feitas} páginas`);
  };
  const [linhasDisponibilizadas, jobRows] = await Promise.all([
    countDisponibilizados(),
    mapPool(jobs, 2, (job) => fetchPaged(job.path, job.params, avisos, avancar)),
  ]);
  const discRows = jobRows.filter((_, index) => jobs[index].disc).flat();
  const parcRows = jobRows.filter((_, index) => !jobs[index].disc).flat();
  const map = new Map();
  for (const row of discRows) {
    const edital = fromDisc(row, today);
    if (edital) upsert(map, edital);
  }
  for (const row of parcRows) {
    const edital = fromParceria(row, today);
    if (edital) upsert(map, edital);
  }
  const editais = [...map.values()].sort((a, b) => {
    if (a.fase !== b.fase) return a.fase === "aberta" ? -1 : 1;
    return (a.dias ?? 9999) - (b.dias ?? 9999);
  });
  return polishPayload({
    fonte: "api",
    atualizadoEm: new Date().toISOString(),
    hoje: today,
    funil: {
      linhasDisponibilizadas,
      linhasPrazoVivo: discRows.length + parcRows.length,
      programasUnicos: editais.length,
    },
    editais,
    avisos,
  });
}

function polishEdital(edital) {
  return {
    ...edital,
    nome: repairPt(edital.nome),
    orgao: repairPt(edital.orgao),
    modalidade: repairPt(edital.modalidade),
    descricao: repairPt(edital.descricao || ""),
    criterios: repairPt(edital.criterios || ""),
    objetivo: repairPt(edital.objetivo || ""),
    natureza: (edital.natureza || []).map((item) => repairPt(item)),
  };
}

function polishPayload(data) {
  if (!data?.editais) return data;
  return { ...data, editais: data.editais.map(polishEdital) };
}

let memory = null;
let job = null;
let agenda = false;

function gravarArquivo(caminho, json) {
  mkdirSync(dirname(caminho), { recursive: true });
  const tmp = `${caminho}.tmp`;
  writeFileSync(tmp, json);
  renameSync(tmp, caminho);
}

function gravarSnapshot(data) {
  const json = JSON.stringify(data);
  gravarArquivo(LIVE, json);
  try {
    gravarArquivo(EMBUTIDO, json);
  } catch {
    // O arquivo ao vivo já ficou salvo.
  }
}

function lockPreso() {
  try {
    const stat = statSync(LOCK);
    if (Date.now() - stat.mtimeMs < 3 * 60 * 60 * 1000) return true;
    rmSync(LOCK, { force: true });
  } catch {
    return false;
  }
  return false;
}

function pegarLock() {
  if (lockPreso()) return false;
  try {
    writeFileSync(LOCK, String(process.pid), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

function tocarLock() {
  try {
    const agora = new Date();
    utimesSync(LOCK, agora, agora);
  } catch {
    // O cadeado segue com a hora em que foi criado.
  }
}

function soltarLock() {
  try {
    rmSync(LOCK, { force: true });
  } catch {
    // Nada a soltar.
  }
}

function lerArquivo(caminho) {
  try {
    return polishPayload(JSON.parse(readFileSync(caminho, "utf8")));
  } catch {
    return null;
  }
}

export function readSnapshot() {
  return lerArquivo(LIVE) || lerArquivo(EMBUTIDO) || polishPayload(snapshotJson);
}

export function garantirAgenda() {
  if (agenda) return;
  agenda = true;
  const salvo = memory?.atualizadoEm ? memory : readSnapshot();
  if (!salvo?.atualizadoEm || new Date(salvo.atualizadoEm).getTime() < ultimoHorario()) {
    iniciarColetaRadar();
  }
  const armar = () => {
    const espera = Math.max(1000, proximoHorario() - Date.now());
    setTimeout(() => {
      iniciarColetaRadar();
      armar();
    }, espera);
  };
  armar();
}

const REMOTO = "https://raw.githubusercontent.com/D3villCode/funil-coleta/main/src/data/radar.json";

async function lerRemoto() {
  try {
    const response = await fetch(REMOTO, {
      headers: { accept: "application/json", "user-agent": "MotorFunil/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = polishPayload(await response.json());
    if (!data?.atualizadoEm || !Array.isArray(data.editais) || !data.editais.length) return null;
    return data;
  } catch {
    return null;
  }
}

function escolherColeta(...lista) {
  const validos = lista.filter((item) => item?.atualizadoEm && item.editais?.length);
  validos.sort((a, b) => (a.atualizadoEm < b.atualizadoEm ? 1 : -1));
  return validos[0] || null;
}

export async function loadRadar() {
  garantirAgenda();
  const disco = readSnapshot();
  const remoto = await lerRemoto();
  const melhor = escolherColeta(memory, disco, remoto);
  if (!melhor) throw new Error("Ainda não há uma coleta salva.");
  memory = melhor;
  return polishPayload({ ...melhor, fonte: melhor.fonte === "api" ? "api" : "snapshot" });
}

export function iniciarColetaRadar() {
  if (job?.estado === "rodando") {
    return { estado: "rodando", progresso: job.progresso, erro: "" };
  }
  if (!pegarLock()) {
    return { estado: "rodando", progresso: "A coleta das horas já está em andamento.", erro: "" };
  }
  job = { estado: "rodando", progresso: "Abrindo o Transferegov…", erro: "" };
  const atual = job;
  buildRadar((progresso) => {
    if (job === atual) job.progresso = progresso;
    tocarLock();
  })
    .then((data) => {
      if (job !== atual) return;
      if (!data?.editais?.length) {
        job = {
          estado: "erro",
          progresso: "",
          erro: data?.avisos?.[0] || "A API não devolveu programas. A coleta anterior continua na tela.",
        };
        return;
      }
      memory = data;
      try {
        gravarSnapshot(data);
      } catch {
        data.avisos = [...(data.avisos || []), "A tela atualizou, mas o arquivo local não foi gravado."];
      }
      job = { estado: "pronto", progresso: "Concluída", erro: "", payload: memory };
    })
    .catch((error) => {
      if (job !== atual) return;
      job = {
        estado: "erro",
        progresso: "",
        erro: error instanceof Error ? error.message : "A API não respondeu.",
      };
    })
    .finally(() => {
      soltarLock();
    });
  return { estado: "rodando", progresso: job.progresso, erro: "" };
}

export function estadoColetaRadar() {
  if (!job) return { estado: "ocioso", progresso: "", erro: "" };
  if (job.estado === "pronto" && job.payload?.atualizadoEm) {
    const payload = job.payload;
    job = { estado: "ocioso", progresso: "", erro: "" };
    return { estado: "pronto", progresso: "Concluída", erro: "", payload };
  }
  return { estado: job.estado, progresso: job.progresso || "", erro: job.erro || "" };
}

if (process.argv.includes("--write")) {
  const started = Date.now();
  buildRadar()
    .then((data) => {
      if (!data?.editais?.length) {
        console.error(data?.avisos?.join("\n") || "A API não devolveu programas.");
        process.exit(1);
      }
      gravarSnapshot(data);
      console.log(
        JSON.stringify({
          programas: data.editais.length,
          linhas: data.funil.linhasPrazoVivo,
          disponibilizadas: data.funil.linhasDisponibilizadas,
          avisos: data.avisos.length,
          segundos: Math.round((Date.now() - started) / 1000),
        }),
      );
      process.exit(0);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
