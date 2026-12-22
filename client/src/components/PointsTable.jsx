import { useEffect, useState } from "react";

function formatNetRunRate(value) {
  const number = Number(value) || 0;
  const sign = number > 0 ? "+" : number < 0 ? "-" : "";
  return `${sign}${Math.abs(number).toFixed(3)}`;
}

export default function PointsTable() {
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
        if (alive) setError("Points table could not load. Retrying shortly.");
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
    <section className="card points-card" aria-label="Points table">
      <h2>Points table</h2>
      {table === null && !error && (
        <p className="muted points-note" aria-busy="true">Loading points table...</p>
      )}
      {error && table === null && (
        <p className="points-error" role="alert">{error}</p>
      )}
      {table !== null && table.length === 0 && (
        <p className="muted points-note">No results yet. The table fills in as matches finish.</p>
      )}
      {table !== null && table.length > 0 && (
        <>
          <table className="points-table">
            <caption className="sr-only">
              Tournament standings by points, then net run rate
            </caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Position</span>#</th>
                <th scope="col">Team</th>
                <th scope="col">P</th>
                <th scope="col">W</th>
                <th scope="col">L</th>
                <th scope="col">T</th>
                <th scope="col">Pts</th>
                <th scope="col">NRR</th>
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
          {error && <p className="points-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
