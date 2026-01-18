# Workflows del Agente (RAG + NMS/CRM)

## Búsqueda RAG
- Filtrar por `tag` (NMS/CRM) y por `path`/`operationId` si lo sabés.
- Si no hay coincidencia exacta, similitud semántica del texto del chunk.

## Reactivo — Ticket “Lento/Sin Internet”
1) `GET /sites?ucrmDetails=true` → site/abonado.
2) `GET /outages?deviceId&inProgress=true` + `GET /logs?deviceId&level=error&period=48h`.
3) `GET /sites/traffic?from&to&granularity=fiveMinutes`.
4) `GET /nms/subscriber` (QoS/suspensión).
5) RF por cliente (MCP `clients_on_ap`).
6) Responder con `schemas/diagnosis_schema.json`.

## Proactivo — Top-10 Peores Sectores
1) `GET /devices` (rol=ap) → inventario.
2) `GET /sites/traffic` p95 por sitio/sector.
3) `GET /outages` 24h.
4) `GET /firmwares` / `GET /tasks`.
5) Ranking por score (airtime + clientes + outages + firmware).
