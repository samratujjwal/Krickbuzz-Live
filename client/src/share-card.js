export const SHARE_CARD_SIZE = 1080;

const INK = "#0e241a";
const PITCH = "#0b6b3a";
const PITCH_DARK = "#08522c";
const LIVE_RED = "#d92d20";
const AMBER = "#e8a100";
const SOFT = "#e7f0e9";
const MUTED_ON_INK = "#b2cdbc";
const LINE_ON_INK = "#355144";
const PANEL_ON_INK = "#143326";
const WHITE = "#ffffff";

function teamByCode(match, code) {
  const teams = match && Array.isArray(match.teams) ? match.teams : [];
  return teams.find((team) => team && team.code === code) || { code: code || "", name: code || "" };
}

function inningsLabel(innings) {
  return innings === 2 ? "2nd innings" : "1st innings";
}

function formatNetRunRate(value) {
  const rounded = Number((Number(value) || 0).toFixed(3));
  if (rounded === 0) return "0.000";
  const sign = rounded > 0 ? "+" : "-";
  return `${sign}${Math.abs(rounded).toFixed(3)}`;
}

function isLegalBall(ball) {
  if (ball.legal !== undefined && ball.legal !== null) return Boolean(ball.legal);
  return ball.extraType !== "wide" && ball.extraType !== "noball";
}

function sameDelivery(a, b) {
  return a.over === b.over &&
    a.ballInOver === b.ballInOver &&
    isLegalBall(a) === isLegalBall(b) &&
    a.batter === b.batter &&
    (Number(a.batRuns) || 0) === (Number(b.batRuns) || 0) &&
    (a.extraType || "none") === (b.extraType || "none");
}

export function deriveTopScorer(match, balls) {
  if (!match || !Array.isArray(balls) || balls.length === 0) return null;
  const expectedLegalBalls = match.score ? Number(match.score.legalBalls) : NaN;
  if (!Number.isFinite(expectedLegalBalls) || expectedLegalBalls < 0) return null;
  const inningsBalls = balls.filter((ball) =>
    ball &&
    ball.matchNumber === match.matchNumber &&
    ball.innings === match.innings
  );
  if (inningsBalls.length === 0) return null;
  const bySeq = new Map();
  for (const ball of inningsBalls) {
    const seq = Number(ball.seq);
    if (!Number.isInteger(seq)) return null;
    const existing = bySeq.get(seq);
    if (existing) {
      if (!sameDelivery(existing, ball)) return null;
      continue;
    }
    bySeq.set(seq, ball);
  }
  const ordered = [...bySeq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
  for (let index = 1; index < ordered.length; index += 1) {
    if (Number(ordered[index].seq) !== Number(ordered[index - 1].seq) + 1) return null;
  }
  let legalBefore = 0;
  for (const ball of ordered) {
    const expectedOver = Math.floor(legalBefore / 6) + 1;
    const expectedBallInOver = (legalBefore % 6) + 1;
    if (ball.over !== expectedOver || ball.ballInOver !== expectedBallInOver) return null;
    if (isLegalBall(ball)) legalBefore += 1;
  }
  if (legalBefore !== expectedLegalBalls) return null;
  const byBatter = new Map();
  for (const ball of ordered) {
    if (!ball.batter) continue;
    const entry = byBatter.get(ball.batter) || {
      name: ball.batter,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0
    };
    entry.runs += Number(ball.batRuns) || 0;
    if (ball.extraType !== "wide") entry.balls += 1;
    if (ball.batRuns === 4) entry.fours += 1;
    if (ball.batRuns === 6) entry.sixes += 1;
    byBatter.set(ball.batter, entry);
  }
  const ranked = [...byBatter.values()]
    .filter((entry) => entry.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name));
  return ranked.length ? ranked[0] : null;
}

