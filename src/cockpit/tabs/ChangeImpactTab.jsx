import React, { useEffect, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';
import { formatImpactMarkdown } from '../../domain/changeImpact';

const CAT_BADGE = {
  DIRECT: 'err',
  INDIRECT: 'warn',
  POTENTIAL_REVIEW: 'info',
  NO_DEMONSTRATED_IMPACT: '',
};

export default function ChangeImpactTab({ explorer, onRefresh, initialKey = '' }) {
  const jiraNodes = (explorer && explorer.nodes ? explorer.nodes : []).filter((n) => !n.isVirtual);
  const [selectedKey, setSelectedKey] = useState(initialKey || '');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [rationale, setRationale] = useState('');
  const [msg, setMsg] = useState(null);
  const [exportMd, setExportMd] = useState(null);

  useEffect(() => {
    if (initialKey) setSelectedKey(initialKey);
  }, [initialKey]);

  useEffect(() => {
    if (!selectedKey && jiraNodes.length) setSelectedKey(jiraNodes[0].key);
  }, [jiraNodes, selectedKey]);

  const loadImpact = async (key) => {
    if (!key) return;
    setLoading(true);
    setMsg(null);
    const res = await callBackend('getLiveImpactData', { issueKey: key });
    setLoading(false);
    if (res.ok) setData(res.data);
    else setMsg({ type: 'err', text: res.error });
  };

  useEffect(() => {
    if (selectedKey) loadImpact(selectedKey);
  }, [selectedKey]);

  const confirmAction = async () => {
    if (!pendingAction) return;
    const res = await callBackend('executeImpactAction', {
      issueKey: pendingAction.targetKey || selectedKey,
      actionType: pendingAction.actionType,
      summary: pendingAction.summary,
      rationale: rationale || pendingAction.description,
    });
    setPendingAction(null);
    setRationale('');
    if (res.ok) {
      setMsg({ type: 'ok', text: res.data.message });
      loadImpact(selectedKey);
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-panel st-between">
        <div className="st-row">
          <span className="st-muted">Changed Jira Issue:</span>
          <select className="st-select" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
            {jiraNodes.map((n) => (
              <option key={n.key} value={n.key}>{n.key} — {n.summary.slice(0, 50)}</option>
            ))}
          </select>
          <button className="st-btn" onClick={() => loadImpact(selectedKey)} disabled={loading || !selectedKey}>
            {loading ? 'Analysing…' : 'Re-analyse'}
          </button>
        </div>
        {data && data.inSafetyScope && (
          <button className="st-btn st-btn-primary" onClick={() => setExportMd(formatImpactMarkdown(data))}>
            Export Impact Assessment
          </button>
        )}
      </div>

      {msg && <div className={`st-banner ${msg.type}`}><span>{msg.text}</span><button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button></div>}

      {pendingAction && (
        <div className="st-panel" style={{ borderColor: 'var(--warn)' }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Confirm Jira / Evidence Action: {pendingAction.label}</h3>
          <p className="st-muted" style={{ margin: '0 0 8px' }}>{pendingAction.description}</p>
          <input className="st-input" style={{ width: '100%', marginBottom: 8 }} placeholder="Engineering rationale (optional)…" value={rationale} onChange={(e) => setRationale(e.target.value)} />
          <div className="st-row">
            <button className="st-btn st-btn-primary" onClick={confirmAction}>Approve &amp; Execute</button>
            <button className="st-btn" onClick={() => setPendingAction(null)}>Cancel</button>
          </div>
        </div>
      )}

      {data && data.inSafetyScope && (
        <>
          <div className="st-grid-4">
            <div className="st-stat"><div className="st-stat-label">Direct Impact</div><div className="st-stat-val" style={{ color: 'var(--err)' }}>{data.counts.direct}</div></div>
            <div className="st-stat"><div className="st-stat-label">Indirect Impact</div><div className="st-stat-val" style={{ color: 'var(--warn)' }}>{data.counts.indirect}</div></div>
            <div className="st-stat"><div className="st-stat-label">Potential (Review)</div><div className="st-stat-val" style={{ color: 'var(--accent)' }}>{data.counts.potentialReview}</div></div>
            <div className="st-stat"><div className="st-stat-label">No Demonstrated Impact</div><div className="st-stat-val">{data.counts.noDemonstratedImpact}</div></div>
          </div>

          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Recommended Engineering Actions (Approval Required)</h3>
            <div className="st-row">
              {(data.recommendedActions || []).map((a) => (
                <button key={a.actionType} className="st-btn" onClick={() => setPendingAction(a)}>
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Affected Items</h3>
            <table className="st-table">
              <thead><tr><th>Category</th><th>Issue</th><th>Level</th><th>ASIL</th><th>Reason</th></tr></thead>
              <tbody>
                {data.affectedItems.filter((i) => i.category !== 'NO_DEMONSTRATED_IMPACT').map((i) => (
                  <tr key={i.key}>
                    <td><span className={`st-badge ${CAT_BADGE[i.category]}`}>{i.category}</span></td>
                    <td><button className="st-link" onClick={() => openJiraIssue(i.key)}>{i.key}</button> {i.summary}</td>
                    <td>{i.level}</td>
                    <td className="st-mono">{i.asil}</td>
                    <td className="st-muted">{i.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="st-grid-2">
            <div className="st-panel">
              <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Verification Recommendations</h3>
              {data.verificationRecommendations.length === 0 ? (
                <p className="st-muted">No verification tests linked.</p>
              ) : (
                <table className="st-table">
                  <thead><tr><th>Test</th><th>Result</th><th>Recommendation</th></tr></thead>
                  <tbody>
                    {data.verificationRecommendations.map((v) => (
                      <tr key={v.key}>
                        <td><button className="st-link" onClick={() => openJiraIssue(v.key)}>{v.key}</button></td>
                        <td><span className={`st-badge ${v.result === 'PASSED' ? 'ok' : v.result === 'FAILED' ? 'err' : 'warn'}`}>{v.result}</span></td>
                        <td>{v.recommendation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="st-panel">
              <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Affected Evidence</h3>
              {data.affectedEvidence.length === 0 ? (
                <p className="st-muted">No evidence records impacted.</p>
              ) : (
                <table className="st-table">
                  <thead><tr><th>Evidence</th><th>Freshness</th><th>Note</th></tr></thead>
                  <tbody>
                    {data.affectedEvidence.map((ev) => (
                      <tr key={ev.id}>
                        <td className="st-mono">{ev.testKey || ev.id}</td>
                        <td><span className="st-badge warn">{ev.freshnessStatus}</span></td>
                        <td className="st-muted">{ev.impactNote}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}

      {exportMd && (
        <div className="st-panel">
          <div className="st-between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>Exported Impact Assessment (Markdown)</h3>
            <button className="st-btn" onClick={() => setExportMd(null)}>Close</button>
          </div>
          <textarea className="st-textarea" rows={10} readOnly value={exportMd} />
        </div>
      )}
    </div>
  );
}
