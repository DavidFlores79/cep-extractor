const BASE = 'https://www.banxico.org.mx/cep';
const TIMEOUT_MS = 20_000;

export class CepError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

/**
 * Accepts only Banxico CEP "go" links and rebuilds the URL from its i/s/d params,
 * so the server never fetches an arbitrary user-supplied address.
 */
export function normalizeGoLink(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new CepError('No es una URL válida');
  }
  const host = url.hostname.toLowerCase();
  if (!['www.banxico.org.mx', 'banxico.org.mx'].includes(host) || url.pathname !== '/cep/go') {
    throw new CepError('La URL debe ser un enlace de CEP de Banxico (https://www.banxico.org.mx/cep/go?...)');
  }
  const i = url.searchParams.get('i');
  const s = url.searchParams.get('s');
  const d = url.searchParams.get('d');
  if (!i || !s || !d) throw new CepError('Al enlace le faltan parámetros (i, s, d)');
  return `${BASE}/go?${new URLSearchParams({ i, s, d })}`;
}

/** Banxico decrypts the link server-side and embeds the payment data as a JSON string in the page. */
export function extractPaymentData(html) {
  const noData = new CepError('El enlace no contiene datos del pago (puede ser inválido o haber expirado)');
  const json = html.match(/var obj = '(\{.*?\})';/)?.[1];
  if (!json) throw noData;
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw noData;
  }
  const { tC, vC, bE, bR, m, f, c } = parsed;
  if (!vC || !bE || !bR || !m || !/^\d{8}$/.test(f ?? '') || !c) {
    throw new CepError('Los datos del pago en el enlace están incompletos');
  }
  return {
    tipoCriterio: tC || 'T',
    criterio: vC,
    emisor: bE,
    receptor: bR,
    monto: m,
    fecha: `${f.slice(6, 8)}-${f.slice(4, 6)}-${f.slice(0, 4)}`, // YYYYMMDD -> DD-MM-YYYY
    cuenta: c,
  };
}

/** Banxico's "not found" page carries the reason in <div class="info">; the commented-out copy is skipped. */
export function extractBanxicoError(html) {
  const visible = html.replace(/<!--[\s\S]*?-->/g, '');
  const message = visible.match(/<div class="info"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  return message ? decodeEntities(message.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : null;
}

const NAMED_ENTITIES = {
  quot: '"', apos: "'", lt: '<', gt: '>', amp: '&', nbsp: ' ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', uuml: 'ü', ntilde: 'ñ',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Uuml: 'Ü', Ntilde: 'Ñ',
  iquest: '¿', iexcl: '¡', reg: '®',
};

export function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
    if (code[0] !== '#') return NAMED_ENTITIES[code] ?? entity;
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

function attributesOf(xml, tag) {
  const element = xml.match(new RegExp(`<${tag}\\b([^>]*)>`))?.[1];
  if (element == null) return null;
  const attrs = {};
  for (const [, key, value] of element.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[key] = decodeEntities(value);
  return attrs;
}

export function parseCepXml(xml) {
  const root = attributesOf(xml, 'SPEI_Tercero') ?? {};
  const beneficiario = attributesOf(xml, 'Beneficiario');
  const ordenante = attributesOf(xml, 'Ordenante') ?? {};
  if (!beneficiario?.Nombre) throw new CepError('El XML del CEP no contiene el nombre del beneficiario', 502);
  return {
    nombre: beneficiario.Nombre,
    claveRastreo: root.claveRastreo,
    fechaOperacion: root.FechaOperacion,
    hora: root.Hora,
    monto: beneficiario.MontoPago,
    concepto: beneficiario.Concepto,
    beneficiario: {
      nombre: beneficiario.Nombre,
      banco: beneficiario.BancoReceptor,
      cuenta: beneficiario.Cuenta,
      rfc: beneficiario.RFC,
    },
    ordenante: {
      nombre: ordenante.Nombre,
      banco: ordenante.BancoEmisor,
      cuenta: ordenante.Cuenta,
      rfc: ordenante.RFC,
    },
  };
}

const cookiesOf = (res) => res.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);

async function banxicoFetch(url, init) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error.name === 'TimeoutError';
    throw new CepError(timedOut ? 'Banxico tardó demasiado en responder' : 'No se pudo conectar con Banxico', 502);
  }
}

/**
 * Reproduces the browser flow: open the go link, submit "Descargar CEP" (valida.do),
 * then download the XML with the session cookies Banxico set along the way.
 */
export async function fetchCepFromLink(link) {
  const goUrl = normalizeGoLink(link);

  const goRes = await banxicoFetch(goUrl);
  if (!goRes.ok) throw new CepError(`Banxico respondió ${goRes.status} al abrir el enlace`, 502);
  const payment = extractPaymentData(await goRes.text());

  const validaRes = await banxicoFetch(`${BASE}/valida.do`, {
    method: 'POST',
    headers: { cookie: cookiesOf(goRes).join('; ') },
    body: new URLSearchParams({
      ...payment,
      receptorParticipante: '0', // go links always carry the beneficiary account, never "Pago a Banco"
      captcha: 'c',
      tipoConsulta: '1',
    }),
  });
  const validaHtml = await validaRes.text();
  if (!validaRes.ok || !validaHtml.includes('descarga.do?formato=XML')) {
    throw new CepError(extractBanxicoError(validaHtml) ?? 'Banxico no generó el CEP para este pago');
  }

  const cookie = [...cookiesOf(goRes), ...cookiesOf(validaRes)].join('; ');
  const xmlRes = await banxicoFetch(`${BASE}/descarga.do?formato=XML`, { headers: { cookie } });
  const xml = await xmlRes.text();
  if (!xmlRes.ok || !xml.trimStart().startsWith('<?xml')) {
    throw new CepError('Banxico no devolvió el XML del CEP', 502);
  }

  return { ...parseCepXml(xml), xml };
}