function summaryTopScorer(match, summary) {
  if (!match || !summary || !summary.topScorer) return null;
  if (summary.matchNumber !== match.matchNumber) return null;
  const top = summary.topScorer;
  return {
    name: top.name,
    runs: Number(top.runs) || 0,
    balls: Number(top.balls) || 0,
    fours: Number(top.fours) || 0,
    sixes: Number(top.sixes) || 0,
    label: summary.innings === match.innings
      ? "Top scorer"
      : `Top scorer · ${inningsLabel(summary.innings)}`
  };
}

function summaryBestBowler(match, summary) {
  if (!match || !summary || !summary.bestBowler) return null;
  if (summary.matchNumber !== match.matchNumber) return null;
  const best = summary.bestBowler;
  return {
    name: best.name,
    wickets: Number(best.wickets) || 0,
    runsConceded: Number(best.runsConceded) || 0,
    overs: best.overs,
    label: summary.innings === match.innings
      ? "Best bowler"
      : `Best bowler · ${inningsLabel(summary.innings)}`
  };
}

export function buildShareCardModel({ match, balls = [], summary = null, table = [] } = {}) {
  if (!match || !match.score || !Array.isArray(match.teams) || match.teams.length < 2) return null;
  const battingTeam = teamByCode(match, match.battingTeam);
  const bowlingTeam = teamByCode(match, match.bowlingTeam);
  const score = match.score;
  const runs = Number(score.runs) || 0;
  const wickets = Number(score.wickets) || 0;
  const resultLine = match.result ? String(match.result) : null;
  const atResult = Boolean(resultLine && match.innings === 1 && (Number(score.legalBalls) || 0) === 0);
  const statusLabel = atResult
    ? "RESULT"
    : match.status === "innings_break"
      ? "INNINGS BREAK"
      : match.status === "completed"
        ? "RESULT"
        : "LIVE";
  const chaseDecided = Boolean(score.target) &&
    (match.status === "completed" ||
      (score.runsNeeded !== null && score.runsNeeded !== undefined && Number(score.runsNeeded) <= 0));
  const contextLine = atResult
    ? resultLine
    : chaseDecided
      ? `Target ${score.target} · CRR ${score.crr}`
      : score.target
        ? `Need ${score.runsNeeded} off ${score.ballsLeft} balls · CRR ${score.crr}`
        : match.status === "completed"
          ? `CRR ${score.crr}`
          : score.projected !== null && score.projected !== undefined
            ? `CRR ${score.crr} · Projected ${score.projected}`
            : `CRR ${score.crr}`;
  const fromSummary = summaryTopScorer(match, summary);
  const derived = fromSummary ? null : deriveTopScorer(match, balls);
  const topScorer = fromSummary || (derived ? { ...derived, label: "Top scorer so far" } : null);
  const bestBowler = summaryBestBowler(match, summary);
  const highlights = summary && summary.matchNumber === match.matchNumber && Array.isArray(summary.highlights)
    ? summary.highlights.map((entry) => entry && entry.text).filter(Boolean).slice(0, 3)
    : [];
  const summaryLine = resultLine && !atResult
    ? resultLine
    : highlights.length
      ? highlights[0]
      : null;
  const pointsRows = (Array.isArray(table) ? table : [])
    .filter((row) => row && typeof row === "object")
    .slice(0, 6)
    .map((row, index) => ({
      position: Number(row.position) || index + 1,
      teamCode: row.teamCode || "",
      teamName: row.teamName || row.teamCode || "",
      played: Number(row.played) || 0,
      won: Number(row.won) || 0,
      lost: Number(row.lost) || 0,
      tied: Number(row.tied) || 0,
      points: Number(row.points) || 0,
      netRunRate: Number(row.netRunRate) || 0,
      netRunRateLine: formatNetRunRate(row.netRunRate),
      highlight: Boolean(row.teamCode) &&
        (row.teamCode === battingTeam.code || row.teamCode === bowlingTeam.code)
    }));
  const teams = match.teams.map((team) => {
    const entry = team && typeof team === "object" ? team : {};
    const code = entry.code || "";
    return { code, name: entry.name || code };
  });
  const scoreLine = `${runs}/${wickets}`;
  const oversLine = `${score.overs} ov`;
  const model = {
    brand: "Krikbuzz Live",
    matchId: match.id || "",
    matchNumber: match.matchNumber,
    teams,
    matchLabel: `${teams[0].name} vs ${teams[1].name}`,
    battingTeam: { code: battingTeam.code, name: battingTeam.name },
    bowlingTeam: { code: bowlingTeam.code, name: bowlingTeam.name },
    innings: match.innings,
    inningsLabel: inningsLabel(match.innings),
    status: match.status || "",
    statusLabel,
    runs,
    wickets,
    scoreLine,
    overs: score.overs,
    oversLine,
    contextLine,
    firstInningsLine: match.firstInningsScore ? `1st innings: ${match.firstInningsScore}` : null,
    resultLine,
    summaryLine,
    highlights,
    topScorer: topScorer
      ? {
          ...topScorer,
          line: `${topScorer.name} ${topScorer.runs} off ${topScorer.balls}`
        }
      : null,
    bestBowler: bestBowler
      ? {
          ...bestBowler,
          line: `${bestBowler.name} ${bestBowler.wickets}/${bestBowler.runsConceded} in ${bestBowler.overs} ov`
        }
      : null,
    atCrease: match.striker
      ? {
          striker: match.striker,
          nonStriker: match.nonStriker || "",
          bowler: match.bowler || "",
          line: `${match.striker}* · ${match.nonStriker || ""}`
        }
      : null,
    thisOver: Array.isArray(match.thisOver) ? [...match.thisOver] : [],
    pointsRows
  };
  if (atResult) {
    model.shareText = `${resultLine} — ${model.matchLabel}, on Krikbuzz Live`;
    model.fileName = match.matchNumber !== null && match.matchNumber !== undefined &&
        Number.isFinite(Number(match.matchNumber))
      ? `krikbuzz-match-${match.matchNumber}-result.png`
      : "krikbuzz-result.png";
  } else if (statusLabel === "RESULT" && resultLine) {
    model.shareText = `${model.battingTeam.code} ${scoreLine} (${oversLine}) — ${resultLine}, on Krikbuzz Live`;
    model.fileName = `krikbuzz-${String(model.battingTeam.code || "match").toLowerCase()}-${runs}-${wickets}.png`;
  } else {
    model.shareText = `${model.battingTeam.code} ${scoreLine} (${oversLine}) — ${model.matchLabel}, live on Krikbuzz Live`;
    model.fileName = `krikbuzz-${String(model.battingTeam.code || "match").toLowerCase()}-${runs}-${wickets}.png`;
  }
  return model;
}

