# Oyen Sweater Agent — Fly.io Hack-mas 2026

Personal agent for a phone-only Indonesian cartoon creator. Type an idea
("Besok Oyen jualan nastar, Ayam ngambek lagi"), it recalls the relevant past
episodes and drafts the next 25-second episode — new angle, proven voting
format, caption ready to paste. Gloriously tacky sweater UI included.

## How it meets the rules
- Runs on a Fly.io **Sprite** (plain Node, zero dependencies: `node server.mjs`).
- Uses a **Sprites connector**: Pinecone hosted rerank (`bge-reranker-v2-m3`)
  ranks episode memory through the connector gateway. The API key never
  enters the Sprite — no `Authorization` header is sent by this code.
- Built during Hack-mas (26 Dec 2026 – 1 Jan 2027).

## Run
```sh
node server.mjs          # http://localhost:8080
```
Without connectors it still works on the local seed memory (ep.1–10, only
real recorded view counts — nothing invented).

## Connect Pinecone inside the Sprite
```sh
sprite-env connectors find pinecone   # copy connector.gateway_base_url
PINECONE_GATEWAY_URL=<gateway_base_url> node server.mjs
```
Optional model connector (OpenAI-compatible Custom API connector):
`MODEL_GATEWAY_URL=<gateway_base_url> MODEL_NAME=<model> node server.mjs`

## Connect Box inside the Sprite
Box connector (OAuth) saves the drafted script + caption as a text file:
```sh
sprite-env connectors find box        # copy connector.gateway_base_url
BOX_GATEWAY_URL=<gateway_base_url> node server.mjs
```
Uploads go to `<gateway>/upload/files/content`; the Box token stays in the
gateway and never enters the Sprite.
