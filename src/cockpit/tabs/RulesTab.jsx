import React, { useState } from 'react';
import { callBackend } from '../bridge';
import { REVIEW_POLICY } from '../../domain/model';

const SOURCE_LABEL = {
  VERIFIED_AUTHORITATIVE: { text: 'Verified ISO', cls: 'ok' },
  DERIVED_ENGINEERING_INTERPRETATION: { text: 'Derived Interpretation', cls: 'info' },
  CONFIGURABLE_ORGANISATIONAL_POLICY: { text: 'Org Policy', cls: 'warn' },
  PROVISIONAL_PENDING_VERIFICATION: { text: 'Provisional', cls: 'err' },
};

export default function RulesTab({ rulesCatalogue, registryVersion, safetyPolicy, onRefresh }) {
  const rules = rulesCatalogue || [];
  const [policy, setPolicy] = useState(
    safetyPolicy || {
      policyVersion: 1,
      requireHSMVerificationEvidence: true,
      enforceDecompositionArchitecturalEvidence: true,
      blockReleaseOnStaleEvidence: true,
    },
  );
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const savePolicy = async () => {
    setSaving(true);
    setMsg(null);
    const res = await callBackend('saveSafetyPolicy', { policy });
    setSaving(false);
    if (res.ok) {
      setPolicy(res.data.safetyPolicy);
      setMsg({ type: 'ok', text: `Saved Organisational Safety Policy v${res.data.safetyPolicy.policyVersion}.` });
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-banner info">
        <span>
          <strong>Deterministic Engineering Rules vs. Probabilistic AI (Registry {registryVersion || '2026.1-assurance'}):</strong>{' '}
          SafetyThread separates derived ISO 26262 engineering interpretations from configurable organisational policies. AI Assessor proposals never establish safety compliance on their own.
        </span>
      </div>

      {msg && (
        <div className={`st-banner ${msg.type}`}>
          <span>{msg.text}</span>
          <button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button>
        </div>
      )}

      <div className="st-panel">
        <div className="st-between" style={{ marginBottom: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 13 }}>Organisational Safety Policy (v{policy.policyVersion || 1})</h3>
            <span className="st-muted" style={{ fontSize: 11 }}>
              Changes increment policyVersion without rewriting historical audit records.
            </span>
          </div>
          <button className="st-btn st-btn-primary" onClick={savePolicy} disabled={saving}>
            {saving ? 'Saving…' : 'Save Policy'}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
          <label className="st-row">
            <input
              type="checkbox"
              checked={policy.enforceDecompositionArchitecturalEvidence !== false}
              onChange={(e) => setPolicy((p) => ({ ...p, enforceDecompositionArchitecturalEvidence: e.target.checked }))}
            />
            <span>Enforce FFI / DFA architectural evidence for ASIL decomposition (ASIL-002)</span>
          </label>
          <label className="st-row">
            <input
              type="checkbox"
              checked={policy.blockReleaseOnStaleEvidence !== false}
              onChange={(e) => setPolicy((p) => ({ ...p, blockReleaseOnStaleEvidence: e.target.checked }))}
            />
            <span>Block release assurance when verification evidence is stale or failed</span>
          </label>
          <label className="st-row">
            <input
              type="checkbox"
              checked={policy.requireHSMVerificationEvidence !== false}
              onChange={(e) => setPolicy((p) => ({ ...p, requireHSMVerificationEvidence: e.target.checked }))}
            />
            <span>Require execution/version/configuration evidence for complete verification</span>
          </label>
        </div>
      </div>

      <div className="st-panel">
        <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Structured Safety Rule Registry ({rules.length})</h3>
        <table className="st-table">
          <thead>
            <tr>
              <th>Rule ID</th>
              <th>Source Status</th>
              <th>Severity</th>
              <th>Lifecycle &amp; Reference</th>
              <th>Title &amp; Required Evidence</th>
              <th>Limitations</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => {
              const src = SOURCE_LABEL[r.sourceStatus] || { text: r.sourceStatus || 'Derived', cls: 'info' };
              return (
                <tr key={r.ruleId}>
                  <td className="st-mono">{r.ruleId}</td>
                  <td><span className={`st-badge ${src.cls}`}>{src.text}</span></td>
                  <td>
                    <span className={`st-badge ${r.severity === 'blocker' ? 'err' : r.severity === 'major' ? 'warn' : 'info'}`}>
                      {r.severity}
                    </span>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    <div>{r.lifecyclePhase || 'All'}</div>
                    <div className="st-muted">{r.clause}</div>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    <strong>{r.title}</strong>
                    <div className="st-muted">{r.requiredEvidence || r.check}</div>
                  </td>
                  <td className="st-muted" style={{ fontSize: 11 }}>{r.limitations || '—'}</td>
                </tr>
              );
            })}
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
