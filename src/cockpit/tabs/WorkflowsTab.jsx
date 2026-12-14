import React, { useEffect, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';
import EngineeringIntelligencePanel from '../components/EngineeringIntelligencePanel';

export default function WorkflowsTab({ readiness, activeWorkflows, initialTarget, onRefresh }) {
  const gaps = (readiness && readiness.gaps) || [];
  const [selectedKey, setSelectedKey] = useState((initialTarget && initialTarget.key) || (gaps[0] && gaps[0].key) || '');
  const [selectedRule, setSelectedRule] = useState((initialTarget && initialTarget.ruleId) || (gaps[0] && gaps[0].ruleId) || '');
  const [proposal, setProposal] = useState(null);
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (initialTarget && initialTarget.key) {
      setSelectedKey(initialTarget.key);
      setSelectedRule(initialTarget.ruleId || '');
    }
  }, [initialTarget]);

  const generatePlan = async () => {
    if (!selectedKey) return;
    setLoading(true);
    setMsg(null);
    const res = await callBackend('generateWorkflowProposal', { issueKey: selectedKey, ruleId: selectedRule });
    setLoading(false);
    if (res.ok) setProposal(res.data);
    else setMsg({ type: 'err', text: res.error });
  };

  useEffect(() => {
    if (selectedKey) {
      setProposal(null);
      generatePlan();
    }
  }, [selectedKey, selectedRule]);

  const updateTask = (idx, patch) => {
    setProposal((prev) => {
      if (!prev) return prev;
      const tasks = prev.plan.tasks.map((t, i) => (i === idx ? { ...t, ...patch } : t));
      return { ...prev, plan: { ...prev.plan, tasks } };
    });
  };

  const approvePlan = async () => {
    if (!proposal || !proposal.plan) return;
    setApproving(true);
    const res = await callBackend('approveWorkflowPlan', { plan: proposal.plan });
    setApproving(false);
    if (res.ok) {
      setMsg({
        type: 'ok',
        text: `Created ${res.data.created.length} Jira task(s)${res.data.skipped.length ? `, skipped ${res.data.skipped.length} duplicate(s)` : ''}.`,
      });
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {msg && (
        <div className={`st-banner ${msg.type}`}>
          <span>{msg.text}</span>
          <button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button>
        </div>
      )}

      <div className="st-panel st-between">
        <div className="st-row">
          <span className="st-muted">Source Finding:</span>
          <select
            className="st-select"
            value={`${selectedKey}|${selectedRule}`}
            onChange={(e) => {
              const [k, r] = e.target.value.split('|');
              setSelectedKey(k);
              setSelectedRule(r);
            }}
          >
            {gaps.map((g, i) => (
              <option key={`${g.key}-${g.ruleId}-${i}`} value={`${g.key}|${g.ruleId}`}>
                {g.key} · {g.ruleId} ({g.severity})
              </option>
            ))}
          </select>
          <button className="st-btn" onClick={generatePlan} disabled={loading || !selectedKey}>
            {loading ? 'Generating…' : 'Generate Remediation Plan'}
          </button>
        </div>
        {proposal && (
          <button className="st-btn st-btn-primary" onClick={approvePlan} disabled={approving}>
            {approving ? 'Creating Jira Tasks…' : 'Approve & Create Selected Jira Tasks'}
          </button>
        )}
      </div>

      {proposal && (
        <>
          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>
              Proposed Remediation Workflow ({proposal.plan.findingKey} · ASIL {proposal.plan.asil})
            </h3>
            <table className="st-table">
              <thead>
                <tr>
                  <th>Include</th>
                  <th>Phase</th>
                  <th>Task Title &amp; Acceptance Criteria</th>
                  <th>Effort (h)</th>
                  <th>Priority</th>
                  <th>Recommended Assignee &amp; Rationale</th>
                </tr>
              </thead>
              <tbody>
                {proposal.plan.tasks.map((t, idx) => (
                  <tr key={t.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={t.selected !== false}
                        onChange={(e) => updateTask(idx, { selected: e.target.checked })}
                      />
                    </td>
                    <td>Phase {t.executionPhase}</td>
                    <td>
                      <input
                        className="st-input"
                        style={{ width: '100%', marginBottom: 4 }}
                        value={t.title}
                        onChange={(e) => updateTask(idx, { title: e.target.value })}
                      />
                      <div className="st-muted" style={{ fontSize: 11 }}>
                        Deliverables: {t.deliverables.join(', ')}
                        {t.isDuplicateRisk && <span style={{ color: 'var(--warn)', marginLeft: 8 }}>Duplicate risk ({t.duplicateMatchKey})</span>}
                      </div>
                    </td>
                    <td>
                      <input
                        className="st-input"
                        type="number"
                        style={{ width: 64 }}
                        value={t.estimatedEffortHours}
                        onChange={(e) => updateTask(idx, { estimatedEffortHours: Number(e.target.value) || 1 })}
                      />
                    </td>
                    <td>
                      <select className="st-select" value={t.priority} onChange={(e) => updateTask(idx, { priority: e.target.value })}>
                        <option value="High">High</option>
                        <option value="Medium">Medium</option>
                        <option value="Low">Low</option>
                      </select>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <select
                        className="st-select"
                        style={{ width: '100%', marginBottom: 4 }}
                        value={t.assigneeAccountId || ''}
                        onChange={(e) => {
                          const p = (proposal.workloadProfiles || []).find((u) => u.accountId === e.target.value);
                          updateTask(idx, {
                            assigneeAccountId: e.target.value,
                            assigneeDisplayName: p ? p.displayName : 'Unassigned',
                          });
                        }}
                      >
                        <option value="">Unassigned (manual)</option>
                        {(proposal.workloadProfiles || []).map((u) => (
                          <option key={u.accountId} value={u.accountId}>
                            {u.displayName} ({u.remainingEffortHours}h rem)
                          </option>
                        ))}
                      </select>
                      <div className="st-muted">
                        {t.assigneeRecommendation && t.assigneeRecommendation.suggestedAssignee
                          ? t.assigneeRecommendation.suggestedAssignee.suitabilityExplanation
                          : t.assigneeRecommendation && t.assigneeRecommendation.reason}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="st-panel">
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Team Workload &amp; Capacity Balance</h3>
            <table className="st-table">
              <thead>
                <tr><th>Engineer</th><th>Active</th><th>In Progress</th><th>Completed</th><th>Remaining (h)</th><th>Overdue</th><th>Status</th></tr>
              </thead>
              <tbody>
                {(proposal.workloadProfiles || []).map((u) => (
                  <tr key={u.accountId}>
                    <td>{u.displayName}</td>
                    <td>{u.activeTasks}</td>
                    <td>{u.inProgressTasks}</td>
                    <td>{u.completedTasks}</td>
                    <td>{u.remainingEffortHours}h</td>
                    <td>{u.overdueCount}</td>
                    <td>
                      {u.overallocated ? (
                        <span className="st-badge err">Over-allocated</span>
                      ) : (
                        <span className="st-badge ok">Balanced</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <EngineeringIntelligencePanel
            issueKey={proposal.plan.findingKey}
            ruleId={proposal.plan.ruleId}
            initialIntelligence={proposal.engineeringIntelligence}
            initialDecisionHistory={proposal.decisionHistory || []}
            onApplyScenario={(scenario) => {
              const byId = new Map((scenario.assignments || []).map((a) => [a.taskId, a]));
              setProposal((prev) => {
                if (!prev) return prev;
                const tasks = prev.plan.tasks.map((t) => {
                  const a = byId.get(t.id);
                  if (!a) return t;
                  return {
                    ...t,
                    assigneeAccountId: a.assigneeAccountId || '',
                    assigneeDisplayName: a.assigneeDisplayName || 'Unassigned',
                  };
                });
                return { ...prev, plan: { ...prev.plan, tasks } };
              });
              setMsg({ type: 'ok', text: `Applied ${scenario.strategyName} assignments to the remediation plan.` });
            }}
          />
        </>
      )}

      {(activeWorkflows || []).length > 0 && (
        <div className="st-panel">
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Approved Remediation Workflows ({activeWorkflows.length})</h3>
          {activeWorkflows.slice(0, 8).map((w) => (
            <div key={w.planId} className="st-stat" style={{ marginBottom: 8, fontSize: 12 }}>
              <div className="st-between">
                <strong>{w.findingKey} ({w.ruleId}) — Approved by {w.approvedBy}</strong>
                <span className="st-muted">{w.approvedAt.slice(0, 16).replace('T', ' ')}</span>
              </div>
              <div style={{ marginTop: 4 }}>
                Created:{' '}
                {(w.created || []).map((c) => (
                  <button key={c.key} className="st-link" style={{ marginRight: 8 }} onClick={() => openJiraIssue(c.key)}>
                    {c.key} ({c.assignee})
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
