import React, { useEffect, useMemo, useState } from 'react';
import { openJiraIssue } from '../bridge';
import { getUpstreamDownstream } from '../../domain/graphExplorer';
import ChangeImpactTab from './ChangeImpactTab';

const TYPE_COLOR = {
  hazard: '#f85149',
  safety_goal: '#a371f7',
  fsr: '#38bdf8',
  tsr: '#58a6ff',
  implementation: '#3fb950',
  test_case: '#d29922',
  verification_result: '#2ea043',
  safety_case_claim: '#bc8cff',
};

export default function SafetyGraphTab({ explorer, onRefresh }) {
  const [subView, setSubView] = useState('graph');
  const [impactKey, setImpactKey] = useState('');
  const [positions, setPositions] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [asilFilter, setAsilFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [stageFilter, setStageFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [goalFilter, setGoalFilter] = useState('all');
  const [searchKey, setSearchKey] = useState('');
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 20, y: 20 });
  const [dragState, setDragState] = useState(null);

  useEffect(() => {
    if (!explorer || !explorer.nodes) return;
    const init = {};
    for (const n of explorer.nodes) init[n.id] = { x: n.x, y: n.y };
    setPositions(init);
  }, [explorer]);

  const nodes = explorer && explorer.nodes ? explorer.nodes : [];
  const edges = explorer && explorer.edges ? explorer.edges : [];
  const safetyGoals = useMemo(() => nodes.filter((n) => n.nodeType === 'safety_goal'), [nodes]);

  const goalScopeIds = useMemo(() => {
    if (goalFilter === 'all') return null;
    const { upstreamIds, downstreamIds } = getUpstreamDownstream(edges, goalFilter);
    return new Set([goalFilter, ...upstreamIds, ...downstreamIds]);
  }, [edges, goalFilter]);

  const visibleNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (goalScopeIds && !goalScopeIds.has(n.id)) return false;
      if (asilFilter !== 'all' && n.asil !== asilFilter) return false;
      if (typeFilter !== 'all' && n.nodeType !== typeFilter) return false;
      if (stageFilter !== 'all' && n.lifecycleStage !== stageFilter) return false;
      if (statusFilter !== 'all' && n.statusCategory !== statusFilter) return false;
      if (searchKey.trim() && !`${n.key} ${n.summary}`.toLowerCase().includes(searchKey.trim().toLowerCase())) return false;
      return true;
    });
  }, [nodes, goalScopeIds, asilFilter, typeFilter, stageFilter, statusFilter, searchKey]);

  const visibleSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);
  const visibleEdges = useMemo(() => edges.filter((e) => visibleSet.has(e.source) && visibleSet.has(e.target)), [edges, visibleSet]);

  const highlight = useMemo(() => {
    if (!selectedId) return { up: new Set(), down: new Set() };
    const { upstreamIds, downstreamIds } = getUpstreamDownstream(edges, selectedId);
    return { up: upstreamIds, down: downstreamIds };
  }, [edges, selectedId]);

  const selectedNode = nodes.find((n) => n.id === selectedId) || null;

  const onMouseDownCanvas = (e) => {
    if (e.target.dataset && e.target.dataset.nodeid) return;
    setDragState({ mode: 'pan', startX: e.clientX - pan.x, startY: e.clientY - pan.y });
  };

  const onMouseMove = (e) => {
    if (!dragState) return;
    if (dragState.mode === 'pan') {
      setPan({ x: e.clientX - dragState.startX, y: e.clientY - dragState.startY });
    } else if (dragState.mode === 'node') {
      const dx = (e.clientX - dragState.startX) / zoom;
      const dy = (e.clientY - dragState.startY) / zoom;
      setPositions((prev) => ({
        ...prev,
        [dragState.nodeId]: { x: dragState.origX + dx, y: dragState.origY + dy },
      }));
    }
  };

  const onMouseUp = () => setDragState(null);

  if (!nodes.length) {
    return (
      <div className="st-panel">
        <p className="st-muted">No safety graph nodes available. Load the AEB demo safety case in Overview or label Jira issues with fusa-*.</p>
      </div>
    );
  }

  const fitToView = () => {
    if (!visibleNodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of visibleNodes) {
      const p = positions[n.id] || { x: n.x, y: n.y };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + 170);
      maxY = Math.max(maxY, p.y + 64);
    }
    const w = Math.max(200, maxX - minX + 40);
    const h = Math.max(200, maxY - minY + 40);
    const nextZoom = Math.min(1.5, Math.max(0.35, Math.min(820 / w, 480 / h)));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: Math.round(20 - minX * nextZoom), y: Math.round(20 - minY * nextZoom) });
  };

  if (subView === 'impact') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="st-tabs" style={{ marginBottom: 4 }}>
          <button className="st-tab" onClick={() => setSubView('graph')}>Traceability Graph</button>
          <button className="st-tab active" onClick={() => setSubView('impact')}>Change Impact Analysis</button>
        </div>
        <ChangeImpactTab explorer={explorer} onRefresh={onRefresh} initialKey={impactKey} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="st-tabs" style={{ marginBottom: 4 }}>
        <button className="st-tab active" onClick={() => setSubView('graph')}>Traceability Graph</button>
        <button className="st-tab" onClick={() => setSubView('impact')}>Change Impact Analysis</button>
      </div>
      <div className="st-panel st-between">
        <div className="st-row">
          <input className="st-input" placeholder="Search Jira key (e.g. AEB-14)…" value={searchKey} onChange={(e) => setSearchKey(e.target.value)} />
          <select className="st-select" value={asilFilter} onChange={(e) => setAsilFilter(e.target.value)}>
            <option value="all">All ASILs</option>
            <option value="D">ASIL D</option>
            <option value="C">ASIL C</option>
            <option value="B">ASIL B</option>
            <option value="A">ASIL A</option>
            <option value="QM">QM</option>
          </select>
          <select className="st-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">All node types</option>
            <option value="hazard">Hazards</option>
            <option value="safety_goal">Safety Goals</option>
            <option value="fsr">FSRs</option>
            <option value="tsr">TSRs</option>
            <option value="implementation">Implementation</option>
            <option value="test_case">Test Cases</option>
            <option value="verification_result">Verification Results</option>
            <option value="safety_case_claim">Safety Case Claims</option>
          </select>
          <select className="st-select" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
            <option value="all">All stages</option>
            <option value="Concept">Concept</option>
            <option value="System">System</option>
            <option value="Software">Software</option>
            <option value="Verification">Verification</option>
            <option value="Safety Case">Safety Case</option>
          </select>
          <select className="st-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="new">To Do</option>
            <option value="indeterminate">In Progress</option>
            <option value="done">Done</option>
          </select>
          <select className="st-select" value={goalFilter} onChange={(e) => setGoalFilter(e.target.value)}>
            <option value="all">Full-system overview</option>
            {safetyGoals.map((g) => (
              <option key={g.id} value={g.id}>Isolate: {g.key}</option>
            ))}
          </select>
        </div>
        <div className="st-row">
          <button className="st-btn" onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}>Zoom +</button>
          <button className="st-btn" onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}>Zoom −</button>
          <button className="st-btn" onClick={fitToView}>Fit to view</button>
          <button className="st-btn" onClick={() => { setZoom(0.85); setPan({ x: 20, y: 20 }); setGoalFilter('all'); }}>Reset view</button>
        </div>
      </div>

      <div className="st-row" style={{ fontSize: 11 }}>
        <span className="st-badge info">Nodes: {visibleNodes.length}</span>
        <span className="st-badge">Jira Links: {explorer.stats.jiraEdges} (solid)</span>
        <span className="st-badge warn">Inferred by SafetyThread: {explorer.stats.inferredEdges} (dashed)</span>
        <span className="st-badge err">Missing Links: {explorer.stats.missingEdges} (dotted)</span>
      </div>

      <div className="st-split">
        <div
          className="st-canvas-wrap"
          onMouseDown={onMouseDownCanvas}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onWheel={(e) => {
            e.preventDefault();
            setZoom((z) => Math.min(2, Math.max(0.35, Number((z + (e.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)))));
          }}
        >
          <svg width="100%" height="100%">
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {visibleEdges.map((e) => {
                const s = positions[e.source];
                const t = positions[e.target];
                if (!s || !t) return null;
                const isRel = selectedId && (e.source === selectedId || e.target === selectedId || (highlight.up.has(e.source) && highlight.up.has(e.target)) || (highlight.down.has(e.source) && highlight.down.has(e.target)));
                const stroke = e.missing ? '#f85149' : e.inferred ? '#d29922' : isRel ? '#38bdf8' : '#304054';
                const dash = e.missing ? '3 4' : e.inferred ? '6 4' : undefined;
                return (
                  <line
                    key={e.id}
                    x1={s.x + 170}
                    y1={s.y + 28}
                    x2={t.x}
                    y2={t.y + 28}
                    stroke={stroke}
                    strokeWidth={isRel ? 2 : 1.25}
                    strokeDasharray={dash}
                    opacity={selectedId && !isRel ? 0.25 : 0.9}
                  />
                );
              })}

              {visibleNodes.map((n) => {
                const pos = positions[n.id] || { x: n.x, y: n.y };
                const isSel = selectedId === n.id;
                const isUp = highlight.up.has(n.id);
                const isDown = highlight.down.has(n.id);
                const dimmed = selectedId && !isSel && !isUp && !isDown;
                const accent = n.isMissing ? '#f85149' : TYPE_COLOR[n.nodeType] || '#38bdf8';

                return (
                  <g
                    key={n.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    style={{ cursor: 'grab', opacity: dimmed ? 0.3 : 1 }}
                    onMouseDown={(ev) => {
                      ev.stopPropagation();
                      setSelectedId(n.id);
                      setDragState({ mode: 'node', nodeId: n.id, startX: ev.clientX, startY: ev.clientY, origX: pos.x, origY: pos.y });
                    }}
                  >
                    <rect
                      width="170"
                      height="56"
                      rx="3"
                      fill="var(--ds-surface-raised, #ffffff)"
                      stroke={isSel ? '#0c66e4' : isUp ? '#6e5dc6' : isDown ? '#22a06b' : accent}
                      strokeWidth={isSel ? 2.2 : 1.2}
                      strokeDasharray={n.isMissing ? '4 3' : undefined}
                    />
                    <rect width="4" height="56" rx="2" fill={accent} />
                    <text x="12" y="18" fill="var(--ds-text, #172b4d)" fontSize="11" fontFamily="monospace" fontWeight="700">
                      {n.key} {n.asil !== 'n/a' ? `[${n.asil}]` : ''}
                    </text>
                    <text x="12" y="34" fill="var(--ds-text-subtle, #44546f)" fontSize="10">
                      {n.levelName.slice(0, 24)}
                    </text>
                    <text x="12" y="48" fill="var(--ds-text-subtlest, #626f86)" fontSize="9">
                      {(n.summary || '').slice(0, 26)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>

        <div className="st-drawer">
          <h3 style={{ margin: '0 0 10px', fontSize: 13 }}>Node Inspector</h3>
          {selectedNode ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="st-row">
                <span className="st-badge info">{selectedNode.key}</span>
                {selectedNode.asil !== 'n/a' && <span className="st-badge warn">ASIL {selectedNode.asil}</span>}
                {selectedNode.inferred && <span className="st-badge warn">Inferred</span>}
                {selectedNode.isMissing && <span className="st-badge err">Missing</span>}
              </div>
              <div style={{ fontWeight: 600 }}>{selectedNode.summary}</div>
              <div className="st-muted" style={{ fontSize: 12 }}>Type: {selectedNode.levelName} · Status: {selectedNode.status}</div>
              <div className="st-muted" style={{ fontSize: 12 }}>
                Upstream: {highlight.up.size} · Downstream: {highlight.down.size}
              </div>
              {!selectedNode.isVirtual && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button className="st-btn st-btn-primary" onClick={() => openJiraIssue(selectedNode.key)}>
                    Open {selectedNode.key} in Jira
                  </button>
                  <button
                    className="st-btn"
                    onClick={() => {
                      setImpactKey(selectedNode.key);
                      setSubView('impact');
                    }}
                  >
                    Analyze Change Impact
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="st-muted">Click any node in the graph to inspect its metadata, highlight upstream/downstream dependencies, or open it in Jira.</p>
          )}
        </div>
      </div>
    </div>
  );
}
