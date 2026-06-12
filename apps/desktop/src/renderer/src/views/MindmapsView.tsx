import React, { useCallback, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Node,
  Edge,
  NodeChange,
  applyNodeChanges,
  addEdge,
  Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Mindmap } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { newId } from '../lib/ipc';

/**
 * Mindmaps space: every "transfer into graph" lands here, stored per
 * project. Nodes drag freely; double-click the canvas to add a node.
 */

const KIND_COLORS: Record<string, string> = {
  term: '#7aa2ff',
  claim: '#5fd0a5',
  method: '#f0b35f',
  paper: '#e07ab8',
};

export function MindmapsView() {
  const { data, mutate, openPaper } = useStore();
  const [activeId, setActiveId] = useState<string | null>(null);

  const map: Mindmap | undefined =
    data?.mindmaps.find((m) => m.id === activeId) ?? data?.mindmaps[0];

  const nodes: Node[] = useMemo(
    () =>
      (map?.nodes ?? []).map((n) => ({
        id: n.id,
        position: { x: n.x, y: n.y },
        data: { label: n.label },
        style: {
          background: 'var(--bg3)',
          color: 'var(--fg)',
          border: `2px solid ${KIND_COLORS[n.kind ?? ''] ?? 'var(--line)'}`,
          borderRadius: 10,
          fontSize: 12.5,
          padding: 6,
        },
      })),
    [map],
  );

  const edges: Edge[] = useMemo(
    () =>
      (map?.edges ?? []).map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        labelStyle: { fill: 'var(--fg-dim)', fontSize: 11 },
        style: { stroke: 'var(--line)' },
      })),
    [map],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      if (!map) return;
      const updated = applyNodeChanges(changes, nodes);
      mutate((d) => {
        const m = d.mindmaps.find((x) => x.id === map.id);
        if (!m) return;
        for (const un of updated) {
          const n = m.nodes.find((x) => x.id === un.id);
          if (n) {
            n.x = un.position.x;
            n.y = un.position.y;
          }
        }
        // handle deletions
        const ids = new Set(updated.map((u) => u.id));
        m.nodes = m.nodes.filter((n) => ids.has(n.id));
        m.edges = m.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
      });
    },
    [map, nodes, mutate],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (!map || !c.source || !c.target) return;
      mutate((d) => {
        const m = d.mindmaps.find((x) => x.id === map.id);
        m?.edges.push({ id: newId('me'), source: c.source!, target: c.target!, label: '' });
      });
    },
    [map, mutate],
  );

  if (!data) return null;

  return (
    <>
      <div className="toolbar">
        <select value={map?.id ?? ''} onChange={(e) => setActiveId(e.target.value)} style={{ maxWidth: 280 }}>
          {data.mindmaps.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          {!data.mindmaps.length && <option value="">— no mindmaps yet —</option>}
        </select>
        <button
          className="small"
          onClick={() => {
            const name = window.prompt('Mindmap name:', 'New mindmap');
            if (!name) return;
            mutate((d) =>
              d.mindmaps.push({
                id: newId('mm'),
                projectId: d.project.id,
                name,
                nodes: [{ id: newId('mn'), label: name, x: 200, y: 160 }],
                edges: [],
                createdAt: new Date().toISOString(),
              }),
            );
          }}
        >
          ＋ new
        </button>
        {map && (
          <>
            <button
              className="small"
              onClick={() => {
                const label = window.prompt('Node label:');
                if (!label) return;
                mutate((d) => {
                  const m = d.mindmaps.find((x) => x.id === map.id);
                  m?.nodes.push({ id: newId('mn'), label, x: 120 + Math.random() * 300, y: 100 + Math.random() * 240 });
                });
              }}
            >
              ＋ node
            </button>
            <button
              className="small"
              onClick={() => mutate((d) => (d.mindmaps = d.mindmaps.filter((x) => x.id !== map.id)))}
            >
              🗑 delete map
            </button>
          </>
        )}
        <div className="grow" />
        <span className="muted small">
          Right-click any text in a paper or the workspace → “Transfer into graph”. Node colors:
          term / claim / method / paper.
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {map ? (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onConnect={onConnect}
            onNodeDoubleClick={(_, node) => {
              const src = map.nodes.find((n) => n.id === node.id)?.sourceRef;
              if (src?.paperId) openPaper(src.paperId, src.page);
            }}
            fitView
            colorMode="dark"
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={22} />
            <Controls />
          </ReactFlow>
        ) : (
          <div className="viewbody muted">
            No mindmaps yet — select text anywhere and choose “Transfer into graph”.
          </div>
        )}
      </div>
    </>
  );
}
