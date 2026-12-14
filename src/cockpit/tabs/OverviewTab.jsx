import React, { useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';

const QUICK_FIXABLE = new Set(['HAZ-001', 'SG-001', 'SG-002', 'FSR-001', 'TSR-001', 'VER-001', 'ASIL-001']);

export default function OverviewTab({ readiness, releaseAssurance, onRefresh, fixVersion, onChangeFixVersion, onInvestigateFinding }) {
  const [sevFilter, setSevFilter] = useState('all');
  const [asilFilter, setAsilFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(null);
  const [pendingFix, setPendingFix] = useState(null);
  const [msg, setMsg] = useState(null);
  const [exportMd, setExportMd] = useState(null);
  const [showTour, setShowTour] = useState(true);

  const r = readiness;
  if (!r) return null;

  const runSeed = async () => {
    setBusy('seed');
    setMsg(null);
    const res = await callBackend('seedDemo');
    setBusy(null);
    if (res.ok) {
      setMsg({ type: 'ok', text: res.data.alreadyPresent ? `Demo already present (${res.data.alreadyPresent} issues). Flagship: ${res.data.flagship}` : `Created ${res.data.created} demo issues, ${res.data.links} links. Flagship: ${res.data.flagship}` });
      onRefresh(fixVersion);
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const runRemoveDemo = async () => {
    setBusy('remove');
    setMsg(null);
    const res = await callBackend('removeDemo');
    setBusy(null);
    if (res.ok) {
      setMsg({ type: 'info', text: `Removed ${res.data.deleted} demo issue(s).` });
      onRefresh(fixVersion);
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const runQuickFix = async (g) => {
    const id = `${g.ruleId}-${g.key}`;
    setBusy(id);
    setMsg(null);
    const res = await callBackend('quickFixFinding', { issueKey: g.key, ruleId: g.ruleId });
    setBusy(null);
    if (res.ok) {
      setMsg({ type: 'ok', text: res.data.action });
      onRefresh(fixVersion);
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const runExport = async () => {
    setBusy('export');
    const res = await callBackend('exportSafetyCase', { fixVersion: fixVersion || undefined });
    setBusy(null);
    if (res.ok) setExportMd(res.data.markdown);
    else setMsg({ type: 'err', text: res.error });
  };

  if (r.verdict === 'NO_DATA' && !r.fixVersion) {
    return (
      <div className="st-panel" style={{ textAlign: 'center', padding: '42px 20px' }}>
        <h2 style={{ margin: '0 0 8px' }}>No safety thread in {r.projectKey} yet</h2>
        <p className="st-muted" style={{ maxWidth: 620, margin: '0 auto 18px' }}>
          SafetyThread reads Jira labels (fusa-hazard, fusa-safety-goal, fusa-fsr, fusa-tsr, fusa-test, asil-a…asil-d) and issue links.
          Load a realistic 19-issue Autonomous Emergency Braking (AEB) safety case to explore all 7 engineering workspaces.
        </p>
        <button className="st-btn st-btn-primary" onClick={runSeed} disabled={busy === 'seed'}>
          {busy === 'seed' ? 'Creating 19 issues…' : 'Load AEB demo safety case'}
        </button>
        {msg && <div className={`st-banner ${msg.type}`} style={{ marginTop: 14 }}>{msg.text}</div>}
      </div>
    );
  }

  const filteredGaps = (r.gaps || []).filter((g) => {
    if (sevFilter !== 'all' && g.severity !== sevFilter) return false;
    if (asilFilter !== 'all' && g.asil !== asilFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      if (!`${g.key} ${g.ruleId} ${g.summary} ${g.message} ${g.fix}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const verdictBadge = r.verdict === 'READY' ? 'ok' : r.verdict === 'CONDITIONAL' ? 'warn' : 'err';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {msg && (
        <div className={`st-banner ${msg.type}`}>
          <span>{msg.text}</span>
          <button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button>
        </div>
      )}

      {r.hasDemoData && showTour && (
        <div className="st-banner info">
          <span>
            <strong>AEB Demo Active — Quick Tour:</strong> Inspect the Traceability Matrix, click <strong>Investigate</strong> on any Finding, explore <strong>Traceability</strong> (Graph &amp; Change Impact), <strong>Workflows</strong>, <strong>Safety Case (GSN)</strong>, <strong>Baselines</strong>, and <strong>AI Assessor</strong>.
          </span>
          <button className="st-btn" onClick={() => setShowTour(false)}>Dismiss</button>
        </div>
      )}

      <div className="st-hero">
        <div className="st-between" style={{ marginBottom: 8 }}>
          <div className="st-row">
            <span style={{ fontSize: 28, fontWeight: 700 }}>{r.score}/100</span>
            <span className={`st-badge ${verdictBadge}`}>{r.verdict}</span>
            {releaseAssurance && (
              <span className={`st-badge ${releaseAssurance.outcome === 'BLOCKED' ? 'err' : 'info'}`}>
                Assurance: {releaseAssurance.outcome.replace(/_/g, ' ')}
              </span>
            )}
          </div>
          <div className="st-row">
            <select
              className="st-select"
              value={fixVersion}
              onChange={(e) => {
                onChangeFixVersion(e.target.value);
                onRefresh(e.target.value);
              }}
            >
              <option value="">All fix versions</option>
              {(r.versions || []).map((v) => (
                <option key={v.id} value={v.name}>{v.name}</option>
              ))}
            </select>
            <button className="st-btn" onClick={runExport} disabled={busy === 'export'}>
              {busy === 'export' ? 'Exporting…' : 'Export report'}
            </button>
          </div>
        </div>

        <div className="st-progress" role="progressbar" aria-valuenow={r.score} aria-valuemin={0} aria-valuemax={100}>
          <div className={`st-progress-fill ${r.verdict === 'READY' ? 'ok' : ''}`} style={{ width: `${Math.min(100, Math.max(0, r.score))}%` }} />
        </div>

        <div className="st-grid-4">
          <div className="st-stat"><div className="st-stat-label">Blocking findings</div><div className="st-stat-val" style={{ color: r.blockers ? 'var(--err)' : 'var(--ok)' }}>{r.blockers}</div></div>
          <div className="st-stat"><div className="st-stat-label">Major findings</div><div className="st-stat-val" style={{ color: r.majors ? 'var(--warn)' : 'var(--ok)' }}>{r.majors}</div></div>
          <div className="st-stat"><div className="st-stat-label">Verified requirements</div><div className="st-stat-val">{r.verifiedRequirementCount}/{r.requirementCount} ({r.verificationCoverage}%)</div></div>
          <div className="st-stat"><div className="st-stat-label">Tests (Pass / Fail / Pend)</div><div className="st-stat-val">{r.tests.passed} / {r.tests.failed} / {r.tests.pending}</div></div>
        </div>
      </div>

      <div className="st-grid-2">
        <div className="st-panel">
          <h3 style={{ margin: '0 0 4px', fontSize: 14 }}>ASIL distribution</h3>
          <p className="st-muted" style={{ margin: '0 0 12px', fontSize: 12 }}>Hazards, goals, requirements and implementation</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {Object.entries(r.asilDistribution || {}).filter(([, v]) => v > 0).map(([k, v]) => (
              <div key={k} className="st-between" style={{ fontSize: 13 }}>
                <span>{k === 'QM' || k === 'Unassigned' ? k : `ASIL ${k}`}</span>
                <span className="st-badge info">{v}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="st-panel">
          <h3 style={{ margin: '0 0 4px', fontSize: 14 }}>Safety lifecycle coverage</h3>
          <p className="st-muted" style={{ margin: '0 0 12px', fontSize: 12 }}>Items per V-model level</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {['Hazard', 'Safety Goal', 'Functional Safety Req', 'Technical Safety Req', 'Implementation', 'Verification'].map((lvl) => {
              const cnt = (r.countsByLevel && r.countsByLevel[lvl]) || 0;
              return (
                <div key={lvl} className="st-between" style={{ fontSize: 13 }}>
                  <span>{lvl}</span>
                  <span className="st-badge">{cnt}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="st-panel">
        <h3 style={{ margin: '0 0 10px', fontSize: 13 }}>Traceability matrix by safety goal</h3>
        <table className="st-table">
          <thead>
            <tr><th>Safety Goal</th><th>ASIL</th><th>Hazards</th><th>Reqs</th><th>Impl</th><th>Tests (P/F)</th><th>Verified</th></tr>
          </thead>
          <tbody>
            {(r.matrix || []).map((m) => (
              <tr key={m.key}>
                <td><button className="st-link" onClick={() => openJiraIssue(m.key)}>{m.key}</button> {m.summary}</td>
                <td><span className="st-badge info">ASIL {m.asil || '?'}</span></td>
                <td className="st-mono">{m.hazards.join(', ') || '—'}</td>
                <td className="st-mono">{m.requirements}</td>
                <td className="st-mono">{m.implementations}</td>
                <td className="st-mono">{m.tests} ({m.passedTests}/{m.failedTests})</td>
                <td><span className={`st-badge ${m.coverage === 100 ? 'ok' : m.coverage >= 50 ? 'warn' : 'err'}`}>{m.coverage}%</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="st-panel">
        <div className="st-between" style={{ marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 13 }}>Findings ({filteredGaps.length}{filteredGaps.length !== r.gaps.length ? ` of ${r.gaps.length}` : ''})</h3>
          <div className="st-row">
            <select className="st-select" value={sevFilter} onChange={(e) => setSevFilter(e.target.value)}>
              <option value="all">All severities</option>
              <option value="blocker">Blocker</option>
              <option value="major">Major</option>
              <option value="minor">Minor</option>
            </select>
            <select className="st-select" value={asilFilter} onChange={(e) => setAsilFilter(e.target.value)}>
              <option value="all">All ASILs</option>
              <option value="D">ASIL D</option>
              <option value="C">ASIL C</option>
              <option value="B">ASIL B</option>
              <option value="A">ASIL A</option>
              <option value="QM">QM</option>
            </select>
            <input className="st-input" placeholder="Search key, rule, text…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <table className="st-table">
          <thead>
            <tr><th>Severity</th><th>Rule</th><th>Issue</th><th>Level</th><th>ASIL</th><th>Problem</th><th>Fix</th><th>Action</th></tr>
          </thead>
          <tbody>
            {filteredGaps.map((g, idx) => {
              const id = `${g.ruleId}-${g.key}`;
              return (
                <tr key={`${id}-${idx}`}>
                  <td><span className={`st-badge ${g.severity === 'blocker' ? 'err' : 'warn'}`}>{g.severity.toUpperCase()}</span></td>
                  <td className="st-mono">{g.ruleId}</td>
                  <td><button className="st-link" onClick={() => openJiraIssue(g.key)}>{g.key}</button></td>
                  <td>{g.level}</td>
                  <td className="st-mono">{g.asil}</td>
                  <td>{g.message}</td>
                  <td className="st-muted">{g.fix}</td>
                  <td>
                    <div className="st-row">
                      {onInvestigateFinding && (
                        <button className="st-btn" onClick={() => onInvestigateFinding(g)}>
                          Investigate
                        </button>
                      )}
                      {QUICK_FIXABLE.has(g.ruleId) && (
                        <button className="st-btn st-btn-primary" disabled={busy === id} onClick={() => setPendingFix(g)}>
                          {busy === id ? 'Fixing…' : 'Quick fix'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pendingFix && (
        <div className="st-banner warn">
          <span>
            Confirm Jira Quick Fix for <strong>{pendingFix.key}</strong> ({pendingFix.ruleId}): {pendingFix.fix}
          </span>
          <div className="st-row">
            <button
              className="st-btn st-btn-primary"
              onClick={() => {
                const target = pendingFix;
                setPendingFix(null);
                runQuickFix(target);
              }}
            >
              Approve &amp; Execute
            </button>
            <button className="st-btn" onClick={() => setPendingFix(null)}>Cancel</button>
          </div>
        </div>
      )}

      {exportMd && (
        <div className="st-panel">
          <div className="st-between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>Exported Safety Case (Markdown)</h3>
            <button className="st-btn" onClick={() => setExportMd(null)}>Close</button>
          </div>
          <textarea className="st-textarea" rows={10} readOnly value={exportMd} />
        </div>
      )}

      <div className="st-row">
        <button className="st-btn" onClick={runSeed} disabled={busy === 'seed'}>
          {busy === 'seed' ? 'Creating demo…' : 'Load AEB demo safety case'}
        </button>
        {r.hasDemoData && (
          <button className="st-btn st-btn-danger" onClick={runRemoveDemo} disabled={busy === 'remove'}>
            {busy === 'remove' ? 'Removing…' : 'Remove demo data'}
          </button>
        )}
      </div>
    </div>
  );
}
