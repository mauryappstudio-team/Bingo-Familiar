// @ts-check
/**
 * Catálogo de funciones (§4.3) como funciones puras de (deps, uid, data).
 * `index.js` las expone como callables; las pruebas las usan con memory-db.
 */
import { claimPrize } from "./claims.js";
import { createRoom, ensureHost, joinRoom, leaveRoom, removeMember, renameMember } from "./rooms.js";
import { callNumber, endRound, finalizeRound, newRound, resumeDealing, updateSettings } from "./rounds.js";

export const HANDLERS = Object.freeze({
  createRoom,
  joinRoom,
  renameMember,
  leaveRoom,
  removeMember,
  ensureHost,
  updateSettings,
  newRound,
  resumeDealing,
  callNumber,
  claimPrize,
  endRound,
  finalizeRound,
});
