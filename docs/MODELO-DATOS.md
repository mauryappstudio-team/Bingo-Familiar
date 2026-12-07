# Modelo de datos — Realtime Database

**Estado:** Etapas 1B–1D. Las rutas las escriben las Cloud Functions de `functions/` (ver `docs/ENTREGA-1C-1F.md`).
**Referencias:** `docs/especificacion/` (v3 → anexo v3.1 → observaciones O1–O6; prevalece el más reciente).

```
config/                                  { maintenance: bool, minClientVersion, limits }   lectura: autenticado
rooms/{roomId}/                                                                              lectura: miembro activo
  meta/        { hostUid, code, state: "pending"|"active", createdAt, expiresAt,
                 schemaVersion: 3, visibility, mode, locale, maxPlayers }                    escritura: solo servidor
  members/{uid}/ { name, joinedAt, role (informativo), cosmetics (reservado) }               escritura: solo servidor
  presence/{uid}/                                                                            escritura: el propio uid
    slots/{s0..s4}/ { at: número ≤ ahora, tab: [A-Za-z0-9_-]{8,24} }
    lastSeen       número ≤ ahora
  live/        {                                                                             escritura: solo servidor
    rev, roundId, roundKey ("r0001"), phase,
    host:   { uid, epoch },                    ← autoridad del anfitrión (X3)
    roster: { uid: "active"|"left"|"removed" },← autoridad de membresía (O2)
    nextSettings, round: { settings, called, calledCount, prizes, closing, historyState, … },
    scores: { uid: porotos }                   ← solo crecen; nunca se transfieren
  }
  history/{roundKey}/ …                                                                      escritura: solo servidor
roomPrivate/{roomId}/
  cards/{roundKey}/{uid}   [[5 números] × 5]                                                 lectura: el propio uid, ronda actual
  seeds/{roundKey}         semilla secreta                                                   sin lectura
userRooms/{uid}/current    { roomId, code, joinedAt }                                        lectura: el propio uid
roomCodes/{CODE}           { roomId, state, expiresAt }                                      sin lectura (índice: expiresAt)
rateLimits/ · idempotency/                                                                   sin acceso de clientes
RESERVADAS (sin acceso): profiles/ users/ xpEvents/ inventory/ catalog/ purchases/ publicRooms/ tournaments/
```

## Notas

- **Salas heredadas** del modelo anterior (`rooms/{CÓDIGO}` con `players`, `balance`, etc.) no tienen `meta/state` ni `live/roster`, así que las reglas nuevas las dejan **inaccesibles** (prueba N27). No se borran sin autorización.
- **Valores primitivos:** `presence/{uid}` y `slots` deben ser objetos (N25).
- **`roundKey`** es texto con relleno (`r0001`): las reglas comparan texto con texto.
- **Objetos vacíos:** RTDB no los guarda; el código del servidor y del cliente normalizará los nodos ausentes (`normalizeLive`, entrega 1D).

## Detalle de `live` implementado (1C–1D)

```
live/ { schemaVersion, rev, roundId, roundKey, phase,
        host: { uid, epoch },                  roster: { uid: "active"|"left"|"removed" },
        joinOrder: { uid: n }, seq,            nextSettings, scores: { uid: porotos },
        round: { settings, called[], calledCount, lastCallAt, dealingStartedAt, startedAt,
                 prizes: { fig1|fig2|full: { status, windowIndex, windowBall, windowClosesAt,
                           winners: { uid: { points, completionIndex, completionBall, claimedAt } } } },
                 closing: { reason, closesAt }, finishedAt, historyState: "pending"|"written" } }
idempotency/{uid}/createRoom/{requestId}  { state, startedAt, roomId, code, lease: { owner, until }, doneAt }
rateLimits/{uid}/{createRoom|joinRoom}    { start, count }
```

Cartón: `card[c][r]` por columnas (B-I-N-G-O); la casilla libre central vale `0`.
