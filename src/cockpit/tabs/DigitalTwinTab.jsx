import React, { useMemo, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';
import { AEB_COMPONENTS, DEFAULT_PARAMS, SIMULATION_EQUATIONS, runAebSimulation } from '../../domain/digitalTwin';

export default function DigitalTwinTab({ savedScenarios, onRefresh }) {
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [selectedComp, setSelectedComp] = useState('sensor_input');
  const [scenarioName, setScenarioName] = useState('AEB High-Latency Scenario');
  const [showEq, setShowEq] = useState(false);
  const [msg, setMsg] = useState(null);

  const sim = useMemo(() => runAebSimulation(params, DEFAULT_PARAMS, null), [params]);

  const saveScenario = async () => {
    const res = await callBackend('saveTwinScenario', { scenario: { name: scenarioName, params, outputs: sim.outputs } });
    if (res.ok) {
      setMsg({ type: 'ok', text: `Saved scenario "${scenarioName}".` });
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  const proposeJiraTask = async () => {
    const res = await callBackend('createTwinVerificationTask', {
      scenarioName,
      summary: `[SIM-PROPOSED] Verify ${scenarioName} (${params.speedKmh} km/h, ${params.sensorLatencyMs}ms latency)`,
      linkedKeys: sim.affectedRequirements.map((r) => r.key),
    });
    if (res.ok) {
      setMsg({ type: 'ok', text: res.data.message });
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="st-banner info">
        <span>
          <strong>SIMULATED RESULT (Deterministic What-If Model):</strong> {SIMULATION_EQUATIONS.disclaimer}
        </span>
        <button className="st-btn" onClick={() => setShowEq((v) => !v)}>{showEq ? 'Hide Equations' : 'View Equations'}</button>
      </div>

      {showEq && (
        <div className="st-panel">
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Documented Analytical Equations</h3>
          {SIMULATION_EQUATIONS.equations.map((eq, i) => (
            <div key={i} className="st-mono" style={{ fontSize: 12, marginBottom: 4 }}>{eq}</div>
          ))}
        </div>
      )}

      {msg && <div className={`st-banner ${msg.type}`}><span>{msg.text}</span><button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button></div>}

      <div className="st-panel">
        <h3 style={{ margin: '0 0 10px', fontSize: 13 }}>AEB System Architecture Pipeline</h3>
        <div className="st-row">
          {AEB_COMPONENTS.map((c) => {
            const st = sim.componentStates[c.id] || 'NOMINAL';
            const cls = st === 'FAILED' ? 'err' : st === 'DEGRADED' ? 'warn' : 'ok';
            return (
              <button
                key={c.id}
                className={`st-btn ${selectedComp === c.id ? 'st-btn-primary' : ''}`}
                onClick={() => setSelectedComp(c.id)}
              >
                <div>{c.name}</div>
                <span className={`st-badge ${cls}`} style={{ marginTop: 4 }}>{st}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="st-grid-2">
        <div className="st-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="st-between">
            <h3 style={{ margin: 0, fontSize: 13 }}>Simulation Parameters</h3>
            <button className="st-btn" onClick={() => setParams(DEFAULT_PARAMS)}>Reset Baseline</button>
          </div>
          <label className="st-between"><span>Vehicle Speed (km/h)</span><input type="number" className="st-input" value={params.speedKmh} onChange={(e) => setParams({ ...params, speedKmh: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Obstacle Distance (m)</span><input type="number" className="st-input" value={params.obstacleDistanceM} onChange={(e) => setParams({ ...params, obstacleDistanceM: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Sensor Latency (ms)</span><input type="number" className="st-input" value={params.sensorLatencyMs} onChange={(e) => setParams({ ...params, sensorLatencyMs: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Detection Confidence Threshold</span><input type="number" step="0.05" min="0.1" max="0.99" className="st-input" value={params.confidenceThreshold} onChange={(e) => setParams({ ...params, confidenceThreshold: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Classification Error (%)</span><input type="number" className="st-input" value={params.classificationErrorPct} onChange={(e) => setParams({ ...params, classificationErrorPct: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Braking Decision Delay (ms)</span><input type="number" className="st-input" value={params.decisionDelayMs} onChange={(e) => setParams({ ...params, decisionDelayMs: Number(e.target.value) })} /></label>
          <label className="st-between"><span>Actuation Delay (ms)</span><input type="number" className="st-input" value={params.actuationDelayMs} onChange={(e) => setParams({ ...params, actuationDelayMs: Number(e.target.value) })} /></label>
          <label className="st-row"><input type="checkbox" checked={params.sensorFailure} onChange={(e) => setParams({ ...params, sensorFailure: e.target.checked })} /><span>Inject Sensor Failure</span></label>
          <label className="st-row"><input type="checkbox" checked={params.missingSensorInput} onChange={(e) => setParams({ ...params, missingSensorInput: e.target.checked })} /><span>Inject Missing Sensor Input</span></label>
        </div>

        <div className="st-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 13 }}>Simulated Outputs &amp; Before/After Delta</h3>
          <div className="st-grid-4">
            <div className="st-stat"><div className="st-stat-label">Collision Avoided</div><div className="st-stat-val" style={{ color: sim.outputs.collisionAvoided ? 'var(--ok)' : 'var(--err)' }}>{sim.outputs.collisionAvoided ? 'YES' : 'NO'}</div></div>
            <div className="st-stat"><div className="st-stat-label">Stopping Dist</div><div className="st-stat-val">{sim.outputs.stoppingDistanceM} m</div></div>
            <div className="st-stat"><div className="st-stat-label">Safety Margin</div><div className="st-stat-val">{sim.outputs.safetyMarginM} m</div></div>
            <div className="st-stat"><div className="st-stat-label">Pipeline Latency</div><div className="st-stat-val">{sim.outputs.totalLatencyMs} ms</div></div>
          </div>

          <div className="st-muted" style={{ fontSize: 12 }}>
            Delta vs Baseline: Stopping {sim.beforeAfter.stoppingDistanceDeltaM >= 0 ? '+' : ''}{sim.beforeAfter.stoppingDistanceDeltaM} m · Latency {sim.beforeAfter.latencyDeltaMs >= 0 ? '+' : ''}{sim.beforeAfter.latencyDeltaMs} ms
          </div>

          <div>
            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>Event Timeline</div>
            {sim.timeline.map((t, i) => (
              <div key={i} className="st-mono" style={{ fontSize: 11, padding: '3px 0', borderBottom: '1px solid rgba(35,48,64,0.4)' }}>
                t={t.tMs}ms · {t.component}: {t.event}
              </div>
            ))}
          </div>

          <div className="st-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <input className="st-input" value={scenarioName} onChange={(e) => setScenarioName(e.target.value)} />
            <button className="st-btn" onClick={saveScenario}>Save Scenario</button>
            <button className="st-btn st-btn-primary" onClick={proposeJiraTask}>Propose Verification Task in Jira</button>
          </div>
        </div>
      </div>

      {savedScenarios && savedScenarios.length > 0 && (
        <div className="st-panel">
          <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>Saved Scenarios ({savedScenarios.length})</h3>
          <div className="st-row">
            {savedScenarios.map((s) => (
              <button key={s.id} className="st-btn" onClick={() => { setScenarioName(s.name); setParams(s.params); }}>
                {s.name} ({s.outputs && s.outputs.collisionAvoided ? 'SAFE' : 'COLLISION'})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
