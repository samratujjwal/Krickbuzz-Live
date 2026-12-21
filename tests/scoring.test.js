import { describe, expect, it } from "vitest";
import { applyOutcome, createInnings, oversText } from "../server/src/engine/scoring.js";

const dot = { batRuns: 0, extraType: "none", extraRuns: 0, wicket: false };
const single = { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };
const wide = { batRuns: 0, extraType: "wide", extraRuns: 1, wicket: false };
const wicket = { batRuns: 0, extraType: "none", extraRuns: 0, wicket: true };

describe("scoring engine", () => {
  it("counts legal balls only for overs", () => {
    let state = createInnings();
    state = applyOutcome(state, wide).state;
    expect(state.runs).toBe(1);
    expect(state.legalBalls).toBe(0);
    state = applyOutcome(state, dot).state;
    expect(oversText(state.legalBalls)).toBe("0.1");
  });

  it("ends the over after six legal balls and swaps ends", () => {
    let state = createInnings();
    const striker = state.strikerIndex;
    for (let i = 0; i < 6; i += 1) state = applyOutcome(state, dot).state;
    expect(oversText(state.legalBalls)).toBe("1.0");
    expect(state.thisOver).toEqual([]);
    expect(state.strikerIndex).not.toBe(striker);
  });

  it("brings in the next batter after a wicket", () => {
    const { state, ball } = applyOutcome(createInnings(), wicket);
    expect(state.wickets).toBe(1);
    expect(state.strikerIndex).toBe(2);
    expect(ball.wicket).toBe(true);
  });

  it("ends a chase when the target is reached", () => {
    const state = { ...createInnings(2, 1, 2), runs: 1 };
    const result = applyOutcome(state, single);
    expect(result.state.runs).toBe(2);
    expect(result.inningsComplete).toBe(true);
  });
});
