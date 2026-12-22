import { config } from "../config.js";
import { Match } from "../models.js";
import { createInnings } from "./scoring.js";
import { FIXTURE_PAIRINGS, TEAMS, TEAM_BY_CODE } from "./teams.js";

export const DEMO_MATCH_ID = "demo";
export const MAX_MATCH_COUNT = FIXTURE_PAIRINGS.length;

export function matchIdForIndex(index) {
  return index === 0 ? DEMO_MATCH_ID : `match-${index + 1}`;
}

const DEFINITIONS = FIXTURE_PAIRINGS.map((teamCodes, index) => ({
  id: matchIdForIndex(index),
  index,
  teamCodes: [...teamCodes],
  teams: teamCodes.map((code) => TEAM_BY_CODE.get(code))
}));

const DEFINITION_BY_ID = new Map(DEFINITIONS.map((definition) => [definition.id, definition]));

function assertMatchCount(count) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_MATCH_COUNT) {
    throw new Error(`Match count must be a positive integer between 1 and ${MAX_MATCH_COUNT}, got "${count}"`);
  }
  return count;
}

export function registeredMatchDefinitions(count = config.matchCount) {
  return DEFINITIONS.slice(0, assertMatchCount(count));
}

export function knownMatchDefinition(id) {
  return DEFINITION_BY_ID.get(String(id)) || null;
}

export function matchDefinition(id, count = config.matchCount) {
  const definition = knownMatchDefinition(id);
  if (!definition || definition.index >= assertMatchCount(count)) return null;
  return definition;
}

export function isRegisteredMatchId(id, count = config.matchCount) {
  return matchDefinition(id, count) !== null;
}

function teamsFromCodes(teamCodes) {
  if (!Array.isArray(teamCodes) || teamCodes.length !== 2) return null;
  const teams = teamCodes.map((code) => TEAM_BY_CODE.get(code));
  if (teams.some((team) => !team) || teams[0] === teams[1]) return null;
  return teams;
}

export function teamsForMatch(match) {
  if (typeof match === "string") {
    const definition = knownMatchDefinition(match);
    return definition ? definition.teams : TEAMS;
  }
  const fromCodes = match ? teamsFromCodes(match.teamCodes) : null;
  if (fromCodes) return fromCodes;
  const definition = match ? knownMatchDefinition(match._id) : null;
  return definition ? definition.teams : TEAMS;
}

async function backfillTeamCodes(match, definition) {
  if (!definition || teamsFromCodes(match.teamCodes)) return match;
  match.teamCodes = [...definition.teamCodes];
  try {
    await match.save();
  } catch (error) {
    if (error && error.name === "VersionError") {
      const fresh = await Match.findById(match._id);
      if (fresh) return fresh;
    }
    throw error;
  }
  return match;
}

export async function ensureMatch(id, count = config.matchCount) {
  const matchId = String(id);
  const definition = matchDefinition(matchId, count);
  if (!definition) return null;
  const existing = await Match.findById(matchId);
  if (existing) return backfillTeamCodes(existing, definition);
  try {
    return await Match.create({
      _id: definition.id,
      teamCodes: [...definition.teamCodes],
      innings: createInnings(1, 0)
    });
  } catch (error) {
    if (error && error.code === 11000) {
      const raced = await Match.findById(matchId);
      if (raced) return backfillTeamCodes(raced, definition);
    }
    throw error;
  }
}

export async function ensureDemoMatch() {
  return ensureMatch(DEMO_MATCH_ID);
}

export async function ensureRegisteredMatches(count = config.matchCount) {
  const matches = [];
  for (const definition of registeredMatchDefinitions(count)) {
    matches.push(await ensureMatch(definition.id, count));
  }
  return matches;
}
