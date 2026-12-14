import React, { useCallback, useEffect, useState } from 'react';
import { callBackend } from './bridge';
import OverviewTab from './tabs/OverviewTab';
import SafetyGraphTab from './tabs/SafetyGraphTab';
import ChangeImpactTab from './tabs/ChangeImpactTab';
import EvidenceTab from './tabs/EvidenceTab';
import SafetyCaseTab from './tabs/SafetyCaseTab';
import DigitalTwinTab from './tabs/DigitalTwinTab';
import AiAssessorTab from './tabs/AiAssessorTab';

const TABS = [
  ['overview', 'Overview'],
  ['safety_graph', 'Safety Graph'],
  ['change_impact', 'Change Impact'],
  ['evidence', 'Evidence'],
  ['safety_case', 'Safety Case'],
  ['digital_twin', 'Digital Twin'],
  ['ai_assessor', 'AI Assessor'],
];

export default function App() {
  const [tab, setTab] = useState('overview');
  const [fixVersion, setFixVersion] = useState('');
  const [state, setState] = useState({ loading: true, res: null });

  const load = useCallback(async (version = fixVersion) => {
    setState((s) => ({ ...s, loading: true }));
    const res = await callBackend('getWorkspaceBundle', { fixVersion: version || undefined });
    setState({ loading: false, res });
  }, [fixVersion]);

  useEffect(() => {
    load('');
  }, []);

  if (state.loading && !state.res) {
    return (
      <div className="st-shell">
        <div className="st-main">
          <div className="st-panel">Loading SafetyThread Engineering Platform…</div>
        </div>
      </div>
    );
  }

  if (!state.res || !state.res.ok) {
    return (
      <div className="st-shell">
        <div className="st-main">
          <div className="st-banner err">
            <span>{(state.res && state.res.error) || 'Failed to load SafetyThread workspace.'}</span>
            <button className="st-btn" onClick={() => load(fixVersion)}>Retry</button>
          </div>
        </div>
      </div>
    );
  }

  const bundle = state.res.data;
  const projectKey = bundle.readiness && bundle.readiness.projectKey;

  return (
    <div className="st-shell">
      <header className="st-topbar">
        <div className="st-brand">
          <span className="st-brand-title">SAFETYTHREAD</span>
          <span className="st-badge info">{projectKey}</span>
          <span className="st-muted" style={{ fontSize: 11 }}>ISO 26262 Engineering Platform</span>
        </div>

        <nav className="st-nav">
          {TABS.map(([id, label]) => (
            <button key={id} className={`st-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>

        <button className="st-btn" onClick={() => load(fixVersion)} disabled={state.loading}>
          {state.loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <main className="st-main">
        {tab === 'overview' && (
          <OverviewTab
            readiness={bundle.readiness}
            fixVersion={fixVersion}
            onChangeFixVersion={setFixVersion}
            onRefresh={load}
          />
        )}
        {tab === 'safety_graph' && <SafetyGraphTab explorer={bundle.explorer} />}
        {tab === 'change_impact' && <ChangeImpactTab explorer={bundle.explorer} onRefresh={() => load(fixVersion)} />}
        {tab === 'evidence' && (
          <EvidenceTab
            freshness={bundle.freshness}
            integrationStatus={bundle.integrationStatus}
            onRefresh={() => load(fixVersion)}
          />
        )}
        {tab === 'safety_case' && (
          <SafetyCaseTab
            gsn={bundle.gsn}
            proposals={bundle.gsnProposals}
            onRefresh={() => load(fixVersion)}
          />
        )}
        {tab === 'digital_twin' && (
          <DigitalTwinTab
            savedScenarios={bundle.twinScenarios}
            onRefresh={() => load(fixVersion)}
          />
        )}
        {tab === 'ai_assessor' && (
          <AiAssessorTab
            readiness={bundle.readiness}
            gsnProposals={bundle.gsnProposals}
            onNavigate={setTab}
          />
        )}
      </main>
    </div>
  );
}
