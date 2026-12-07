// @ts-check
/**
 * Reclamo de premios con política sameBall y ventanas (§8, X4, O3). Entrega 1D.
 * El cartón se lee del nodo privado en el servidor: el cliente nunca lo envía.
 */
import { applyClaim } from "../shared/bingo-engine.js";
import { isValidCard } from "../shared/bingo-core.js";
import { fromFail } from "./lib/errors.js";
import { loadRoom, runLive } from "./lib/room.js";
import * as v from "./lib/validate.js";

/** @typedef {import("./lib/room.js").Deps} Deps */

/**
 * claimPrize({roomId, roundKey, type}) → {won, points, completionBall, windowClosesAt, …}
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function claimPrize(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const roundKey = v.roundKey(input.roundKey);
  const type = v.prizeType(input.type);
  await loadRoom(deps, roomId, uid);
  const raw = await deps.db.get(`roomPrivate/${roomId}/cards/${roundKey}/${uid}`);
  const card = isValidCard(raw) ? raw : null;
  const now = deps.now();
  const { live } = await runLive(deps, roomId, (l) => applyClaim(l, uid, roundKey, type, card, now));
  const prize = live.round?.prizes[type];
  const winner = live.roundKey === roundKey ? prize?.winners[uid] : undefined;
  if (winner) {
    return {
      won: true,
      type,
      points: winner.points,
      completionIndex: winner.completionIndex,
      completionBall: winner.completionBall,
      windowBall: prize?.windowBall ?? null,
      windowClosesAt: prize?.windowClosesAt ?? null,
      score: live.scores[uid] ?? 0,
      roundKey: live.roundKey,
      rev: live.rev,
    };
  }
  const r = applyClaim(live, uid, roundKey, type, card, now);
  throw r.ok ? fromFail({ ok: false, code: "aborted", reason: "retry" }) : fromFail(r);
}
