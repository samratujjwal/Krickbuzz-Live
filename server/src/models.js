import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ["fan", "admin"], default: "fan" },
  totalPoints: { type: Number, default: 0, index: true },
  previousRank: { type: Number, default: null }
}, { timestamps: true });

const inningsSchema = new mongoose.Schema({
  number: { type: Number, default: 1 },
  battingTeamIndex: { type: Number, default: 0 },
  runs: { type: Number, default: 0 },
  wickets: { type: Number, default: 0 },
  legalBalls: { type: Number, default: 0 },
  strikerIndex: { type: Number, default: 0 },
  nonStrikerIndex: { type: Number, default: 1 },
  nextBatterIndex: { type: Number, default: 2 },
  bowlerIndex: { type: Number, default: 10 },
  thisOver: { type: [String], default: [] },
  target: { type: Number, default: null },
  lastWicket: { type: String, default: null }
}, { _id: false });

function inningsScoreFields() {
  return {
    teamCode: { type: String, required: true },
    teamName: { type: String, required: true },
    runs: { type: Number, required: true },
    wickets: { type: Number, default: null },
    legalBalls: { type: Number, default: null },
    overs: { type: String, default: null }
  };
}

function matchResultFields() {
  return {
    matchId: { type: String, required: true },
    matchNumber: { type: Number, required: true },
    teamCodes: { type: [String], required: true },
    innings: {
      type: [new mongoose.Schema(inningsScoreFields(), { _id: false })],
      required: true
    },
    winnerCode: { type: String, default: null },
    tied: { type: Boolean, required: true },
    marginType: { type: String, enum: ["runs", "wickets", "tie"], required: true },
    marginValue: { type: Number, required: true },
    target: { type: Number, required: true },
    resultText: { type: String, required: true },
    completedAt: { type: Date, required: true }
  };
}

const matchResultSchema = new mongoose.Schema(matchResultFields(), {
  timestamps: true,
  collection: "matchResults"
});

matchResultSchema.index({ matchId: 1, matchNumber: 1 }, { unique: true });
matchResultSchema.index({ completedAt: -1 });

const matchSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  teamCodes: {
    type: [String],
    default: undefined,
    validate: {
      validator: (value) => value === undefined || value.length === 2,
      message: "teamCodes must contain exactly two team codes"
    }
  },
  matchNumber: { type: Number, default: 1 },
  status: { type: String, enum: ["live", "innings_break", "completed"], default: "live" },
  breakTicksLeft: { type: Number, default: 0 },
  result: { type: String, default: null },
  currentSeq: { type: Number, default: 0 },
  innings: { type: inningsSchema, default: () => ({}) },
  firstInningsScore: { type: String, default: null },
  firstInnings: {
    type: new mongoose.Schema(inningsScoreFields(), { _id: false }),
    default: null
  },
  pendingResult: {
    type: new mongoose.Schema(matchResultFields(), { _id: false }),
    default: null
  }
}, { timestamps: true });

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  matchNumber: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  ballInOver: { type: Number, required: true },
  legal: { type: Boolean, required: true },
  runs: { type: Number, required: true },
  batRuns: { type: Number, default: 0 },
  extraType: { type: String, enum: ["none", "wide", "noball"], default: "none" },
  extraRuns: { type: Number, default: 0 },
  wicket: { type: Boolean, default: false },
  batter: { type: String, required: true },
  bowler: { type: String, required: true },
  commentary: { type: String, required: true },
  commentarySource: { type: String, enum: ["template", "llm"], default: "template" },
  scoreAfter: {
    runs: Number,
    wickets: Number,
    legalBalls: Number
  }
}, { timestamps: true });

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, over: 1 });

const predictionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  matchId: { type: String, required: true },
  matchNumber: { type: Number, required: true, default: 1 },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  bucket: { type: String, enum: ["0-5", "6-10", "11+"], required: true },
  runsScored: { type: Number, default: null },
  points: { type: Number, default: 0 },
  status: { type: String, enum: ["open", "locked", "scored"], default: "open" }
}, { timestamps: true });

predictionSchema.index({ userId: 1, matchId: 1, matchNumber: 1, innings: 1, over: 1 }, { unique: true });

const chatMessageSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  name: { type: String, required: true },
  text: { type: String, required: true, maxlength: 280 }
}, { timestamps: true });

chatMessageSchema.index({ matchId: 1, createdAt: 1 });

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  value: { type: Number, default: 0 }
});

const aiQuotaSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  calls: { type: Number, default: 0 }
});

export const AiQuota = mongoose.models.AiQuota || mongoose.model("AiQuota", aiQuotaSchema);
export const User = mongoose.models.User || mongoose.model("User", userSchema);
export const Match = mongoose.models.Match || mongoose.model("Match", matchSchema);
export const MatchResult = mongoose.models.MatchResult || mongoose.model("MatchResult", matchResultSchema);
export const Ball = mongoose.models.Ball || mongoose.model("Ball", ballSchema);
export const Prediction = mongoose.models.Prediction || mongoose.model("Prediction", predictionSchema);
export const ChatMessage = mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);
export const Counter = mongoose.models.Counter || mongoose.model("Counter", counterSchema);
