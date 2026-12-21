import { config } from "../config.js";
import { AiQuota } from "../models.js";

const TIMEOUT_MS = 2500;
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 60000;

let consecutiveFailures = 0;
let breakerOpenUntil = 0;

export function numbersIn(text) {
  const matches = String(text).match(/-?\d+(?:\.\d+)?/g) || [];
  return matches.map((value) => String(Number(value)));
}

export function validateNumbers(text, factNumbers) {
  const allowed = new Set([...factNumbers].map((value) => String(Number(value))));
  return numbersIn(text).every((value) => {
    if (allowed.has(value)) return true;
    if (value.includes(".")) {
      const [whole, fraction] = value.split(".");
      return allowed.has(whole) && allowed.has(String(Number(fraction)));
    }
    return false;
  });
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function claimQuota() {
  const cap = config.ai.dailyCap;
  if (cap <= 0) return false;
  try {
    const doc = await AiQuota.findOneAndUpdate(
      { _id: todayKey(), calls: { $lt: cap } },
      { $inc: { calls: 1 } },
      { upsert: true, returnDocument: "after" }
    );
    return Boolean(doc);
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(prompt) {
  const response = await fetchWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.ai.groqKey}`
    },
    body: JSON.stringify({
      model: config.ai.groqModel,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.4,
      max_tokens: 160
    })
  });
  if (!response.ok) throw new Error(`Groq ${response.status}`);
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Groq empty response");
  return text;
}

async function callGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.ai.geminiModel}:generateContent`;
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.ai.geminiKey
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 160 }
    })
  });
  if (!response.ok) throw new Error(`Gemini ${response.status}`);
  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini empty response");
  return text;
}

export function hasLlmKey() {
  return Boolean(config.ai.groqKey || config.ai.geminiKey);
}

export async function llmComplete(prompt) {
  try {
    if (!hasLlmKey()) return null;
    if (Date.now() < breakerOpenUntil) return null;
    if (!(await claimQuota())) return null;
    const providers = [];
    if (config.ai.groqKey) providers.push(callGroq);
    if (config.ai.geminiKey) providers.push(callGemini);
    for (const provider of providers) {
      try {
        const text = await provider(prompt);
        consecutiveFailures = 0;
        return text;
      } catch {
        continue;
      }
    }
    consecutiveFailures += 1;
    if (consecutiveFailures >= BREAKER_THRESHOLD) {
      breakerOpenUntil = Date.now() + BREAKER_OPEN_MS;
      consecutiveFailures = 0;
    }
    return null;
  } catch {
    return null;
  }
}

export async function aiStatus() {
  let calls = 0;
  try {
    const doc = await AiQuota.findById(todayKey());
    calls = doc?.calls || 0;
  } catch {
    calls = 0;
  }
  return {
    mode: hasLlmKey() ? "llm" : "template",
    providers: {
      groq: Boolean(config.ai.groqKey),
      gemini: Boolean(config.ai.geminiKey)
    },
    quota: {
      date: todayKey(),
      calls,
      cap: config.ai.dailyCap,
      remaining: Math.max(config.ai.dailyCap - calls, 0)
    },
    circuitBreakerOpen: Date.now() < breakerOpenUntil
  };
}
