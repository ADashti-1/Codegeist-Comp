import React, { useState } from 'react';
import EvidenceTab from './EvidenceTab';
import DigitalTwinTab from './DigitalTwinTab';

export default function BaselinesTab({
  freshness,
  integrationStatus,
  impactHistory,
  actionLog,
  savedScenarios,
  onRefresh,
}) {
  const [subView, setSubView] = useState('evidence');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-panel st-between">
        <div className="st-row">
          <button
            className={`st-btn ${subView === 'evidence' ? 'st-btn-primary' : ''}`}
            onClick={() => setSubView('evidence')}
          >
            Evidence Freshness
          </button>
          <button
            className={`st-btn ${subView === 'history' ? 'st-btn-primary' : ''}`}
            onClick={() => setSubView('history')}
          >
            Change &amp; Action History ({(impactHistory || []).length + (actionLog || []).length})
          </button>
          <button
            className={`st-btn ${subView === 'twin' ? 'st-btn-primary' : ''}`}
            onClick={() => setSubView('twin')}
          >
            AEB Digital Twin
          </button>
        </div>
      </div>

      {subView === 'evidence' && (
        <EvidenceTab freshness={freshness} integrationStatus={integrationStatus} onRefresh={onRefresh} />
      )}

      {subView === 'history' && (
        <div className="st-grid-2">
          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Change Impact Assessment History ({(impactHistory || []).length})</h3>
            {(impactHistory || []).length === 0 ? (
              <p className="st-muted">No change impact assessments recorded yet. Run an analysis in Traceability or Change Impact.</p>
            ) : (
              <table className="st-table">
                <thead><tr><th>Time</th><th>Issue</th><th>Confirmed</th><th>Potential</th><th>Review</th></tr></thead>
                <tbody>
                  {(impactHistory || []).slice(0, 20).map((h, i) => (
                    <tr key={i}>
                      <td className="st-muted" style={{ fontSize: 12 }}>{(h.at || '').slice(0, 16).replace('T', ' ')}</td>
                      <td className="st-mono">{h.issueKey}</td>
                      <td>{h.counts ? h.counts.confirmed ?? h.counts.direct : 0}</td>
                      <td>{h.counts ? h.counts.potential ?? h.counts.indirect : 0}</td>
                      <td>{h.counts ? h.counts.requiresReview ?? h.counts.potentialReview : 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Executed Quick Fix &amp; Action Log ({(actionLog || []).length})</h3>
            {(actionLog || []).length === 0 ? (
              <p className="st-muted">No Quick Fix actions executed yet.</p>
            ) : (
              <table className="st-table">
                <thead><tr><th>Time</th><th>By</th><th>Issue</th><th>Action</th></tr></thead>
                <tbody>
                  {(actionLog || []).slice(0, 20).map((a, i) => (
                    <tr key={i}>
                      <td className="st-muted" style={{ fontSize: 12 }}>{(a.at || '').slice(0, 16).replace('T', ' ')}</td>
                      <td>{a.by}</td>
                      <td className="st-mono">{a.issueKey}</td>
                      <td style={{ fontSize: 12 }}>{a.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {subView === 'twin' && <DigitalTwinTab savedScenarios={savedScenarios} onRefresh={onRefresh} />}
    </div>
  );
}
