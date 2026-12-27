# CEP Extractor

Paste a Banxico CEP link (`https://www.banxico.org.mx/cep/go?i=...&s=...&d=...`) and get the beneficiary name, plus the CEP XML. Several links can be pasted at once (one per line) and exported as CSV.

## Run

Requires Node 20+. No dependencies.

```bash
npm start            # http://127.0.0.1:3000
PORT=8080 HOST=0.0.0.0 npm start   # expose on the network
npm test
```

Docker:

```bash
docker build -t cep-extractor .
docker run -p 127.0.0.1:3000:3000 cep-extractor   # only reachable from this computer
```

## How it works

The browser can't call Banxico directly (CORS and session cookies), so the small Node server does it:

1. `GET` the go link. Banxico decrypts the `d` parameter server-side and embeds the payment data (clave de rastreo, banks, amount, date, account) as JSON in the page.
2. `POST /cep/valida.do` with that data, the same request the "Descargar CEP" button sends.
3. `GET /cep/descarga.do?formato=XML` with the session cookies from the previous steps, then read `Beneficiario@Nombre` from the XML.

The server only fetches `www.banxico.org.mx/cep/go` links; any other URL is rejected.

## Caveats

- This scrapes Banxico's public CEP page; it is not an official API. If Banxico changes the page, step 1 is the most likely to break and the app will show "El enlace no contiene datos del pago".
- A CEP exists only after SPEI settles the payment. "Operación no encontrada" right after a transfer usually means try again later.
- There is no authentication. The CEP contains names, accounts and RFCs, so only expose it on a trusted network.

## License

[MIT](LICENSE)
