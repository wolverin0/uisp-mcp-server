# UISP Agent RAG + Playbook Kit

Este kit te deja listo:
1) **RAG** para documentaciones (`swagger.json` del NMS y `unmscrm.apib` del CRM):
   - `chunker.py`: script para trocear docs y generar un índice `.jsonl` con metadatos.
   - `rag_config.json`: parámetros de chunking y campos de metadatos.
   - `schemas/diagnosis_schema.json`: esquema de respuesta estándar para tu bot/agent.
2) **Playbook de umbrales y acciones** por tecnología (AC/LTU/60G) y flujos operativos (reactivo y proactivo).

## Cómo usar
1) Copiá tus archivos a `./docs/`:
   - `./docs/swagger.json` (NMS)
   - `./docs/unmscrm.apib` (CRM)
2) Ejecutá el chunker:
```bash
python rag/chunker.py   --input ./docs/swagger.json ./docs/unmscrm.apib   --out ./rag/index.jsonl   --tag NMS CRM
```
3) Subí `rag/index.jsonl` a tu base de embeddings (o usalo con FAISS/Chroma) usando el contenido como texto y los metadatos para filtrado.
4) En el agente, antes de llamar un endpoint, hace:
   - Búsqueda en RAG por `tag` (NMS/CRM) + `path`/`operationId` si lo sabés, o por similitud semántica.
   - Tomá el *payload/params/response* de los chunks, **no** de memoria.
5) Usa `playbook/thresholds.md` para diagnósticos consistentes en todos los sectores y tickets.

> Seguridad: **No** indizar credenciales. Este índice sólo debe contener documentación, no tokens.
