import React from 'react';
import { REVIEW_POLICY } from '../../domain/model';

export default function RulesTab({ rulesCatalogue }) {
  const rules = rulesCatalogue || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-banner info">
        <span>
          <strong>Deterministic Engineering Rules vs. Probabilistic AI:</strong> SafetyThread evaluates all ISO 26262 traceability, ASIL inheritance, and release-gate rules deterministically. AI Assessor proposals never establish safety compliance on their own.
        </span>
      </div>

      <div className="st-panel">
        <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Deterministic ISO 26262 Traceability Rules ({rules.length})</h3>
        <table className="st-table">
          <thead>
            <tr><th>Rule ID</th><th>Severity</th><th>ISO 26262 Reference</th><th>Title</th><th>Deterministic Check</th></tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.ruleId}>
                <td className="st-mono">{r.ruleId}</td>
                <td>
                  <span className={`st-badge ${r.severity === 'blocker' ? 'err' : r.severity === 'major' ? 'warn' : 'info'}`}>
                    {r.severity}
                  </span>
                </td>
                <td className="st-muted">{r.clause}</td>
                <td><strong>{r.title}</strong></td>
                <td>{r.check}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="st-panel">
        <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>ASIL Review &amp; Independence Policy</h3>
        <table className="st-table">
          <thead><tr><th>ASIL</th><th>Reviewers</th><th>Policy Label</th><th>Independence Requirement</th></tr></thead>
          <tbody>
            {Object.entries(REVIEW_POLICY).map(([asil, pol]) => (
              <tr key={asil}>
                <td className="st-mono">ASIL {asil}</td>
                <td>{pol.reviewers}</td>
                <td>{pol.label}</td>
                <td>{pol.independence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
