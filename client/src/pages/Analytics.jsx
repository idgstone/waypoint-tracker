import { useState } from "react";
import { previewAnalytics, filterApplications } from "../data/analytics.js";
import "../styles/analytics.css";

export default function Analytics({ applications }) {
  const [period, setPeriod] = useState("all");
  const cohort = filterApplications(applications, period);
  return <AnalyticsView data={previewAnalytics(cohort)} filters={<label className="analytics-period">Period
    <select value={period} onChange={(event) => setPeriod(event.target.value)}>
      <option value="all">All time</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
    </select>
  </label>} />;
}

// Share of all applications in the period, e.g. "60%". Usability testing showed
// people look for "what % of my applications reached X", not stage-to-stage rates.
export function shareOfTotal(count, total) {
  return total > 0 ? `${Math.round((count / total) * 100)}%` : "—";
}

export function AnalyticsView({ data, filters, loading = false, error = "", onRetry }) {
  const stages = data?.stages || [];
  return <main className="content-container analytics-page">
    <div className="analytics-toolbar">
      <h1>Analytics</h1>
      {filters}
    </div>
    {loading && <p role="status">Loading analytics...</p>}
    {error && <p role="alert">{error} <button type="button" className="button button--secondary" onClick={onRetry}>Retry</button></p>}
    {data && <>
    {data.total > 0 && <section className="analytics-headline" aria-labelledby="headline-title">
      <h2 id="headline-title">Of your {data.total} application{data.total === 1 ? "" : "s"}</h2>
      <ul>{stages.slice(1).map(({ id, label, count }) => <li key={id} className={`analytics-stage--${id}`}>
        <strong>{shareOfTotal(count, data.total)}</strong> reached {label} <span>({count} of {data.total})</span>
      </li>)}</ul>
    </section>}
    <h2 className="analytics-section-title">Where your applications are now</h2>
    <div className="analytics-stats" aria-live="polite">
      {stages.map(({ id, label, currentCount }) => <div key={id} className={`analytics-stat analytics-stage--${id}`}>
        <strong>{currentCount}</strong><span>Now in {label}</span>
      </div>)}
    </div>
    <p className="analytics-rejected">Now rejected: <strong>{data.rejected}</strong></p>
    <section className="analytics-funnel" aria-labelledby="funnel-title">
      <h2 id="funnel-title">How far your applications got</h2>
      {data.total === 0 ? <p className="analytics-empty">No applications in this period. Add your first application on the Board, or choose another period.</p> :
        <div className="analytics-chart" aria-hidden="true">
          {stages.map(({ id, label, count, height }) => <div key={id} className={`analytics-chart-column analytics-stage--${id}`}>
            <div className="analytics-bar-space"><div className="analytics-bar" style={{ height: `${height}%` }} /></div>
            <p>{label}<br />{count} reached · {shareOfTotal(count, data.total)}</p>
          </div>)}
        </div>}
      <table className="analytics-summary">
        <caption>All stages for the selected period ({data.total} applications)</caption>
        <thead><tr><th scope="col">Stage</th><th scope="col">Now</th><th scope="col">Reached</th><th scope="col">% of all applications</th><th scope="col">% of previous stage</th></tr></thead>
        <tbody>{stages.map(({ id, label, currentCount, count, percentage }) => <tr key={id}><th scope="row">{label}</th><td>{currentCount}</td><td>{count}</td><td>{shareOfTotal(count, data.total)}</td><td>{percentage}</td></tr>)}</tbody>
      </table>
      <p className="analytics-explanation"><strong>Now</strong> counts where each application sits today. <strong>Reached</strong> counts every application that got at least that far, even if it later moved on or was rejected. So an application now at Interview also counts as having reached Online Assessment.</p>
    </section>
    </>}
  </main>;
}
