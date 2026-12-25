import { useCallback, useEffect, useRef, useState } from "react";
import { inningsLabel as inningsText, messageText, t } from "../i18n.js";

export const CHART_REFRESH_MS = 4000;

const MANHATTAN_BOX = { width: 640, height: 260, padLeft: 44, padRight: 16, padTop: 44, padBottom: 46 };
const WORM_BOX = { width: 640, height: 280, padLeft: 44, padRight: 52, padTop: 18, padBottom: 46 };

function round2(value) {
  return Number(value.toFixed(2));
}

function safeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeCount(value) {
  return Math.max(0, safeNumber(value));
}

function asObject(value) {
  return value && typeof value === "object" ? value : {};
}

function safeText(value, fallback) {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function normalizeInnings(entry, index = 0) {
  const source = asObject(entry);
  const team = asObject(source.battingTeam);
  const total = asObject(source.total);
  const code = safeText(team.code, "TBD");
  const overs = typeof total.overs === "string" && total.overs.trim()
    ? total.overs
    : safeCount(total.overs);
  return {
    innings: safeCount(source.innings) || index + 1,
    battingTeam: { code, name: safeText(team.name, code) },
    total: {
      runs: safeCount(total.runs),
      wickets: safeCount(total.wickets),
      overs
    },
    target: safeCount(source.target) || null,
    manhattan: Array.isArray(source.manhattan) ? source.manhattan : [],
    worm: Array.isArray(source.worm) ? source.worm : []
  };
}

function normalizeInningsList(inningsList) {
  const list = Array.isArray(inningsList) ? inningsList : [];
  return list.map((entry, index) => normalizeInnings(entry, index));
}

export function niceCeil(value) {
  const safe = safeNumber(value);
  if (safe <= 0) return 8;
  const steps = [];
  const maxPower = Math.max(4, Math.ceil(Math.log10(safe)) + 1);
  for (let power = 0; power <= maxPower; power += 1) {
    for (const base of [1, 2, 2.5, 3, 4, 5, 6, 8]) {
      steps.push(base * 10 ** power);
    }
  }
  steps.sort((a, b) => a - b);
  const step = steps.find(
    (candidate) => candidate * 4 >= safe && (safe > 40 || Number.isInteger(candidate))
  );
  return step ? round2(step * 4) : round2(safe);
}

export function axisTicks(max) {
  const safeMax = safeCount(max);
  const ticks = [];
  for (let index = 0; index <= 4; index += 1) {
    ticks.push(round2((safeMax / 4) * index));
  }
  return ticks;
}

function plotArea(box) {
  return {
    left: box.padLeft,
    right: box.width - box.padRight,
    top: box.padTop,
    bottom: box.height - box.padBottom,
    width: box.width - box.padLeft - box.padRight,
    height: box.height - box.padTop - box.padBottom
  };
}

export function manhattanBars(manhattan, box = MANHATTAN_BOX) {
  const overs = (Array.isArray(manhattan) ? manhattan : []).map((entry, index) => {
    const source = asObject(entry);
    return {
      over: safeCount(source.over) || index + 1,
      runs: safeCount(source.runs),
      wickets: safeCount(source.wickets)
    };
  });
  const plot = plotArea(box);
  const maxRuns = niceCeil(Math.max(0, ...overs.map((entry) => entry.runs)));
  const slot = overs.length ? plot.width / overs.length : plot.width;
  const barWidth = round2(Math.min(36, Math.max(4, slot * 0.62)));
  const bars = overs.map((entry, index) => {
    const height = round2(Math.min(plot.height, Math.max(0, (entry.runs / maxRuns) * plot.height)));
    return {
      over: entry.over,
      runs: entry.runs,
      wickets: entry.wickets,
      x: round2(plot.left + slot * index + (slot - barWidth) / 2),
      y: round2(plot.bottom - height),
      width: barWidth,
      height,
      centerX: round2(plot.left + slot * index + slot / 2)
    };
  });
  return { bars, maxRuns, ticks: axisTicks(maxRuns), plot, baselineY: plot.bottom };
}

export function wormPath(points) {
  if (!Array.isArray(points) || points.length === 0) return "";
  return points
    .map((point, index) => {
      const source = asObject(point);
      return `${index === 0 ? "M" : "L"}${safeNumber(source.x)},${safeNumber(source.y)}`;
    })
    .join(" ");
}

export function wormSeries(worm, options = {}) {
  const { maxOver = 20, maxRuns = 10, box = WORM_BOX } = asObject(options);
  const entries = Array.isArray(worm) ? worm : [];
  const plot = plotArea(box && typeof box === "object" ? box : WORM_BOX);
  const safeMaxOver = Math.max(1, safeNumber(maxOver));
  const safeMaxRuns = Math.max(1, safeNumber(maxRuns));
  let previousWickets = 0;
  const points = entries.map((entry) => {
    const source = asObject(entry);
    const over = safeCount(source.over);
    const runs = safeCount(source.runs);
    const wickets = safeCount(source.wickets);
    const wicketsFallen = Math.max(0, wickets - previousWickets);
    previousWickets = wickets;
    return {
      over,
      runs,
      wickets,
      wicketsFallen,
      x: round2(plot.left + Math.min(1, over / safeMaxOver) * plot.width),
      y: round2(plot.bottom - Math.min(1, runs / safeMaxRuns) * plot.height)
    };
  });
  return { points, path: wormPath(points), plot, baselineY: plot.bottom };
}

export function wormScale(inningsList) {
  const list = normalizeInningsList(inningsList);
  const wormPoints = list.flatMap((entry) =>
    entry.worm.map((point) => {
      const source = asObject(point);
      return { over: safeCount(source.over), runs: safeCount(source.runs) };
    })
  );
  const maxOver = Math.max(1, ...wormPoints.map((point) => point.over));
  const peak = Math.max(
    0,
    ...wormPoints.map((point) => point.runs),
    ...list.map((entry) => entry.target || 0)
  );
  return { maxOver, maxRuns: niceCeil(peak) };
}

const LABEL_CHAR_WIDTH = 10.5;
const LABEL_MIN_GAP_Y = 20;

function labelRange(label) {
  const width = String(label.text).length * LABEL_CHAR_WIDTH + 6;
  if (label.anchor === "end") return { left: label.x - width, right: label.x };
  if (label.anchor === "middle") return { left: label.x - width / 2, right: label.x + width / 2 };
  return { left: label.x, right: label.x + width };
}

export function layoutWormLabels(labels, bounds = {}) {
  const minY = safeNumber(asObject(bounds).minY) || 14;
  const maxY = safeNumber(asObject(bounds).maxY) || WORM_BOX.height - WORM_BOX.padBottom;
  const placed = (Array.isArray(labels) ? labels : []).map((entry) => {
    const label = asObject(entry);
    return { ...label, y: round2(Math.min(maxY, Math.max(minY, safeNumber(label.y)))) };
  });
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    const ordered = [...placed].sort((a, b) => a.y - b.y);
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = i + 1; j < ordered.length; j += 1) {
        const upper = ordered[i];
        const lower = ordered[j];
        const a = labelRange(upper);
        const b = labelRange(lower);
        const overlapX = a.left < b.right + 4 && b.left < a.right + 4;
        if (!overlapX || lower.y - upper.y >= LABEL_MIN_GAP_Y) continue;
        if (!lower.fixed && upper.y + LABEL_MIN_GAP_Y <= maxY) {
          lower.y = round2(upper.y + LABEL_MIN_GAP_Y);
        } else if (!upper.fixed && lower.y - LABEL_MIN_GAP_Y >= minY) {
          upper.y = round2(lower.y - LABEL_MIN_GAP_Y);
        } else if (!lower.fixed) {
          lower.y = round2(Math.min(maxY, upper.y + LABEL_MIN_GAP_Y));
        } else if (!upper.fixed) {
          upper.y = round2(Math.max(minY, lower.y - LABEL_MIN_GAP_Y));
        } else {
          continue;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  return placed;
}

function inningsLabel(innings, lang = "en") {
  return inningsText(lang, asObject(innings).innings);
}

function inningsHasBalls(innings) {
  return Boolean(innings && Array.isArray(innings.manhattan) && innings.manhattan.length > 0);
}

export function chartSummary(stats, lang = "en") {
  const source = asObject(stats);
  const list = normalizeInningsList(source.innings);
  const parts = list
    .filter(inningsHasBalls)
    .map((entry) => {
      const base = t(lang, "charts.summaryEntry", {
        code: entry.battingTeam.code,
        runs: entry.total.runs,
        wickets: entry.total.wickets,
        overs: entry.total.overs
      });
      return entry.target ? base + t(lang, "charts.chasing", { target: entry.target }) : base;
    });
  return parts.length ? parts.join(". ") + "." : t(lang, "charts.noOvers");
}

function tickY(tick, maxRuns, plot) {
  const denominator = safeNumber(maxRuns) || 1;
  return round2(plot.bottom - (safeCount(tick) / denominator) * plot.height);
}

function xLabelOvers(maxOver) {
  const safeMaxOver = Math.max(1, Math.floor(safeNumber(maxOver)) || 1);
  if (safeMaxOver <= 10) {
    return Array.from({ length: safeMaxOver + 1 }, (_, index) => index);
  }
  const labels = [0, 5, 10, 15, 20].filter((over) => over <= safeMaxOver);
  if (labels[labels.length - 1] !== safeMaxOver) labels.push(safeMaxOver);
  return labels;
}

function ManhattanChart({ innings: rawInnings, lang = "en" }) {
  const innings = normalizeInnings(rawInnings);
  const { bars, maxRuns, ticks, plot, baselineY } = manhattanBars(innings.manhattan);
  const labelEvery = bars.length > 10 ? 2 : 1;
  return (
    <svg
      className="chart-svg"
      viewBox={`0 0 ${MANHATTAN_BOX.width} ${MANHATTAN_BOX.height}`}
      role="img"
      aria-label={t(lang, "charts.manhattanAria", {
        team: innings.battingTeam.name,
        innings: inningsLabel(innings, lang),
        detail: bars.map((bar) =>
          t(lang, "charts.overDetail", { over: bar.over, runs: bar.runs }) +
          (bar.wickets ? t(lang, bar.wickets > 1 ? "charts.overWickets" : "charts.overWicketOne", { count: bar.wickets }) : "")
        ).join("; ")
      })}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line className="chart-grid" x1={plot.left} x2={plot.right} y1={tickY(tick, maxRuns, plot)} y2={tickY(tick, maxRuns, plot)} />
          <text className="chart-axis" x={plot.left - 8} y={tickY(tick, maxRuns, plot) + 5} textAnchor="end">{tick}</text>
        </g>
      ))}
      {bars.map((bar) => (
        <g key={bar.over}>
          <rect className="chart-bar" x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx="2" />
          {bar.runs > 0 && (
            <text className="chart-value" x={bar.centerX} y={bar.y - (bar.wickets ? 26 : 6)} textAnchor="middle">{bar.runs}</text>
          )}
          {bar.wickets > 0 && (
            <g>
              <circle className="chart-wicket" cx={bar.centerX} cy={bar.y - 13} r="10" />
              <text className="chart-wicket-text" x={bar.centerX} y={bar.y - 9} textAnchor="middle">
                {bar.wickets > 1 ? `${bar.wickets}W` : "W"}
              </text>
            </g>
          )}
          {(bar.over % labelEvery === 0 || bar.over === bars.length) && (
            <text className="chart-axis" x={bar.centerX} y={baselineY + 20} textAnchor="middle">{bar.over}</text>
          )}
        </g>
      ))}
      <line className="chart-baseline" x1={plot.left} x2={plot.right} y1={baselineY} y2={baselineY} />
      <text className="chart-axis chart-axis-title" x={plot.right} y={MANHATTAN_BOX.height - 4} textAnchor="end">{t(lang, "charts.axisOver")}</text>
    </svg>
  );
}