function setFont(ctx, weight, size, condensed = false) {
  ctx.font = `${weight} ${size}px ${condensed ? '"Barlow Condensed", ' : ""}"Barlow", sans-serif`;
}

function fitFontSize(ctx, text, weight, startSize, maxWidth, condensed = false, minSize = 24) {
  let size = startSize;
  setFont(ctx, weight, size, condensed);
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 4;
    setFont(ctx, weight, size, condensed);
  }
  return size;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines) {
    const joined = lines.join(" ");
    if (joined.length < String(text || "").length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1).trimEnd();
      }
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.arcTo(x + width, y, x + width, y + radius, radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
  ctx.lineTo(x + radius, y + height);
  ctx.arcTo(x, y + height, x, y + height - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function drawChip(ctx, chip, cx, cy, radius = 30) {
  const label = String(chip);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  if (label === "W") ctx.fillStyle = LIVE_RED;
  else if (label === "4") ctx.fillStyle = PITCH;
  else if (label === "6") ctx.fillStyle = AMBER;
  else ctx.fillStyle = WHITE;
  ctx.fill();
  ctx.fillStyle = label === "6" ? INK : label === "W" || label === "4" ? WHITE : INK;
  setFont(ctx, 700, Math.max(10, Math.round(label.length > 1 ? radius * 0.8 : radius)));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, cy + 2);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
}

export function drawShareCard(ctx, model) {
  const size = SHARE_CARD_SIZE;
  const pad = 72;
  const width = size - pad * 2;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = PITCH;
  ctx.fillRect(0, 0, size, 14);
  ctx.fillStyle = AMBER;
  ctx.fillRect(0, 14, 216, 8);

  ctx.textAlign = "left";
  ctx.fillStyle = WHITE;
  fitFontSize(ctx, model.brand.toUpperCase(), 700, 58, 560, true);
  ctx.fillText(model.brand.toUpperCase(), pad, 112);

  setFont(ctx, 700, 30);
  const statusWidth = ctx.measureText(model.statusLabel).width + 64;
  const statusX = size - pad - statusWidth;
  roundedRect(ctx, statusX, 62, statusWidth, 52, 26);
  ctx.strokeStyle = LINE_ON_INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(statusX + 30, 88, 10, 0, Math.PI * 2);
  ctx.fillStyle = model.statusLabel === "LIVE" ? LIVE_RED : AMBER;
  ctx.fill();
  ctx.fillStyle = model.statusLabel === "LIVE" ? WHITE : SOFT;
  ctx.fillText(model.statusLabel, statusX + 50, 99);

  ctx.fillStyle = MUTED_ON_INK;
  fitFontSize(ctx, model.matchLabel, 600, 42, width, false, 30);
  ctx.fillText(model.matchLabel, pad, 172);

  ctx.fillStyle = MUTED_ON_INK;
  setFont(ctx, 700, 60, true);
  ctx.fillText(model.battingTeam.code, pad, 262);
  const codeWidth = ctx.measureText(model.battingTeam.code).width;
  ctx.fillStyle = SOFT;
  setFont(ctx, 600, 34);
  ctx.fillText(`· ${model.inningsLabel}`, pad + codeWidth + 18, 262);

  ctx.fillStyle = WHITE;
  fitFontSize(ctx, model.scoreLine, 700, 228, 560, true, 120);
  ctx.fillText(model.scoreLine, pad - 6, 462);

  const sideX = pad + 590;
  ctx.fillStyle = WHITE;
  setFont(ctx, 700, 58);
  ctx.fillText(model.oversLine, sideX, 336);
  ctx.fillStyle = MUTED_ON_INK;
  setFont(ctx, 600, 32);
  const contextLines = wrapLines(ctx, model.contextLine, size - pad - sideX, 2);
  contextLines.forEach((line, index) => {
    ctx.fillText(line, sideX, 388 + index * 40);
  });
  if (model.thisOver.length > 0) {
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 700, 24);
    ctx.fillText("THIS OVER", sideX, 466);
    const chipCount = model.thisOver.length;
    const chipAreaWidth = size - pad - sideX;
    const chipSlot = Math.min(68, Math.floor(chipAreaWidth / chipCount));
    const chipRadius = Math.max(6, Math.min(30, Math.floor((chipSlot - 8) / 2)));
    model.thisOver.forEach((chip, index) => {
      drawChip(ctx, chip, sideX + chipSlot / 2 + index * chipSlot, 506, chipRadius);
    });
  }

  ctx.textAlign = "left";
  if (model.firstInningsLine) {
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 600, 32);
    ctx.fillText(model.firstInningsLine, pad, 512);
  }
  ctx.strokeStyle = LINE_ON_INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, 544);
  ctx.lineTo(size - pad, 544);
  ctx.stroke();
  let y = 596;

  const leftBlock = model.topScorer
    ? { label: model.topScorer.label.toUpperCase(), line: model.topScorer.line }
    : model.atCrease
      ? { label: "AT THE CREASE", line: model.atCrease.line }
      : null;
  const rightBlock = model.bestBowler
    ? { label: model.bestBowler.label.toUpperCase(), line: model.bestBowler.line }
    : model.atCrease && model.atCrease.bowler
      ? { label: "BOWLING", line: model.atCrease.bowler }
      : null;
  const blockWidth = (width - 48) / 2;
  const blocks = [
    leftBlock ? { ...leftBlock, x: pad } : null,
    rightBlock ? { ...rightBlock, x: pad + blockWidth + 48 } : null
  ].filter(Boolean);
  let blockBottom = y;
  for (const block of blocks) {
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 700, 26);
    ctx.fillText(block.label, block.x, y);
    ctx.fillStyle = WHITE;
    fitFontSize(ctx, block.line, 700, 42, blockWidth, false, 30);
    ctx.fillText(block.line, block.x, y + 52);
    blockBottom = Math.max(blockBottom, y + 52);
  }
  y = blocks.length ? blockBottom + 44 : y;

  const footerLimit = size - 44 - 36;
  const panelHeightFor = (rowHeight) => 54 + model.pointsRows.length * rowHeight + 12;
  let summaryLines = [];
  if (model.summaryLine) {
    ctx.fillStyle = SOFT;
    setFont(ctx, 500, 36);
    const wanted = wrapLines(ctx, model.summaryLine, width, model.pointsRows.length ? 1 : 2);
    const afterSummary = y + wanted.length * 46 + 18;
    const fitsWithTable = model.pointsRows.length === 0 ||
      afterSummary + 4 + panelHeightFor(38) <= footerLimit;
    if (fitsWithTable || model.resultLine) summaryLines = wanted;
  }
  if (summaryLines.length) {
    ctx.fillStyle = SOFT;
    setFont(ctx, 500, 36);
    summaryLines.forEach((line, index) => {
      ctx.fillText(line, pad, y + index * 46);
    });
    y += summaryLines.length * 46 + 18;
  }

  const footerY = size - 44;
  if (model.pointsRows.length > 0) {
    const panelY = Math.max(y + 4, footerY - 36 - panelHeightFor(44));
    const available = footerY - 36 - panelY;
    const rowHeight = Math.max(32, Math.min(44, Math.floor((available - 66) / model.pointsRows.length)));
    const panelHeight = panelHeightFor(rowHeight);
    roundedRect(ctx, pad, panelY, width, panelHeight, 16);
    ctx.fillStyle = PANEL_ON_INK;
    ctx.fill();
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 700, 26);
    ctx.fillText("POINTS TABLE", pad + 28, panelY + 40);
    const columns = [
      { label: "#", x: pad + 28, align: "left" },
      { label: "TEAM", x: pad + 92, align: "left" },
      { label: "P", x: pad + 560, align: "right" },
      { label: "W", x: pad + 640, align: "right" },
      { label: "L", x: pad + 720, align: "right" },
      { label: "PTS", x: pad + 788, align: "right" },
      { label: "NRR", x: size - pad - 28, align: "right" }
    ];
    setFont(ctx, 700, 24);
    for (const column of columns.slice(2)) {
      ctx.textAlign = column.align;
      ctx.fillText(column.label, column.x, panelY + 40);
    }
    ctx.textAlign = "left";
    model.pointsRows.forEach((row, index) => {
      const rowY = panelY + 54 + index * rowHeight;
      if (row.highlight) {
        roundedRect(ctx, pad + 12, rowY + 4, width - 24, rowHeight - 4, 8);
        ctx.fillStyle = PITCH_DARK;
        ctx.fill();
      }
      const baseline = rowY + rowHeight - 10;
      ctx.fillStyle = MUTED_ON_INK;
      setFont(ctx, 700, 32, true);
      ctx.fillText(String(row.position), columns[0].x, baseline);
      ctx.fillStyle = WHITE;
      setFont(ctx, 700, 32);
      ctx.fillText(row.teamCode, columns[1].x, baseline);
      const codeW = ctx.measureText(row.teamCode).width;
      ctx.fillStyle = MUTED_ON_INK;
      setFont(ctx, 500, 27);
      ctx.fillText(row.teamName, columns[1].x + codeW + 16, baseline);
      ctx.fillStyle = WHITE;
      setFont(ctx, 600, 31);
      ctx.textAlign = "right";
      ctx.fillText(String(row.played), columns[2].x, baseline);
      ctx.fillText(String(row.won), columns[3].x, baseline);
      ctx.fillText(String(row.lost), columns[4].x, baseline);
      setFont(ctx, 700, 31);
      ctx.fillText(String(row.points), columns[5].x, baseline);
      setFont(ctx, 600, 31);
      ctx.fillText(row.netRunRateLine, columns[6].x, baseline);
      ctx.textAlign = "left";
    });
  } else if (model.highlights.length > 1) {
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 700, 26);
    ctx.fillText("HIGHLIGHTS", pad, y + 10);
    ctx.fillStyle = SOFT;
    setFont(ctx, 500, 34);
    let highlightY = y + 58;
    for (const highlight of model.highlights.slice(1, 3)) {
      const lines = wrapLines(ctx, highlight, width - 36, 2);
      ctx.fillStyle = PITCH;
      ctx.beginPath();
      ctx.arc(pad + 8, highlightY - 11, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = SOFT;
      lines.forEach((line, index) => {
        ctx.fillText(line, pad + 36, highlightY + index * 42);
      });
      highlightY += lines.length * 42 + 16;
    }
  } else if (model.atCrease) {
    const rows = [
      ["Striker", `${model.atCrease.striker}*`],
      ["Non-striker", model.atCrease.nonStriker],
      ["Bowler", model.atCrease.bowler],
      ["Match", model.matchLabel]
    ].filter((row) => row[1]);
    const panelY = Math.max(y + 16, footerY - 36 - (58 + rows.length * 52 + 16));
    const panelHeight = 58 + rows.length * 52 + 16;
    roundedRect(ctx, pad, panelY, width, panelHeight, 16);
    ctx.fillStyle = PANEL_ON_INK;
    ctx.fill();
    ctx.fillStyle = MUTED_ON_INK;
    setFont(ctx, 700, 26);
    ctx.fillText("AT THE CREASE", pad + 28, panelY + 42);
    rows.forEach((row, index) => {
      const baseline = panelY + 58 + index * 52 + 36;
      ctx.fillStyle = MUTED_ON_INK;
      setFont(ctx, 600, 30);
      ctx.fillText(row[0], pad + 28, baseline);
      ctx.fillStyle = WHITE;
      fitFontSize(ctx, row[1], 700, 34, width - 320, false, 26);
      ctx.fillText(row[1], pad + 280, baseline);
    });
  }

  ctx.fillStyle = MUTED_ON_INK;
  setFont(ctx, 600, 27);
  ctx.textAlign = "left";
  ctx.fillText("Ball-by-ball predictions · fan chat · AI commentary", pad, footerY);
  ctx.textAlign = "right";
  ctx.fillStyle = SOFT;
  setFont(ctx, 700, 27);
  ctx.fillText(model.brand, size - pad, footerY);
  ctx.textAlign = "left";
  return ctx;
}

export function createShareCardCanvas(model, doc = document) {
  const canvas = doc.createElement("canvas");
  canvas.width = SHARE_CARD_SIZE;
  canvas.height = SHARE_CARD_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");
  drawShareCard(ctx, model);
  return canvas;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The scorecard image could not be created."));
      }, "image/png");
      return;
    }
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const base64 = dataUrl.split(",")[1] || "";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      resolve(new Blob([bytes], { type: "image/png" }));
    } catch {
      reject(new Error("The scorecard image could not be created."));
    }
  });
}

export async function ensureShareCardFonts(doc = document) {
  if (!doc.fonts || typeof doc.fonts.load !== "function") return;
  await Promise.all([
    doc.fonts.load('700 100px "Barlow Condensed"'),
    doc.fonts.load('500 40px "Barlow"'),
    doc.fonts.load('600 40px "Barlow"'),
    doc.fonts.load('700 40px "Barlow"')
  ]);
}
