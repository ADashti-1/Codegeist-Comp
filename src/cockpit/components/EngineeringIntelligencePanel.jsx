import React, { useEffect, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';

const CONF_BADGE = {
  HIGH: 'ok',
  MODERATE: 'warn',
  LOW: 'err',
};

const FACTOR_LABELS = [
  ['technicalExpertise', 'Technical expertise'],
  ['similarExperience', 'Similar experience'],
  ['safetyExperience', 'Safety / ASIL'],
  ['projectFamiliarity', 'Subsystem familiarity'],
  ['workloadCapacity', 'Workload capacity'],
  ['availabilityDeadline', 'Availability / deadline'],
  ['collaborationSuitability', 'Collaboration'],
  ['deliveryReliability', 'Delivery reliability'],
];

export default function EngineeringIntelligencePanel({
  issueKey,
  ruleId,
  initialIntelligence = null,
  initialDecisionHistory = [],
  onBuildWorkflow = null,
  onApplyScenario = null,
}) {
  const [data, setData] = useState(
    initialIntelligence ? { intelligence: initialIntelligence, decisionHistory: initialDecisionHistory || [] } : null,
  );
  const [loading, setLoading] = useState(!initialIntelligence);
  const [profileId, setProfileId] = useState((initialIntelligence && initialIntelligence.weightingProfileId) || 'balanced');
  const [customWeights, setCustomWeights] = useState((initialIntelligence && initialIntelligence.appliedWeights) || null);
  const [showWeights, setShowWeights] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [scenarioKey, setScenarioKey] = useState('balanced');
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideAction, setOverrideAction] = useState('OVERRIDE');
  const [overrideAccountId, setOverrideAccountId] = useState('');
  const [collaboratorAccountId, setCollaboratorAccountId] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [msg, setMsg] = useState(null);

  const loadIntelligence = async (nextProfileId = profileId, nextCustom = null) => {
    if (!issueKey) return;
    setLoading(true);
    setMsg(null);
    const res = await callBackend('getEngineeringIntelligence', {
      issueKey,
      ruleId,
      profileId: nextProfileId,
      customWeights: nextCustom,
    });
    setLoading(false);
    if (res.ok) {
      setData(res.data);
      const intel = res.data.intelligence;
      setProfileId(intel.weightingProfileId);
      setCustomWeights(intel.appliedWeights);
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  useEffect(() => {
    if (initialIntelligence && initialIntelligence.issueKey === issueKey) {
      setData((prev) => ({
        intelligence: initialIntelligence,
        decisionHistory: initialDecisionHistory.length ? initialDecisionHistory : (prev && prev.decisionHistory) || [],
      }));
      setProfileId(initialIntelligence.weightingProfileId);
      setCustomWeights(initialIntelligence.appliedWeights);
      setLoading(false);
    } else if (issueKey) {
      loadIntelligence(profileId, null);
    }
  }, [issueKey, ruleId]);

  const handleProfileChange = async (newId) => {
    setProfileId(newId);
    const prof = (data && data.intelligence && data.intelligence.availableProfiles || []).find((p) => p.id === newId);
    const nextW = prof ? prof.weights : null;
    await callBackend('saveWeightingProfile', { profileId: newId, customWeights: null });
    await loadIntelligence(newId, nextW);
  };

  const handleSaveCustomWeights = async () => {
    if (!customWeights) return;
    const res = await callBackend('saveWeightingProfile', { profileId, customWeights });
    if (res.ok) {
      setMsg({ type: 'ok', text: 'Saved custom weighting profile and recalculated rankings.' });
      setShowWeights(false);
      await loadIntelligence(profileId, customWeights);
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const recordDecision = async ({ action, recommendedAccountId, chosenAccountId, collaboratorAccountIds = [], reason, taskId = null }) => {
    const res = await callBackend('recordIntelligenceDecision', {
      issueKey,
      ruleId,
      taskId,
      action,
      recommendedAccountId,
      chosenAccountId,
      collaboratorAccountIds,
      reason,
      profileId,
      weightsSnapshot: intel ? intel.appliedWeights : null,
    });
    if (res.ok) {
      setMsg({ type: 'ok', text: `Recorded ${action} decision in audit history.` });
      setOverrideTarget(null);
      setCollaboratorAccountId('');
      setOverrideReason('');
      setData((prev) => (prev ? { ...prev, decisionHistory: res.data.decisionHistory } : prev));
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  if (loading && !data) {
    return <div className="st-panel">Evaluating evidence-weighted engineering intelligence…</div>;
  }

  const intel = data && data.intelligence;
  if (!intel) return null;

  const { candidateRanking, scenarioComparison, dataCoverageSummary, outcomeSummary } = intel;
  const scenarios = scenarioComparison && scenarioComparison.scenarios ? scenarioComparison.scenarios : {};
  const activeScenario = scenarios[scenarioKey] || scenarios.balanced;
  const decisionHistory = (data && data.decisionHistory) || [];

  return (
    <div className="st-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="st-between">
        <div>
          <h3 style={{ margin: '0 0 2px', fontSize: 13 }}>Engineering Intelligence &amp; Resource Allocation (ASIL {intel.asil})</h3>
          <div className="st-row" style={{ fontSize: 11, marginTop: 4 }}>
            <span className="st-badge info">Issues Analyzed: {dataCoverageSummary.projectIssuesAnalyzed}</span>
            <span className="st-badge">Assignable Pool: {dataCoverageSummary.assignableCount}</span>
            <span className="st-badge">Estimate Coverage: {dataCoverageSummary.estimateCoveragePct}%</span>
            <span className={`st-badge ${dataCoverageSummary.teamworkGraphAvailable ? 'ok' : 'warn'}`}>
              Teamwork Graph: {dataCoverageSummary.teamworkGraphAvailable ? `${dataCoverageSummary.teamworkGraphProfilesCount} profile(s)` : 'Unavailable'}
            </span>
          </div>
        </div>
        <div className="st-row">
          <select className="st-select" value={profileId} onChange={(e) => handleProfileChange(e.target.value)}>
            {(intel.availableProfiles || []).map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
          <button className="st-btn" onClick={() => setShowWeights((s) => !s)}>
            {showWeights ? 'Hide Weights' : 'Customize Weights'}
          </button>
        </div>
      </div>

      {msg && (
        <div className={`st-banner ${msg.type}`}>
          <span>{msg.text}</span>
          <button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button>
        </div>
      )}

      {showWeights && customWeights && (
        <div className="st-stat" style={{ fontSize: 12 }}>
          <div className="st-between" style={{ marginBottom: 8 }}>
            <strong>Configure Factor Weights (auto-normalised to 100%)</strong>
            <button className="st-btn st-btn-primary" onClick={handleSaveCustomWeights}>Save &amp; Recalculate</button>
          </div>
          <div className="st-grid-2" style={{ gap: 8 }}>
            {FACTOR_LABELS.map(([k, label]) => (
              <label key={k} className="st-between" style={{ gap: 8 }}>
                <span>{label}</span>
                <input
                  className="st-input"
                  type="number"
                  min={0}
                  max={100}
                  style={{ width: 70 }}
                  value={customWeights[k] ?? 0}
                  onChange={(e) => setCustomWeights((prev) => ({ ...prev, [k]: Number(e.target.value) || 0 }))}
                />
              </label>
            ))}
          </div>
        </div>
      )}

      <div>
        <h4 style={{ margin: '0 0 6px', fontSize: 12 }}>Recommended Engineers (Stage A Eligible · Stage B Weighted)</h4>
        {candidateRanking.eligibleRanked.length === 0 ? (
          <div className="st-banner warn">{candidateRanking.explanation}</div>
        ) : (
          <table className="st-table">
            <thead>
              <tr>
                <th>Engineer</th>
                <th>Suitability</th>
                <th>Confidence</th>
                <th>Workload</th>
                <th>Key Evidence</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {candidateRanking.eligibleRanked.map((c) => {
                const isExp = expandedId === c.accountId;
                return (
                  <React.Fragment key={c.accountId}>
                    <tr>
                      <td><strong>{c.displayName}</strong></td>
                      <td className="st-mono"><strong>{c.suitabilityScore}/100</strong></td>
                      <td>
                        <span className={`st-badge ${CONF_BADGE[c.confidenceLevel] || ''}`}>
                          {c.confidenceLevel} ({Math.round(c.evidenceCoverage * 100)}% cov)
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {c.workload.effectiveRemainingHours}h rem ({c.workload.availableCapacityHours}h free)
                      </td>
                      <td className="st-muted" style={{ fontSize: 12 }}>{c.summaryReasons.slice(0, 2).join(' · ') || 'Available'}</td>
                      <td>
                        <div className="st-row">
                          <button className="st-btn" onClick={() => setExpandedId(isExp ? null : c.accountId)}>
                            {isExp ? 'Hide' : 'Details'}
                          </button>
                          <button
                            className="st-btn"
                            onClick={() => recordDecision({
                              action: 'ACCEPT',
                              recommendedAccountId: c.accountId,
                              chosenAccountId: c.accountId,
                              reason: `Accepted ${c.displayName} (${c.suitabilityScore}/100)`,
                            })}
                          >
                            Accept
                          </button>
                          <button
                            className="st-btn"
                            onClick={() => {
                              setOverrideAction('OVERRIDE');
                              setOverrideTarget(c);
                              setOverrideAccountId(c.accountId);
                              setCollaboratorAccountId('');
                            }}
                          >
                            Override
                          </button>
                          <button
                            className="st-btn"
                            onClick={() => {
                              setOverrideAction('REJECT');
                              setOverrideTarget(c);
                              setOverrideAccountId('');
                              setCollaboratorAccountId('');
                            }}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExp && (
                      <tr>
                        <td colSpan={6} style={{ background: 'var(--panel-sunken)' }}>
                          <table className="st-table" style={{ fontSize: 12 }}>
                            <thead>
                              <tr>
                                <th>Factor</th>
                                <th>Score</th>
                                <th>Weight</th>
                                <th>Contribution</th>
                                <th>Supporting Jira Issues</th>
                                <th>Explanation</th>
                              </tr>
                            </thead>
                            <tbody>
                              {c.factors.map((f) => (
                                <tr key={f.key}>
                                  <td>{f.label}</td>
                                  <td className="st-mono">{f.applicable ? `${f.score}/100` : 'N/A'}</td>
                                  <td className="st-mono">{f.weight}%</td>
                                  <td className="st-mono">{f.applicable ? f.contribution : '—'}</td>
                                  <td>
                                    {f.evidenceKeys.length > 0
                                      ? f.evidenceKeys.slice(0, 4).map((k) => (
                                          <button key={k} className="st-link" style={{ marginRight: 6 }} onClick={() => openJiraIssue(k)}>
                                            {k}
                                          </button>
                                        ))
                                      : <span className="st-muted">None</span>}
                                  </td>
                                  <td className="st-muted">{f.explanation}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr>
                                <td colSpan={6} className="st-muted">
                                  <strong>Formula:</strong> Σ(Score × Weight) / Applicable Weight ({c.applicableWeight}%) ={' '}
                                  <strong>{c.suitabilityScore}/100</strong> · Confidence: {c.confidenceScore}/100 ({c.confidenceLevel})
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}

        {candidateRanking.ineligible.length > 0 && (
          <div className="st-muted" style={{ fontSize: 11, marginTop: 6 }}>
            <strong>Filtered by Stage A Constraints:</strong>{' '}
            {candidateRanking.ineligible.map((i) => `${i.displayName} (${i.disqualifications.join('; ')})`).join(' · ')}
          </div>
        )}
      </div>

      {overrideTarget && (
        <div className="st-banner info" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <strong>
            {overrideAction === 'REJECT'
              ? `Reject Recommendation (${overrideTarget.displayName})`
              : `Override Recommendation (${overrideTarget.displayName})`}
          </strong>
          <div className="st-row">
            {overrideAction !== 'REJECT' && (
              <select className="st-select" value={overrideAccountId} onChange={(e) => setOverrideAccountId(e.target.value)}>
                {candidateRanking.eligibleRanked.map((c) => (
                  <option key={c.accountId} value={c.accountId}>Assignee: {c.displayName} ({c.suitabilityScore}/100)</option>
                ))}
              </select>
            )}
            <select className="st-select" value={collaboratorAccountId} onChange={(e) => setCollaboratorAccountId(e.target.value)}>
              <option value="">No collaborator</option>
              {candidateRanking.eligibleRanked.map((c) => (
                <option key={c.accountId} value={c.accountId}>Collaborator: {c.displayName}</option>
              ))}
            </select>
            <input
              className="st-input"
              style={{ flex: 1 }}
              placeholder={
                overrideAction === 'REJECT'
                  ? 'Reason for rejecting recommendation (required for audit trail)…'
                  : 'Reason for overriding recommendation (required for audit trail)…'
              }
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
            />
            <button
              className="st-btn st-btn-primary"
              disabled={!overrideReason.trim()}
              onClick={() => recordDecision({
                action: overrideAction,
                recommendedAccountId: overrideTarget.accountId,
                chosenAccountId: overrideAction === 'REJECT' ? null : overrideAccountId,
                collaboratorAccountIds: collaboratorAccountId ? [collaboratorAccountId] : [],
                reason: overrideReason.trim(),
              })}
            >
              {overrideAction === 'REJECT' ? 'Record Rejection' : 'Record Override'}
            </button>
            <button className="st-btn" onClick={() => setOverrideTarget(null)}>Cancel</button>
          </div>
        </div>
      )}

      {activeScenario && (
        <div>
          <div className="st-between" style={{ marginBottom: 6 }}>
            <h4 style={{ margin: 0, fontSize: 12 }}>Team Allocation &amp; Counterfactual Scenarios</h4>
            <div className="st-row">
              {onApplyScenario && (
                <button className="st-btn st-btn-primary" onClick={() => onApplyScenario(activeScenario)}>
                  Apply {activeScenario.strategyName} to Plan
                </button>
              )}
              {!onApplyScenario && onBuildWorkflow && (
                <button className="st-btn" onClick={() => onBuildWorkflow({ key: issueKey, ruleId })}>
                  Open in Workflows
                </button>
              )}
            </div>
          </div>

          <div className="st-tabs" style={{ marginBottom: 10 }}>
            {[
              ['balanced', 'Balanced'],
              ['expertise_first', 'Expertise-First'],
              ['deadline_first', 'Deadline-First'],
            ].map(([k, label]) => {
              const sc = scenarios[k];
              return (
                <button
                  key={k}
                  className={`st-tab ${scenarioKey === k ? 'active' : ''}`}
                  onClick={() => setScenarioKey(k)}
                >
                  {label} {sc ? `(${sc.estimatedTotalCompletionHours}h · ${sc.avgSuitabilityScore}/100)` : ''}
                </button>
              );
            })}
          </div>

          <table className="st-table" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>Phase</th>
                <th>Task</th>
                <th>Assigned Engineer</th>
                <th>Reviewer</th>
                <th>Suitability</th>
                <th>Effort</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {(activeScenario.assignments || []).map((a) => (
                <tr key={a.taskId}>
                  <td>Phase {a.executionPhase}</td>
                  <td>{a.title}</td>
                  <td><strong>{a.assigneeDisplayName}</strong></td>
                  <td>{a.reviewer ? a.reviewer.displayName : '—'}</td>
                  <td className="st-mono">{a.suitabilityScore}/100</td>
                  <td className="st-mono">{a.estimatedEffortHours}h</td>
                  <td className="st-muted">{a.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="st-table" style={{ fontSize: 12, marginBottom: 10 }}>
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Est. Completion</th>
                <th>Avg Suitability</th>
                <th>Max Engineer Load</th>
                <th>Independence</th>
                <th>Risks</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['balanced', 'Balanced'],
                ['expertise_first', 'Expertise-First'],
                ['deadline_first', 'Deadline-First'],
              ].map(([k, label]) => {
                const sc = scenarios[k];
                if (!sc) return null;
                return (
                  <tr key={k} style={scenarioKey === k ? { background: 'var(--panel-sunken)' } : undefined}>
                    <td><strong>{label}</strong></td>
                    <td className="st-mono">{sc.estimatedTotalCompletionHours}h</td>
                    <td className="st-mono">{sc.avgSuitabilityScore}/100</td>
                    <td className="st-mono">{sc.maxProjectedWorkloadHours}h</td>
                    <td>
                      <span className={`st-badge ${sc.independenceCompliant ? 'ok' : 'err'}`}>
                        {sc.independenceCompliant ? 'Compliant' : 'Gap'}
                      </span>
                    </td>
                    <td className="st-muted">{(sc.bottlenecksAndRisks || []).length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {scenarioComparison && scenarioComparison.comparisonSummary && (
            <div className="st-muted" style={{ fontSize: 11, marginBottom: 8 }}>
              {scenarioKey === 'expertise_first' && scenarioComparison.comparisonSummary.expertiseDiffs.length > 0 && (
                <div>
                  <strong>Differs from Balanced:</strong>{' '}
                  {scenarioComparison.comparisonSummary.expertiseDiffs.map((d) => d.reason).join(' · ')}
                </div>
              )}
              {scenarioKey === 'deadline_first' && scenarioComparison.comparisonSummary.deadlineDiffs.length > 0 && (
                <div>
                  <strong>Differs from Balanced:</strong>{' '}
                  {scenarioComparison.comparisonSummary.deadlineDiffs.map((d) => d.reason).join(' · ')}
                </div>
              )}
              <div>{scenarioComparison.comparisonSummary.note}</div>
            </div>
          )}

          {activeScenario.bottlenecksAndRisks && activeScenario.bottlenecksAndRisks.length > 0 && (
            <div className="st-banner warn" style={{ marginTop: 8, fontSize: 12 }}>
              <span><strong>Risks / Bottlenecks:</strong> {activeScenario.bottlenecksAndRisks.join(' · ')}</span>
            </div>
          )}
        </div>
      )}

      <div className="st-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 8, fontSize: 12 }}>
        <span className="st-muted">
          Outcome Tracking: {outcomeSummary.totalDecisions} decision(s) recorded
          {outcomeSummary.acceptanceRate !== null ? ` (${outcomeSummary.acceptanceRate}% accepted)` : ''}.
        </span>
        <button className="st-btn" onClick={() => setShowHistory((s) => !s)}>
          {showHistory ? 'Hide Audit History' : `Audit History (${decisionHistory.length})`}
        </button>
      </div>

      {showHistory && (
        <div className="st-stat" style={{ fontSize: 12 }}>
          {decisionHistory.length === 0 ? (
            <span className="st-muted">No allocation decisions recorded for {issueKey} yet.</span>
          ) : (
            decisionHistory.map((d) => (
              <div key={d.id} style={{ marginBottom: 6 }}>
                <strong>{d.action}</strong> by {d.byName} ({d.at.slice(0, 16).replace('T', ' ')}) — {d.reason}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