function WormChart({ inningsList: rawInningsList, lang = "en" }) {
  const inningsList = normalizeInningsList(rawInningsList);
  const { maxOver, maxRuns } = wormScale(inningsList);
  const ticks = axisTicks(maxRuns);
  const series = inningsList.map((entry) => ({
    innings: entry,
    ...wormSeries(entry.worm, { maxOver, maxRuns })
  }));
  const plot = series[0] ? series[0].plot : plotArea(WORM_BOX);
  const target = inningsList.find((entry) => entry.target)?.target || null;
  const targetY = target ? tickY(target, maxRuns, plot) : null;
  const rawLabels = [];
  if (target) {
    rawLabels.push({
      key: "target",
      text: String(target),
      x: plot.right + 6,
      y: targetY + 5,
      anchor: "start",
      fixed: true
    });
  }
  series.forEach(({ innings, points }) => {
    const last = points[points.length - 1];
    if (!last || last.over <= 0) return;
    const nearRight = last.x > plot.right - 70;
    rawLabels.push({
      key: `end-${innings.innings}`,
      text: `${innings.battingTeam.code} ${last.runs}`,
      x: nearRight ? last.x - 8 : last.x + 8,
      y: Math.max(14, last.y + 5),
      anchor: nearRight ? "end" : "start"
    });
  });
  const labels = layoutWormLabels(rawLabels, { minY: 14, maxY: plot.bottom });
  const labelFor = (key) => labels.find((label) => label.key === key);
  return (
    <svg
      className="chart-svg"
      viewBox={`0 0 ${WORM_BOX.width} ${WORM_BOX.height}`}
      role="img"
      aria-label={t(lang, "charts.wormAria", { summary: chartSummary({ innings: inningsList }, lang) }) + (target ? t(lang, "charts.wormTarget", { target }) : "")}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line className="chart-grid" x1={plot.left} x2={plot.right} y1={tickY(tick, maxRuns, plot)} y2={tickY(tick, maxRuns, plot)} />
          <text className="chart-axis" x={plot.left - 8} y={tickY(tick, maxRuns, plot) + 5} textAnchor="end">{tick}</text>
        </g>
      ))}
      {target && (
        <g>
          <line className="chart-target" x1={plot.left} x2={plot.right} y1={targetY} y2={targetY} />
          <text className="chart-target-label" x={labelFor("target").x} y={labelFor("target").y} textAnchor={labelFor("target").anchor}>{target}</text>
        </g>
      )}
      {series.map(({ innings, points, path }) => {
        const endLabel = labelFor(`end-${innings.innings}`);
        return (
          <g key={innings.innings}>
            <path className={`chart-line chart-line-${innings.innings}`} d={path} fill="none" />
            {points.filter((point) => point.wicketsFallen > 0).map((point) => (
              <circle key={point.over} className="chart-worm-wicket" cx={point.x} cy={point.y} r="5" />
            ))}
            {endLabel && (
              <text
                className={`chart-end-label chart-end-label-${innings.innings}`}
                x={endLabel.x}
                y={endLabel.y}
                textAnchor={endLabel.anchor}
              >
                {endLabel.text}
              </text>
            )}
          </g>
        );
      })}
      {xLabelOvers(maxOver).map((over) => (
        <text
          key={over}
          className="chart-axis"
          x={round2(plot.left + (over / maxOver) * plot.width)}
          y={plot.bottom + 20}
          textAnchor="middle"
        >
          {over}
        </text>
      ))}
      <line className="chart-baseline" x1={plot.left} x2={plot.right} y1={plot.bottom} y2={plot.bottom} />
      <text className="chart-axis chart-axis-title" x={plot.right} y={WORM_BOX.height - 4} textAnchor="end">{t(lang, "charts.axisOver")}</text>
    </svg>
  );
}

