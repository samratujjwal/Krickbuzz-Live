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

const matchSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  matchNumber: { type: Number, default: 1 },
  status: { type: String, enum: ["live", "innings_break", "completed"], default: "live" },
  breakTicksLeft: { type: Number, default: 0 },
  result: { type: String, default: null },
  currentSeq: { type: Number, default: 0 },
  innings: { type: inningsSchema, default: () => ({}) },
  firstInningsScore: { type: String, default: null }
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
export const Ball = mongoose.models.Ball || mongoose.model("Ball", ballSchema);
export const Prediction = mongoose.models.Prediction || mongoose.model("Prediction", predictionSchema);
export const ChatMessage = mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);
export const Counter = mongoose.models.Counter || mongoose.model("Counter", counterSchema);
