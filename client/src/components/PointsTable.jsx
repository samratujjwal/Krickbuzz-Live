import { useEffect, useState } from "react";
import { messageText, t } from "../i18n.js";

function formatNetRunRate(value) {
  const number = Number(value) || 0;
  const sign = number > 0 ? "+" : number < 0 ? "-" : "";
  return `${sign}${Math.abs(number).toFixed(3)}`;
}

export default function PointsTable({ lang = "en" }) {
  const [table, setTable] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await fetch("/api/tournament/table");
        if (!res.ok) throw new Error("table unavailable");
        const data = await res.json();
        if (!alive) return;
        setTable(Array.isArray(data.table) ? data.table : []);
        setError("");
      } catch {
        if (alive) setError({ key: "points.error" });
      }
    }
    load();
    const timer = setInterval(load, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <section className="card points-card" aria-label={t(lang, "points.title")}>
      <h2>{t(lang, "points.title")}</h2>
      {table === null && !error && (
        <p className="muted points-note" aria-busy="true">{t(lang, "points.loading")}</p>
      )}
      {error && table === null && (
        <p className="points-error" role="alert">{messageText(lang, error)}</p>
      )}
      {table !== null && table.length === 0 && (
        <p className="muted points-note">{t(lang, "points.empty")}</p>
      )}
      {table !== null && table.length > 0 && (
        <>
          <table className="points-table">
            <caption className="sr-only">
              {t(lang, "points.caption")}
            </caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">{t(lang, "points.position")}</span>#</th>
                <th scope="col">{t(lang, "points.team")}</th>
                <th scope="col">{t(lang, "points.colPlayed")}</th>
                <th scope="col">{t(lang, "points.colWon")}</th>
                <th scope="col">{t(lang, "points.colLost")}</th>
                <th scope="col">{t(lang, "points.colTied")}</th>
                <th scope="col">{t(lang, "points.colPts")}</th>
                <th scope="col">{t(lang, "points.colNrr")}</th>
              </tr>
            </thead>
            <tbody>
              {table.map((row) => (
                <tr key={row.teamCode}>
                  <td className="points-pos">{row.position}</td>
                  <th scope="row" className="points-team">
                    <span className="points-code">{row.teamCode}</span>
                    <span className="points-name">{row.teamName}</span>
                  </th>
                  <td>{row.played}</td>
                  <td>{row.won}</td>
                  <td>{row.lost}</td>
                  <td>{row.tied}</td>
                  <td className="points-pts">{row.points}</td>
                  <td>{formatNetRunRate(row.netRunRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {error && <p className="points-error" role="alert">{messageText(lang, error)}</p>}
        </>
      )}
    </section>
  );
}