function tableCell(entry, field) {
  const source = asObject(entry);
  return source[field] === undefined || source[field] === null ? "-" : safeCount(source[field]);
}

function ChartsDataTable({ inningsList: rawInningsList, lang = "en" }) {
  const inningsList = normalizeInningsList(rawInningsList);
  const maxOver = Math.max(0, ...inningsList.map((entry) => entry.manhattan.length));
  const rows = Array.from({ length: maxOver }, (_, index) => index + 1);
  return (
    <div className="sr-only">
    <table className="sr-only">
      <caption>{t(lang, "charts.tableCaption")}</caption>
      <thead>
        <tr>
          <th scope="col">{t(lang, "charts.colOver")}</th>
          {inningsList.map((entry) => (
            <th key={entry.innings} scope="col">
              {t(lang, "charts.colRuns", { code: entry.battingTeam.code })}
            </th>
          ))}
          {inningsList.map((entry) => (
            <th key={`w-${entry.innings}`} scope="col">
              {t(lang, "charts.colWickets", { code: entry.battingTeam.code })}
            </th>
          ))}
          {inningsList.map((entry) => (
            <th key={`c-${entry.innings}`} scope="col">
              {t(lang, "charts.colCumulative", { code: entry.battingTeam.code })}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((over) => (
          <tr key={over}>
            <th scope="row">{over}</th>
            {inningsList.map((entry) => (
              <td key={entry.innings}>{tableCell(entry.manhattan[over - 1], "runs")}</td>
            ))}
            {inningsList.map((entry) => (
              <td key={`w-${entry.innings}`}>{tableCell(entry.manhattan[over - 1], "wickets")}</td>
            ))}
            {inningsList.map((entry) => (
              <td key={`c-${entry.innings}`}>{tableCell(entry.worm[over], "runs")}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function ChartsCard({ stats, selectedInnings, onSelectInnings, loading, error, onRetry, lang = "en" }) {
  const inningsList = normalizeInningsList(asObject(stats).innings);
  const active = inningsList.find((entry) => entry.innings === selectedInnings) || inningsList[0] || null;
  const anyBalls = inningsList.some(inningsHasBalls);
  const target = inningsList.find((entry) => entry.target)?.target || null;
  return (
    <section className="card charts-card" aria-label={t(lang, "charts.aria")}>
      <div className="charts-head">
        <h2>{t(lang, "charts.title")}</h2>
        {inningsList.length > 0 && (
          <div className="charts-switch" role="group" aria-label={t(lang, "charts.chooseInnings")}>
            {inningsList.map((entry) => (
              <button
                key={entry.innings}
                type="button"
                className={`charts-switch-btn${active && entry.innings === active.innings ? " selected" : ""}`}
                aria-pressed={Boolean(active && entry.innings === active.innings)}
                onClick={() => onSelectInnings(entry.innings)}
              >
                <span className="charts-switch-label">{inningsLabel(entry, lang)}</span>
                <span className="charts-switch-score">
                  {entry.battingTeam.code} {entry.total.runs}/{entry.total.wickets}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {loading && !stats && (
        <p className="muted charts-note" aria-busy="true">{t(lang, "charts.loading")}</p>
      )}
      {error && !stats && (
        <div className="charts-error" role="alert">
          <p>{messageText(lang, error)}</p>
          {onRetry && (
            <button type="button" className="charts-retry-btn" onClick={onRetry}>
              {t(lang, "common.retry")}
            </button>
          )}
        </div>
      )}
      {stats && !anyBalls && (
        <p className="muted charts-note">{t(lang, "charts.empty")}</p>
      )}
      {stats && anyBalls && active && (
        <>
          <p className="charts-summary">{chartSummary(stats, lang)}</p>
          <h3 className="charts-subtitle">
            {t(lang, "charts.manhattanTitle", { team: active.battingTeam.name, innings: inningsLabel(active, lang) })}
          </h3>
          {inningsHasBalls(active) ? (
            <ManhattanChart innings={active} lang={lang} />
          ) : (
            <p className="muted charts-note">
              {t(lang, active.innings === 2
                ? "scorecard.secondNotStarted"
                : "scorecard.notStarted")}
            </p>
          )}
          <h3 className="charts-subtitle">{t(lang, "charts.wormTitle")}</h3>
          <p className="charts-legend">
            {inningsList.filter(inningsHasBalls).map((entry) => (
              <span key={entry.innings} className="charts-legend-item">
                <span className={`charts-swatch charts-swatch-${entry.innings}`} aria-hidden="true" />
                {entry.battingTeam.code} {entry.total.runs}/{entry.total.wickets}
              </span>
            ))}
            {target && (
              <span className="charts-legend-item">
                <span className="charts-swatch charts-swatch-target" aria-hidden="true" />
                {t(lang, "charts.targetLegend", { target })}
              </span>
            )}
            <span className="charts-legend-item">
              <span className="charts-swatch charts-swatch-wicket" aria-hidden="true" />
              {t(lang, "charts.wicketLegend")}
            </span>
          </p>
          <WormChart inningsList={inningsList} lang={lang} />
          <ChartsDataTable inningsList={inningsList} lang={lang} />
          {error && (
            <p className="charts-stale" role="alert">
              {messageText(lang, error)}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default function MatchCharts({ matchId, match, balls, lang = "en" }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [selectedInnings, setSelectedInnings] = useState(match ? match.innings : 1);
  const userPickedRef = useRef(false);
  const lastFetchRef = useRef(0);
  const timerRef = useRef(null);
  const matchNumber = match ? match.matchNumber : null;
  const currentInnings = match ? match.innings : 1;
  const latestSeq = balls && balls.length ? balls[0].seq : 0;

  const load = useCallback(async () => {
    lastFetchRef.current = Date.now();
    try {
      const res = await fetch(`/api/matches/${matchId}/stats`);
      if (!res.ok) throw new Error("charts unavailable");
      const data = await res.json();
      setStats(data);
      setError("");
      if (!userPickedRef.current && data.currentInnings) {
        setSelectedInnings(data.currentInnings);
      }
    } catch {
      setError({ key: "charts.error" });
    }
  }, [matchId]);

  useEffect(() => {
    userPickedRef.current = false;
    setStats(null);
    setError("");
    load();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load, matchNumber]);

  useEffect(() => {
    if (!latestSeq) return undefined;
    const wait = CHART_REFRESH_MS - (Date.now() - lastFetchRef.current);
    if (wait <= 0) {
      load();
      return undefined;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(load, wait);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [latestSeq, load]);

  useEffect(() => {
    if (!userPickedRef.current) setSelectedInnings(currentInnings);
  }, [currentInnings]);

  function chooseInnings(innings) {
    userPickedRef.current = true;
    setSelectedInnings(innings);
  }

  return (
    <ChartsCard
      stats={stats}
      selectedInnings={selectedInnings}
      onSelectInnings={chooseInnings}
      loading={!stats && !error}
      error={error}
      onRetry={load}
      lang={lang}
    />
  );
}
