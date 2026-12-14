import React, { useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';

const STATUS_CLASS = {
  CURRENT: 'ok',
  POTENTIALLY_STALE: 'warn',
  REASSESSMENT_REQUIRED: 'warn',
  FAILED: 'err',
  MISSING: 'err',
  AWAITING_APPROVAL: 'info',
};

export default function EvidenceTab({ freshness, integrationStatus, onRefresh }) {
  const [filter, setFilter] = useState('ALL');
  const [selected, setSelected] = useState(null);
  const [logKey, setLogKey] = useState('');
  const [logResult, setLogResult] = useState('PASSED');
  const [logBuild, setLogBuild] = useState('');
  const [logCommit, setLogCommit] = useState('');
  const [logNotes, setLogNotes] = useState('');
  const [msg, setMsg] = useState(null);

  const items = freshness && freshness.items ? freshness.items : [];
  const summary = freshness && freshness.summary ? freshness.summary : {};
  const filtered = filter === 'ALL' ? items : items.filter((i) => i.freshnessStatus === filter);

  const submitLog = async (e) => {
    e.preventDefault();
    if (!logKey) return;
    const res = await callBackend('recordEvidenceEntry', {
      issueKey: logKey,
      result: logResult,
      buildRef: logBuild,
      commitRef: logCommit,
      notes: logNotes,
    });
    if (res.ok) {
      setMsg({ type: 'ok', text: `Appended ${logResult} evidence record for ${logKey} (history preserved).` });
      setLogNotes('');
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {integrationStatus && (
        <div className="st-panel st-row" style={{ fontSize: 12 }}>
          <span className="st-badge ok">Jira: Connected</span>
          <span className={`st-badge ${integrationStatus.teamworkGraph.connected ? 'ok' : 'warn'}`}>
            Teamwork Graph: {integrationStatus.teamworkGraph.connected ? 'Connected' : 'Unavailable'}
          </span>
          <span className="st-badge">{integrationStatus.externalCi.note}</span>
        </div>
      )}

      {msg && <div className={`st-banner ${msg.type}`}><span>{msg.text}</span><button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button></div>}

      <div className="st-row">
        {[
          ['ALL', `All (${summary.total || 0})`],
          ['CURRENT', `Current (${summary.current || 0})`],
          ['POTENTIALLY_STALE', `Potentially Stale (${summary.potentiallyStale || 0})`],
          ['REASSESSMENT_REQUIRED', `Reassessment Required (${summary.reassessmentRequired || 0})`],
          ['FAILED', `Failed (${summary.failed || 0})`],
          ['MISSING', `Missing (${summary.missing || 0})`],
          ['AWAITING_APPROVAL', `Awaiting Approval (${summary.awaitingApproval || 0})`],
        ].map(([k, label]) => (
          <button key={k} className={`st-btn ${filter === k ? 'st-btn-primary' : ''}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>

      <div className="st-split">
        <div className="st-panel">
          <h3 style={{ margin: '0 0 10px', fontSize: 13 }}>Evidence Provenance &amp; Freshness</h3>
          <table className="st-table">
            <thead>
              <tr><th>Test / Evidence</th><th>Reqs</th><th>Impl</th><th>Build / Commit</th><th>Result</th><th>Freshness</th></tr>
            </thead>
            <tbody>
              {filtered.map((ev) => (
                <tr key={ev.id} onClick={() => setSelected(ev)} style={{ cursor: 'pointer' }}>
                  <td>{ev.testKey ? <button className="st-link" onClick={(e) => { e.stopPropagation(); openJiraIssue(ev.testKey); }}>{ev.testKey}</button> : <span className="st-muted">MISSING</span>}</td>
                  <td className="st-mono">{(ev.requirementKeys || []).join(', ') || '—'}</td>
                  <td className="st-mono">{(ev.implementationKeys || []).join(', ') || '—'}</td>
                  <td className="st-mono">{ev.buildRef || ev.commitRef || '—'}</td>
                  <td><span className={`st-badge ${ev.testResult === 'PASSED' ? 'ok' : ev.testResult === 'FAILED' ? 'err' : 'warn'}`}>{ev.testResult}</span></td>
                  <td><span className={`st-badge ${STATUS_CLASS[ev.freshnessStatus] || ''}`}>{ev.freshnessStatus}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="st-drawer">
          <h3 style={{ margin: '0 0 10px', fontSize: 13 }}>Reassessment History &amp; Log</h3>
          {selected ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              <div className="st-mono" style={{ fontWeight: 700 }}>{selected.testKey || selected.id}</div>
              <div className="st-muted" style={{ fontSize: 12 }}>{selected.freshnessReason}</div>
              <div style={{ fontSize: 12 }}>Execution ID: <span className="st-mono">{selected.executionId || '—'}</span></div>
              <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>Preserved History ({(selected.reassessmentHistory || []).length}):</div>
              {(selected.reassessmentHistory || []).length === 0 ? (
                <div className="st-muted" style={{ fontSize: 11 }}>No historical reassessment entries yet.</div>
              ) : (
                selected.reassessmentHistory.map((h, i) => (
                  <div key={i} className="st-stat" style={{ padding: 8, fontSize: 11 }}>
                    <div className="st-mono">{String(h.at || '').slice(0, 16)} · {h.result || h.status}</div>
                    {h.notes && <div className="st-muted">{h.notes}</div>}
                  </div>
                ))
              )}
            </div>
          ) : (
            <p className="st-muted" style={{ fontSize: 12 }}>Select an evidence row to inspect its preserved reassessment history.</p>
          )}

          <form onSubmit={submitLog} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <div style={{ fontWeight: 600, fontSize: 12 }}>Append Verification / Reassessment Record</div>
            <input className="st-input" placeholder="Test Issue Key (e.g. AEB-17)" value={logKey} onChange={(e) => setLogKey(e.target.value.toUpperCase())} />
            <select className="st-select" value={logResult} onChange={(e) => setLogResult(e.target.value)}>
              <option value="PASSED">PASSED</option>
              <option value="FAILED">FAILED</option>
              <option value="REASSESSMENT_REQUIRED">FLAG REASSESSMENT REQUIRED</option>
            </select>
            <input className="st-input" placeholder="Build ref (optional)" value={logBuild} onChange={(e) => setLogBuild(e.target.value)} />
            <input className="st-input" placeholder="Commit SHA (optional)" value={logCommit} onChange={(e) => setLogCommit(e.target.value)} />
            <input className="st-input" placeholder="Notes" value={logNotes} onChange={(e) => setLogNotes(e.target.value)} />
            <button className="st-btn st-btn-primary" type="submit" disabled={!logKey}>Append Record</button>
          </form>
        </div>
      </div>
    </div>
  );
}
