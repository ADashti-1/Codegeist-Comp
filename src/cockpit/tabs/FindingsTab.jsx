import React, { useEffect, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';
import EngineeringIntelligencePanel from '../components/EngineeringIntelligencePanel';

export default function FindingsTab({ readiness, initialSelection, onRefresh, onBuildWorkflow }) {
  const gaps = (readiness && readiness.gaps) || [];
  const [sevFilter, setSevFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(initialSelection || (gaps[0] ? { key: gaps[0].key, ruleId: gaps[0].ruleId } : null));
  const [invData, setInvData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);

  // Engineer feedback state
  const [feedbackAction, setFeedbackAction] = useState('PROPOSE_ALTERNATIVE');
  const [proposalText, setProposalText] = useState('');
  const [additionalEvidence, setAdditionalEvidence] = useState('');

  // Quick Fix preview state
  const [preview, setPreview] = useState(null);
  const [busyFix, setBusyFix] = useState(false);

  useEffect(() => {
    if (initialSelection && initialSelection.key) {
      setSelected(initialSelection);
    }
  }, [initialSelection]);

  const loadInvestigation = async (sel) => {
    if (!sel || !sel.key) return;
    setLoading(true);
    setMsg(null);
    setPreview(null);
    const res = await callBackend('investigateFinding', { issueKey: sel.key, ruleId: sel.ruleId });
    setLoading(false);
    if (res.ok) setInvData(res.data);
    else setMsg({ type: 'err', text: res.error });
  };

  useEffect(() => {
    if (selected && selected.key) loadInvestigation(selected);
  }, [selected?.key, selected?.ruleId]);

  const submitFeedback = async () => {
    if (!selected) return;
    const res = await callBackend('submitInvestigationFeedback', {
      issueKey: selected.key,
      ruleId: selected.ruleId,
      actionType: feedbackAction,
      proposalText,
      additionalEvidence,
    });
    if (res.ok) {
      setMsg({ type: 'ok', text: `Recorded ${feedbackAction} and reassessed against ISO 26262 constraints.` });
      setProposalText('');
      setAdditionalEvidence('');
      setInvData((prev) => (prev ? { ...prev, history: res.data.history } : prev));
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const requestPreview = async (actionType) => {
    if (!selected) return;
    const res = await callBackend('previewQuickFixAction', {
      actionType,
      issueKey: selected.key,
      ruleId: selected.ruleId,
    });
    if (res.ok) setPreview(res.data);
    else setMsg({ type: 'err', text: res.error });
  };

  const executePreviewedFix = async () => {
    if (!preview || !selected) return;
    setBusyFix(true);
    const res = await callBackend('executeQuickFixAction', {
      actionType: preview.actionType,
      issueKey: selected.key,
      ruleId: selected.ruleId,
    });
    setBusyFix(false);
    if (res.ok) {
      setMsg({ type: 'ok', text: res.data.message || res.data.action || 'Quick fix executed.' });
      setPreview(null);
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const filteredGaps = gaps.filter((g) => {
    if (sevFilter !== 'all' && g.severity !== sevFilter) return false;
    if (search.trim() && !`${g.key} ${g.ruleId} ${g.message}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });

  const inv = invData && invData.investigation;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {msg && (
        <div className={`st-banner ${msg.type}`}>
          <span>{msg.text}</span>
          <button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button>
        </div>
      )}

      <div className="st-split" style={{ gridTemplateColumns: '340px 1fr' }}>
        <div className="st-panel" style={{ maxHeight: 760, overflowY: 'auto' }}>
          <div className="st-between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>Findings ({filteredGaps.length})</h3>
            <select className="st-select" value={sevFilter} onChange={(e) => setSevFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="blocker">Blocker</option>
              <option value="major">Major</option>
              <option value="minor">Minor</option>
            </select>
          </div>
          <input
            className="st-input"
            style={{ width: '100%', marginBottom: 10 }}
            placeholder="Filter by key or rule…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {filteredGaps.map((g, idx) => {
            const isSel = selected && selected.key === g.key && selected.ruleId === g.ruleId;
            return (
              <div
                key={`${g.key}-${g.ruleId}-${idx}`}
                className="st-stat"
                style={{
                  marginBottom: 8,
                  cursor: 'pointer',
                  borderColor: isSel ? 'var(--accent)' : 'var(--border)',
                }}
                onClick={() => setSelected({ key: g.key, ruleId: g.ruleId })}
              >
                <div className="st-between">
                  <span className={`st-badge ${g.severity === 'blocker' ? 'err' : g.severity === 'major' ? 'warn' : 'info'}`}>{g.ruleId}</span>
                  <span className="st-mono" style={{ fontSize: 12 }}>{g.key} · ASIL {g.asil || '?'}</span>
                </div>
                <div style={{ fontSize: 12, marginTop: 4 }}>{g.message}</div>
              </div>
            );
          })}
          {filteredGaps.length === 0 && <p className="st-muted">No findings match the current filter.</p>}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {loading && <div className="st-panel">Running multi-step safety investigation…</div>}

          {!loading && inv && (
            <>
              <div className="st-panel">
                <div className="st-between">
                  <div>
                    <div className="st-row" style={{ marginBottom: 4 }}>
                      <span className={`st-badge ${inv.severityAndUrgency.severity === 'blocker' ? 'err' : 'warn'}`}>{inv.finding.ruleId}</span>
                      <button className="st-link" onClick={() => openJiraIssue(inv.finding.key)}>{inv.finding.key}</button>
                      <span className="st-badge info">ASIL {inv.severityAndUrgency.asil}</span>
                      <span className="st-badge">{inv.confidenceAndUncertainty.level} CONFIDENCE</span>
                    </div>
                    <h2 style={{ margin: '4px 0', fontSize: 16 }}>{inv.problemSummary}</h2>
                    <p className="st-muted" style={{ margin: 0, fontSize: 12 }}>{inv.severityAndUrgency.urgency} — {inv.severityAndUrgency.rationale}</p>
                  </div>
                  <div className="st-row">
                    <button className="st-btn st-btn-primary" onClick={() => onBuildWorkflow && onBuildWorkflow(inv.finding)}>
                      Build Remediation Workflow
                    </button>
                  </div>
                </div>
              </div>

              <div className="st-grid-2">
                <div className="st-panel">
                  <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Root Cause &amp; Evidence Basis</h3>
                  <p style={{ margin: '0 0 8px', fontSize: 13 }}>{inv.rootCause.summary}</p>
                  <div style={{ fontSize: 12 }}>
                    <strong>Facts:</strong>
                    <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
                      {inv.rootCause.facts.map((f, i) => <li key={i}>{f}</li>)}
                    </ul>
                    {inv.rootCause.inferences.length > 0 && (
                      <>
                        <strong>Inferences:</strong>
                        <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
                          {inv.rootCause.inferences.map((f, i) => <li key={i}>{f}</li>)}
                        </ul>
                      </>
                    )}
                    {inv.rootCause.missingInformation.length > 0 && (
                      <>
                        <strong>Missing Information:</strong>
                        <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--warn)' }}>
                          {inv.rootCause.missingInformation.map((f, i) => <li key={i}>{f}</li>)}
                        </ul>
                      </>
                    )}
                  </div>
                </div>

                <div className="st-panel">
                  <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Affected Scope &amp; Evidence Gaps</h3>
                  <div style={{ fontSize: 12 }}>
                    <div style={{ marginBottom: 6 }}>
                      <strong>Safety Goals:</strong>{' '}
                      {inv.affectedSafetyGoals.length
                        ? inv.affectedSafetyGoals.map((g) => (
                            <button key={g.key} className="st-link" style={{ marginRight: 8 }} onClick={() => openJiraIssue(g.key)}>
                              {g.key} (ASIL {g.asil})
                            </button>
                          ))
                        : 'None linked'}
                    </div>
                    <div style={{ marginBottom: 6 }}>
                      <strong>Verification Tests:</strong>{' '}
                      {inv.affectedVerificationTests.length
                        ? inv.affectedVerificationTests.map((t) => `${t.key} (${t.result})`).join(', ')
                        : 'None linked'}
                    </div>
                    <div style={{ marginBottom: 6 }}>
                      <strong>Downstream Consequences:</strong> {inv.downstreamConsequences}
                    </div>
                    <strong>Evidence Gaps:</strong>
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                      {inv.evidenceGaps.map((g, i) => <li key={i}>{g}</li>)}
                    </ul>
                  </div>
                </div>
              </div>

              <div className="st-panel">
                <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Multiple Resolution Options</h3>
                <div className="st-grid-2">
                  {inv.resolutionOptions.map((opt) => (
                    <div key={opt.id} className="st-stat" style={{ borderColor: opt.isPreferred ? 'var(--accent)' : 'var(--border)' }}>
                      <div className="st-between" style={{ marginBottom: 4 }}>
                        <strong>{opt.title}</strong>
                        {opt.isPreferred && <span className="st-badge ok">Preferred</span>}
                      </div>
                      <p style={{ margin: '0 0 6px', fontSize: 12 }}>{opt.description}</p>
                      <div style={{ fontSize: 12 }} className="st-muted">
                        <div><strong>Effort:</strong> {opt.expectedEffort}</div>
                        <div><strong>Risks:</strong> {opt.risks.join('; ')}</div>
                        <div><strong>Required Verification:</strong> {opt.requiredVerification}</div>
                        <div><strong>Independent Review:</strong> {opt.independentReviewRequired ? 'Required' : 'Peer review'}</div>
                      </div>
                      <div className="st-row" style={{ marginTop: 8 }}>
                        <button className="st-btn st-btn-primary" onClick={() => requestPreview(opt.quickFixActionType)}>
                          Preview Quick Fix
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {preview && (
                <div className="st-panel" style={{ borderColor: 'var(--warn)' }}>
                  <div className="st-between" style={{ marginBottom: 6 }}>
                    <h3 style={{ margin: 0, fontSize: 13 }}>Pre-Execution Preview: {preview.label}</h3>
                    <span className={`st-badge ${preview.riskTier === 'SAFETY_SIGNIFICANT' ? 'warn' : 'info'}`}>{preview.riskTier}</span>
                  </div>
                  <p style={{ margin: '0 0 6px', fontSize: 13 }}>{preview.whatWillChange}</p>
                  <div style={{ fontSize: 12 }} className="st-muted">
                    <div><strong>Affected Jira Issues:</strong> {preview.affectedIssues.join(', ')}</div>
                    <div><strong>Assignee:</strong> {preview.assignee}</div>
                    {preview.relationshipsToCreate.length > 0 && (
                      <div><strong>Relationships:</strong> {preview.relationshipsToCreate.join(', ')}</div>
                    )}
                    <div style={{ marginTop: 4, color: 'var(--warn)' }}>{preview.complianceGuardrail}</div>
                  </div>
                  <div className="st-row" style={{ marginTop: 10 }}>
                    <button className="st-btn st-btn-primary" onClick={executePreviewedFix} disabled={busyFix}>
                      {busyFix ? 'Executing…' : 'Approve & Execute in Jira'}
                    </button>
                    <button className="st-btn" onClick={() => setPreview(null)}>Cancel</button>
                  </div>
                </div>
              )}

              <EngineeringIntelligencePanel
                issueKey={inv.finding.key}
                ruleId={inv.finding.ruleId}
                onBuildWorkflow={onBuildWorkflow}
              />

              <div className="st-panel">
                <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Engineer Feedback &amp; Alternative Proposal</h3>
                <div className="st-row" style={{ marginBottom: 8 }}>
                  <select className="st-select" value={feedbackAction} onChange={(e) => setFeedbackAction(e.target.value)}>
                    <option value="PROPOSE_ALTERNATIVE">Propose different solution</option>
                    <option value="PROPOSE_WORKAROUND">Propose temporary workaround</option>
                    <option value="PROVIDE_EVIDENCE">Provide additional technical evidence</option>
                    <option value="REJECT_OPTION">Explain why AI recommendation is unsuitable</option>
                    <option value="ACCEPT_OPTION">Accept preferred recommendation</option>
                  </select>
                </div>
                <textarea
                  className="st-textarea"
                  rows={3}
                  placeholder="Describe your engineering proposal, workaround, or technical rationale…"
                  value={proposalText}
                  onChange={(e) => setProposalText(e.target.value)}
                />
                <input
                  className="st-input"
                  style={{ width: '100%', marginTop: 8 }}
                  placeholder="Optional evidence reference (e.g. HIL-RUN-42, PR #18, commit SHA)…"
                  value={additionalEvidence}
                  onChange={(e) => setAdditionalEvidence(e.target.value)}
                />
                <div className="st-row" style={{ marginTop: 8 }}>
                  <button className="st-btn st-btn-primary" onClick={submitFeedback}>Submit &amp; Reassess</button>
                </div>

                {(invData.history || []).length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <strong style={{ fontSize: 12 }}>Auditable Decision &amp; Feedback History</strong>
                    {(invData.history || []).map((h) => (
                      <div key={h.id} className="st-stat" style={{ marginTop: 6, fontSize: 12 }}>
                        <div className="st-between">
                          <strong>{h.byName} · {h.actionType}</strong>
                          <span className="st-muted">{h.at.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        {h.proposalText && <div style={{ marginTop: 4 }}>{h.proposalText}</div>}
                        {h.reassessment && (
                          <div className="st-muted" style={{ marginTop: 4 }}>
                            <strong>Reassessment:</strong> {h.reassessment.summary} (Auto-approved: No)
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
