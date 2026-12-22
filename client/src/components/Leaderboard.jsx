import { CaptainBadge } from "./PredictCard.jsx";

export default function Leaderboard({ leaderboard = [], user, me = null }) {
  const myEntry = user
    ? leaderboard.find((entry) => entry.userId === user.id)
    : null;
  const myRank = me?.rank ?? myEntry?.rank ?? null;
  const myPoints = me?.points ?? myEntry?.points ?? user?.totalPoints ?? 0;
  const myCaptain = me?.captain ?? myEntry?.captain ?? null;

  return (
    <section className="card leaderboard-card" aria-label="Leaderboard">
      <h2>Leaderboard</h2>
      {user && (
        <div className="rank-pinned">
          <span className="rank-pinned-main">
            <span>{myRank ? `Your rank ${myRank}` : "Your rank —"}</span>
            <CaptainBadge captain={myCaptain} />
          </span>
          <strong>{myPoints} pts</strong>
        </div>
      )}
      {(leaderboard.length === 0 ||
        leaderboard.every((entry) => !entry.points)) && (
        <p className="muted">No points yet. Predict an over and the first scored over fills this board.</p>
      )}
      <ol className="rank-list">
        {leaderboard.slice(0, 10).map((entry) => (
          <li
            key={entry.userId}
            className={`rank-row${user && entry.userId === user.id ? " me" : ""}`}
          >
            <span className="rank-num">{entry.rank}</span>
            <span className="rank-name">
              <span className="rank-name-text">{entry.name}</span>
              <CaptainBadge captain={entry.captain} />
            </span>
            <span className={`rank-move${entry.movement > 0 ? " up" : entry.movement < 0 ? " down" : ""}`}>
              {entry.movement > 0 ? `+${entry.movement}` : entry.movement < 0 ? `${entry.movement}` : "—"}
            </span>
            <strong className="rank-points">{entry.points}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
