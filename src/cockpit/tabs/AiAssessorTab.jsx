import React from 'react';
import { openJiraIssue } from '../bridge';

export default function AiAssessorTab({ readiness, gsnProposals, onNavigate, onInvestigateFinding }) {
  const gaps = (readiness && readiness.gaps) || [];
  const proposals = gsnProposals || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-panel">
        <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Safety Assessor (Rovo Agent &amp; MCP Server)</h3>
        <p className="st-muted" style={{ margin: '0 0 10px' }}>
          SafetyThread exposes 8 Rovo Agent actions and 7 MCP tools (`analyze-change-impact`, `get-safety-thread`, `find-traceability-gaps`, `assess-release-readiness`, `get-safety-evidence`, `export-safety-case`, `quick-fix-finding`).
        </p>
        <div className="st-row">
          <span className="st-badge info">Rovo Prompt: "Is {readiness ? readiness.projectKey : 'AEB'} ready for the next safety release?"</span>
          <span className="st-badge info">Rovo Prompt: "Which ASIL D requirements are missing tests?"</span>
        </div>
      </div>

      <div className="st-grid-2">
        <div className="st-panel">
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>AI GSN Safety Case Proposals ({proposals.length})</h3>
          {proposals.length === 0 ? (
            <p className="st-muted">No GSN proposals at this time.</p>
          ) : (
            proposals.map((p) => (
              <div key={p.id} className="st-stat" style={{ marginBottom: 8 }}>
                <div className="st-badge info" style={{ marginBottom: 4 }}>AI PROPOSAL · {p.proposalType}</div>
                <div style={{ fontWeight: 600 }}>{p.title}</div>
                <div className="st-muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>{p.rationale}</div>
                <button className="st-btn" onClick={() => onNavigate('safety_case')}>Review in Safety Case</button>
              </div>
            ))
          )}
        </div>

        <div className="st-panel">
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Top Traceability Blockers ({gaps.filter((g) => g.severity === 'blocker').length})</h3>
          {gaps.filter((g) => g.severity === 'blocker').slice(0, 8).map((g, i) => (
            <div key={i} className="st-stat" style={{ marginBottom: 8 }}>
              <div className="st-between">
                <div className="st-row">
                  <span className="st-badge err">{g.ruleId}</span>
                  <button className="st-link" onClick={() => openJiraIssue(g.key)}>{g.key}</button>
                  <span className="st-mono">ASIL {g.asil}</span>
                </div>
                {onInvestigateFinding && (
                  <button className="st-btn" onClick={() => onInvestigateFinding(g)}>Investigate</button>
                )}
              </div>
              <div style={{ fontSize: 12, marginTop: 4 }}>{g.message}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
