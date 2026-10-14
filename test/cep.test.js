import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CepError,
  decodeEntities,
  extractBanxicoError,
  extractPaymentData,
  normalizeGoLink,
  parseCepXml,
} from '../src/cep.js';

const GO = 'https://www.banxico.org.mx/cep/go?i=90703&s=20221118&d=abc%2Fdef%3D';

test('normalizeGoLink accepts Banxico go links and rebuilds them', () => {
  assert.equal(normalizeGoLink(`  ${GO}  `), GO);
  assert.equal(normalizeGoLink(GO.replace('www.', '')), GO);
  assert.equal(normalizeGoLink(`${GO}&extra=1#frag`), GO);
});

test('normalizeGoLink rejects anything that is not a Banxico go link', () => {
  for (const bad of [
    'not a url',
    'https://evil.example/cep/go?i=1&s=2&d=3',
    'https://www.banxico.org.mx.evil.example/cep/go?i=1&s=2&d=3',
    'https://www.banxico.org.mx/cep/valida.do?i=1&s=2&d=3',
    'https://www.banxico.org.mx/cep/go?i=1&s=2',
  ]) {
    assert.throws(() => normalizeGoLink(bad), CepError, bad);
  }
});

test('extractPaymentData reads the JSON Banxico embeds in the go page', () => {
  const html = `<script>var obj = '{"tC":"T","vC":"CLAVE123","bE":"90703","bR":"40012","m":"10.50","f":"20261013","c":"012345678901234567"}';</script>`;
  assert.deepEqual(extractPaymentData(html), {
    tipoCriterio: 'T',
    criterio: 'CLAVE123',
    emisor: '90703',
    receptor: '40012',
    monto: '10.50',
    fecha: '13-10-2026',
    cuenta: '012345678901234567',
  });
});

test('extractPaymentData fails clearly when the link carries no data', () => {
  assert.throws(() => extractPaymentData('<html>var obj = null;</html>'), /no contiene datos/);
  assert.throws(() => extractPaymentData(`var obj = '{"vC":"X","f":"bad"}';`), /incompletos/);
  assert.throws(() => extractPaymentData(`var obj = '{not json}';`), /no contiene datos/);
});

test('extractBanxicoError returns the visible message, not the commented-out one', () => {
  const html = `
    <!-- <div class="info"><strong>viejo</strong></div> -->
    <div class="info" style="x"><center><strong>Operaci&oacute;n no encontrada.   Verifique.</strong></center></div>`;
  assert.equal(extractBanxicoError(html), 'Operación no encontrada. Verifique.');
  assert.equal(extractBanxicoError('<div>nada</div>'), null);
});

test('decodeEntities handles XML and numeric entities', () => {
  assert.equal(decodeEntities('A &amp; B &quot;C&quot; &lt;D&gt; &apos;E&apos; &#209;O&#xD1;'), 'A & B "C" <D> \'E\' ÑOÑ');
  // decoded in one pass, so "&amp;lt;" stays a literal "&lt;"
  assert.equal(decodeEntities('&amp;lt; &Ntilde;&uacute; &unknown;'), '&lt; Ñú &unknown;');
});

test('parseCepXml extracts beneficiary and payer data', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<SPEI_Tercero FechaOperacion="2026-10-13" Hora="16:53:22" ClaveSPEI="40012" claveRastreo="CLAVE123">
    <Beneficiario BancoReceptor="BBVA BANCOMER" Nombre="JUAN PE&#209;A &amp; CIA" TipoCuenta="3" Cuenta="1234" RFC="XAXX010101000" Concepto="PAGO" IVA="0.00" MontoPago="10.50"/>
    <Ordenante BancoEmisor="TESORED" Nombre="EMPRESA SA" TipoCuenta="40" Cuenta="5678" RFC="EMP010101AAA"/>
</SPEI_Tercero>`;
  const cep = parseCepXml(xml);
  assert.equal(cep.nombre, 'JUAN PEÑA & CIA');
  assert.equal(cep.claveRastreo, 'CLAVE123');
  assert.equal(cep.monto, '10.50');
  assert.equal(cep.fechaOperacion, '2026-10-13');
  assert.deepEqual(cep.ordenante, { nombre: 'EMPRESA SA', banco: 'TESORED', cuenta: '5678', rfc: 'EMP010101AAA' });
  assert.equal(cep.beneficiario.banco, 'BBVA BANCOMER');
});

test('parseCepXml fails when there is no beneficiary name', () => {
  assert.throws(() => parseCepXml('<?xml version="1.0"?><SPEI_Tercero/>'), /nombre del beneficiario/);
});
