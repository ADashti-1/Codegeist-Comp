import React, { useEffect, useState } from 'react';
import { callBackend, openJiraIssue } from '../bridge';
import { exportGsnMarkdown, GSN_TYPES } from '../../domain/gsn';

const TYPE_STYLE = {
  GOAL: { stroke: '#38bdf8', label: 'G' },
  STRATEGY: { stroke: '#a371f7', label: 'S' },
  CONTEXT: { stroke: '#8b949e', label: 'C' },
  ASSUMPTION: { stroke: '#d29922', label: 'A' },
  JUSTIFICATION: { stroke: '#d29922', label: 'J' },
  SOLUTION: { stroke: '#3fb950', label: 'Sn' },
  DEFEATER: { stroke: '#f85149', label: 'D' },
};

export default function SafetyCaseTab({ gsn, proposals, onRefresh }) {
  const [doc, setDoc] = useState(gsn || { nodes: [], edges: [] });
  const [selectedId, setSelectedId] = useState(null);
  const [search, setSearch] = useState('');
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 30, y: 20 });
  const [drag, setDrag] = useState(null);
  const [msg, setMsg] = useState(null);
  const [exportMd, setExportMd] = useState(null);

  useEffect(() => {
    if (gsn) setDoc(gsn);
  }, [gsn]);

  const nodes = doc.nodes || [];
  const edges = doc.edges || [];
  const selected = nodes.find((n) => n.id === selectedId) || null;

  const updateNode = (id, patch) => {
    setDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    }));
  };

  const addNode = (type) => {
    const id = `${type.slice(0, 2)}-${nodes.length + 1}`;
    const newNode = {
      id,
      type,
      title: `New ${type} element`,
      description: '',
      jiraKeys: [],
      evidenceIds: [],
      x: 240 + (nodes.length % 4) * 180,
      y: 260,
    };
    const newEdges = selectedId ? [...edges, { id: `${selectedId}->${id}`, source: selectedId, target: id, kind: 'supportedBy' }] : edges;
    setDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode], edges: newEdges }));
    setSelectedId(id);
  };

  const acceptProposal = (p) => {
    setDoc((prev) => ({
      ...prev,
      nodes: [...prev.nodes, p.suggestedNode],
      edges: p.suggestedParentId
        ? [...prev.edges, { id: `${p.suggestedParentId}->${p.suggestedNode.id}`, source: p.suggestedParentId, target: p.suggestedNode.id, kind: 'supportedBy' }]
        : prev.edges,
    }));
    setMsg({ type: 'ok', text: `Accepted AI proposal: ${p.title}. Click Save GSN to persist.` });
  };

  const save = async () => {
    const res = await callBackend('saveGsn', { gsnDoc: doc });
    if (res.ok) {
      setMsg({ type: 'ok', text: `Saved GSN Safety Case (${res.data.updatedAt.slice(0, 16)}).` });
      if (onRefresh) onRefresh();
    } else {
      setMsg({ type: 'err', text: res.error });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="st-panel st-between">
        <div className="st-row">
          <input className="st-input" placeholder="Search GSN nodes…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {Object.values(GSN_TYPES).map((t) => (
            <button key={t} className="st-btn" onClick={() => addNode(t)}>+ {t}</button>
          ))}
        </div>
        <div className="st-row">
          <button className="st-btn st-btn-primary" onClick={save}>Save GSN</button>
          <button className="st-btn" onClick={() => setExportMd(exportGsnMarkdown(doc))}>Export Markdown</button>
        </div>
      </div>

      {msg && <div className={`st-banner ${msg.type}`}><span>{msg.text}</span><button className="st-btn" onClick={() => setMsg(null)}>Dismiss</button></div>}

      <div className="st-split">
        <div
          className="st-canvas-wrap"
          onMouseDown={(e) => setDrag({ mode: 'pan', startX: e.clientX - pan.x, startY: e.clientY - pan.y })}
          onMouseMove={(e) => {
            if (!drag) return;
            if (drag.mode === 'pan') setPan({ x: e.clientX - drag.startX, y: e.clientY - drag.startY });
            else if (drag.mode === 'node') {
              updateNode(drag.id, {
                x: drag.origX + (e.clientX - drag.startX) / zoom,
                y: drag.origY + (e.clientY - drag.startY) / zoom,
              });
            }
          }}
          onMouseUp={() => setDrag(null)}
          onWheel={(e) => {
            e.preventDefault();
            setZoom((z) => Math.min(1.8, Math.max(0.4, Number((z + (e.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)))));
          }}
        >
          <svg width="100%" height="100%">
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {edges.map((e) => {
                const s = nodes.find((n) => n.id === e.source);
                const t = nodes.find((n) => n.id === e.target);
                if (!s || !t) return null;
                return (
                  <line
                    key={e.id}
                    x1={(s.x || 0) + 110}
                    y1={(s.y || 0) + 64}
                    x2={(t.x || 0) + 110}
                    y2={t.y || 0}
                    stroke={e.kind === 'inContextOf' ? '#8b949e' : '#38bdf8'}
                    strokeDasharray={e.kind === 'inContextOf' ? '4 4' : undefined}
                    strokeWidth="1.5"
                  />
                );
              })}

              {nodes.map((n) => {
                const st = TYPE_STYLE[n.type] || TYPE_STYLE.GOAL;
                const match = !search.trim() || `${n.id} ${n.title} ${(n.jiraKeys || []).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase());
                const dynColor = n.dynamicStatus === 'EVIDENCE_FAILED' ? '#f85149' : n.dynamicStatus === 'REASSESSMENT_REQUIRED' || n.dynamicStatus === 'TRACEABILITY_LOST' ? '#d29922' : st.stroke;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x || 100}, ${n.y || 100})`}
                    style={{ cursor: 'grab', opacity: match ? 1 : 0.25 }}
                    onMouseDown={(ev) => {
                      ev.stopPropagation();
                      setSelectedId(n.id);
                      setDrag({ mode: 'node', id: n.id, startX: ev.clientX, startY: ev.clientY, origX: n.x || 100, origY: n.y || 100 });
                    }}
                  >
                    <rect
                      width="220"
                      height="64"
                      rx={n.type === 'SOLUTION' ? 32 : n.type === 'CONTEXT' || n.type === 'ASSUMPTION' ? 14 : 3}
                      fill="var(--ds-surface-raised, #ffffff)"
                      stroke={selectedId === n.id ? '#0c66e4' : dynColor}
                      strokeWidth={selectedId === n.id ? 2.2 : 1.4}
                    />
                    <text x="12" y="18" fill={dynColor} fontSize="10" fontFamily="monospace" fontWeight="700">
                      [{st.label}] {n.id} · {n.dynamicStatus || 'CURRENT'}
                    </text>
                    <text x="12" y="36" fill="var(--ds-text, #172b4d)" fontSize="11">{(n.title || '').slice(0, 30)}</text>
                    <text x="12" y="52" fill="var(--ds-text-subtle, #44546f)" fontSize="9" fontFamily="monospace">
                      {(n.jiraKeys || []).join(', ') || 'No Jira ref'}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>

        <div className="st-drawer" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 13 }}>GSN Node Editor</h3>
          {selected ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="st-between">
                <span className="st-mono" style={{ fontSize: 12 }}>{selected.id} ({selected.type})</span>
                {selected.livingEvidenceState && (
                  <span className={`st-badge ${selected.livingEvidenceState === 'AVAILABLE' ? 'ok' : selected.livingEvidenceState === 'MISSING' || selected.livingEvidenceState === 'POTENTIALLY_INVALIDATED' ? 'err' : 'warn'}`}>
                    {selected.livingEvidenceState}
                  </span>
                )}
              </div>
              <input className="st-input" value={selected.title} onChange={(e) => updateNode(selected.id, { title: e.target.value })} />
              <input
                className="st-input"
                placeholder="Jira keys (comma-separated)"
                value={(selected.jiraKeys || []).join(', ')}
                onChange={(e) => updateNode(selected.id, { jiraKeys: e.target.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) })}
              />
              {(selected.jiraKeys || []).length > 0 && (
                <div className="st-row" style={{ fontSize: 12 }}>
                  <span className="st-muted">Linked Jira:</span>
                  {selected.jiraKeys.map((k) => (
                    <button key={k} className="st-link" onClick={() => openJiraIssue(k)}>{k}</button>
                  ))}
                </div>
              )}
              {selected.sufficiencyNote && (
                <div className="st-muted" style={{ fontSize: 11 }}>{selected.sufficiencyNote}</div>
              )}
              {selected.dynamicReasons && selected.dynamicReasons.length > 0 && (
                <div className="st-badge warn">{selected.dynamicReasons.join('; ')}</div>
              )}
            </div>
          ) : (
            <p className="st-muted" style={{ fontSize: 12 }}>Click a GSN node to edit its claim, Jira references, or attach evidence.</p>
          )}

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>AI Assessor Proposals ({(proposals || []).length})</h3>
            {(proposals || []).length === 0 ? (
              <p className="st-muted" style={{ fontSize: 12 }}>No structural GSN gaps detected.</p>
            ) : (
              proposals.map((p) => (
                <div key={p.id} className="st-stat" style={{ marginBottom: 8 }}>
                  <div className="st-badge info" style={{ marginBottom: 4 }}>AI PROPOSAL · {p.proposalType}</div>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>{p.title}</div>
                  <div className="st-muted" style={{ fontSize: 11, margin: '4px 0 6px' }}>{p.rationale}</div>
                  <button className="st-btn st-btn-primary" onClick={() => acceptProposal(p)}>Accept Proposal</button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {exportMd && (
        <div className="st-panel">
          <div className="st-between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>Exported GSN Safety Case (Markdown)</h3>
            <button className="st-btn" onClick={() => setExportMd(null)}>Close</button>
          </div>
          <textarea className="st-textarea" rows={10} readOnly value={exportMd} />
        </div>
      )}
    </div>
  );
}
