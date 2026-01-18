# Playbook de Umbrales y Acciones — UISP Wireless

## KPI base por sector
- Clientes activos hora pico ≤ **30**
- SNR p50 ≥ **25 dB** (p95 ≥ 30 dB)
- MCS p50 ≥ **5** (p95 ≥ 7)
- Airtime pico ≤ **60%**
- CCQ p50 ≥ **90%**
- Retransmisiones ≤ **5%**
- Uso de canal p95 ≤ **80%**

## Límites por tecnología
### airMAX AC (5 GHz, PtMP)
- 20–40 MHz según ruido.
- Capacidad práctica:
  - 20 MHz: **120–180 Mbps** DL agregado
  - 40 MHz: **220–320 Mbps** DL agregado
- Acciones:
  - >30 clientes: dividir sector o horn 30°/45°.
  - SNR p50 <25: realineo CPE, 20 MHz, potencia balanceada.
  - MCS p50 <5: mover “peores 10” a otro sector / upgrade CPE.
  - Airtime >60%: sectorizar, QoS por abonado pesado.

### LTU (PtMP)
- Mayor eficiencia MAC que AC.
- Objetivo: **300–450 Mbps** DL por sector (40 MHz, RF sano).
- Acciones: migrar sectores ruidosos AC→LTU; planes premium (200–500 Mbps).

### 60 GHz (PtP / PtMP corto)
- Tramos ≤ 700–800 m; LOS estricto.
- PtP > **800 Mbps**; PtMP corto **200–400 Mbps** por CPE.
- Acciones: micro-POP/backhaul de sector saturado.

## Flujos REACTIVOS (ticket “lento/sin internet”)
1. Identificar abonado (CRM/NMS).
2. Outages + logs del AP 24–48 h.
3. Tráfico del sitio (5 min) en ventana del reclamo.
4. QoS/suspensión (CRM).
5. RF del cliente: SNR/MCS/CCQ.
6. Diagnóstico + acción según causa.

## Flujos PROACTIVOS
- Top-10 peores sectores (diario): airtime p95, clientes, errores, firmware.
- Anomalías de tráfico por sitio.
- Firmware drift + upgrades por lote.
- Outages fantasma (micro-cortes).
- Planner de sectorización (horn/20 MHz/migración).
- Upgrade targeting (80%+ uso plan por 3 meses, buen RF).
