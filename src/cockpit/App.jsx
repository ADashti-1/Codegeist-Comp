import React, { useCallback, useEffect, useState } from 'react';
import { callBackend } from './bridge';
import OverviewTab from './tabs/OverviewTab';
import SafetyGraphTab from './tabs/SafetyGraphTab';
import FindingsTab from './tabs/FindingsTab';
import WorkflowsTab from './tabs/WorkflowsTab';
import SafetyCaseTab from './tabs/SafetyCaseTab';
import BaselinesTab from './tabs/BaselinesTab';
import AiAssessorTab from './tabs/AiAssessorTab';
import RulesTab from './tabs/RulesTab';

const TABS = [
  ['overview', 'Overview'],
  ['traceability', 'Traceability'],
  ['findings', 'Findings'],
  ['workflows', 'Workflows'],
  ['safety_case', 'Safety Case'],
  ['baselines', 'Baselines'],
  ['ai_assessor', 'AI Assessor'],
  ['rules', 'Rules'],
];

export default function App() {
  const [tab, setTab] = useState('overview');
  const [fixVersion, setFixVersion] = useState('');
  const [state, setState] = useState({ loading: true, res: null });
  const [findingSelection, setFindingSelection] = useState(null);
  const [workflowTarget, setWorkflowTarget] = useState(null);

  const investigateFinding = (g) => {
    if (!g || !g.key) return;
    setFindingSelection({ key: g.key, ruleId: g.ruleId });
    setTab('findings');
  };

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
        <div className="st-panel">Assembling the safety case…</div>
      </div>
    );
  }

  if (!state.res || !state.res.ok) {
    return (
      <div className="st-shell">
        <div className="st-banner err">
          <span>{(state.res && state.res.error) || 'SafetyThread could not load this project.'}</span>
          <button className="st-btn" onClick={() => load(fixVersion)}>Retry</button>
        </div>
      </div>
    );
  }

  const bundle = state.res.data;
  const r = bundle.readiness;
  const projectKey = r && r.projectKey;

  return (
    <div className="st-shell">
      <div className="st-page-header">
        <div>
          <h1 className="st-page-title">SafetyThread cockpit</h1>
          <p className="st-page-subtitle">
            ISO 26262 traceability and safety-case readiness for {projectKey}
            {r && r.fixVersion ? `, release ${r.fixVersion}` : ''}.
          </p>
        </div>
        <button className="st-btn" onClick={() => load(fixVersion)} disabled={state.loading}>
          {state.loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <nav className="st-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`st-tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <main className="st-main">
        {tab === 'overview' && (
          <OverviewTab
            readiness={bundle.readiness}
            releaseAssurance={bundle.releaseAssurance}
            fixVersion={fixVersion}
            onChangeFixVersion={setFixVersion}
            onRefresh={load}
            onInvestigateFinding={investigateFinding}
          />
        )}
        {tab === 'traceability' && <SafetyGraphTab explorer={bundle.explorer} onRefresh={() => load(fixVersion)} />}
        {tab === 'findings' && (
          <FindingsTab
            readiness={bundle.readiness}
            initialSelection={findingSelection}
            onRefresh={() => load(fixVersion)}
            onBuildWorkflow={(finding) => {
              setWorkflowTarget({ key: finding.key, ruleId: finding.ruleId });
              setTab('workflows');
            }}
          />
        )}
        {tab === 'workflows' && (
          <WorkflowsTab
            readiness={bundle.readiness}
            activeWorkflows={bundle.activeWorkflows}
            initialTarget={workflowTarget}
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
        {tab === 'baselines' && (
          <BaselinesTab
            freshness={bundle.freshness}
            integrationStatus={bundle.integrationStatus}
            impactHistory={bundle.impactHistory}
            actionLog={bundle.actionLog}
            savedScenarios={bundle.twinScenarios}
            onRefresh={() => load(fixVersion)}
          />
        )}
        {tab === 'ai_assessor' && (
          <AiAssessorTab
            readiness={bundle.readiness}
            gsnProposals={bundle.gsnProposals}
            onNavigate={setTab}
            onInvestigateFinding={investigateFinding}
          />
        )}
        {tab === 'rules' && (
          <RulesTab
            rulesCatalogue={bundle.rulesCatalogue}
            registryVersion={bundle.registryVersion}
            safetyPolicy={bundle.safetyPolicy}
            onRefresh={() => load(fixVersion)}
          />
        )}
      </main>
    </div>
  );
}
