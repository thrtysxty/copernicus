import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

const TELEMETRY_URL = "http://127.0.0.1:9001/v1/telemetry/stream";

export interface GovernanceEvent {
  timestamp: string;
  active_persona: string;
  graph_walk: string[];
  tokens_raw: number;
  tokens_trimmed: number;
  cache_prefix_hit: boolean;
  tool_name?: string;
  raw_preview?: string;
  trimmed_preview?: string;
}

type ConnectionStatus = "connecting" | "connected" | "disconnected";

const styles: { [key: string]: React.CSSProperties } = {
  container: {
    fontFamily: "monospace, 'Fira Code', 'SF Mono', monospace",
    fontSize: 13,
    color: "#e2e8f0",
    background: "#0f172a",
    border: "1px solid #334155",
    borderRadius: 8,
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 16,
    minHeight: 400,
    userSelect: "none",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottom: "1px solid #334155",
    paddingBottom: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: 700,
    color: "#f8fafc",
    letterSpacing: 0.5,
  },
  statusBadge: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: "50%",
  },
  metricsRow: {
    display: "flex",
    gap: 12,
    flexWrap: "wrap",
  },
  metricCard: {
    flex: 1,
    minWidth: 150,
    background: "#1e293b",
    border: "1px solid #334155",
    borderRadius: 6,
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  metricLabel: {
    fontSize: 10,
    color: "#94a3b8",
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  metricValue: {
    fontSize: 18,
    fontWeight: 700,
    color: "#f8fafc",
  },
  personaBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    background: "#312e81",
    color: "#c7d2fe",
    padding: "4px 12px",
    borderRadius: 9999,
    fontSize: 12,
    fontWeight: 600,
    border: "1px solid #4338ca",
  },
  cacheIndicator: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "4px 10px",
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
    textTransform: "uppercase",
  },
  cacheHit: {
    background: "#064e3b",
    color: "#6ee7b7",
    border: "1px solid #059669",
  },
  cacheMiss: {
    background: "#7f1d1d",
    color: "#fca5a5",
    border: "1px solid #dc2626",
  },
  graphWalkContainer: {
    background: "#1e293b",
    border: "1px solid #334155",
    borderRadius: 6,
    padding: 12,
  },
  graphWalkTitle: {
    fontSize: 10,
    color: "#94a3b8",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 8,
  },
  graphWalkPath: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
  },
  graphNode: {
    background: "#0f172a",
    border: "1px solid #475569",
    borderRadius: 4,
    padding: "2px 8px",
    fontSize: 11,
    color: "#e2e8f0",
  },
  graphArrow: {
    color: "#64748b",
    fontSize: 12,
  },
  diffViewer: {
    display: "flex",
    gap: 12,
    height: 200,
    overflow: "hidden",
  },
  diffPane: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    background: "#0f172a",
    border: "1px solid #334155",
    borderRadius: 6,
    overflow: "hidden",
  },
  diffHeader: {
    padding: "6px 12px",
    fontSize: 10,
    textTransform: "uppercase",
    letterSpacing: 1,
    fontWeight: 700,
    borderBottom: "1px solid #334155",
  },
  diffHeaderRaw: {
    background: "#1e293b",
    color: "#fca5a5",
  },
  diffHeaderTrimmed: {
    background: "#1e293b",
    color: "#6ee7b7",
  },
  diffContent: {
    flex: 1,
    padding: 12,
    overflowY: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontSize: 12,
    lineHeight: 1.5,
    color: "#cbd5e1",
  },
  emptyState: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    color: "#64748b",
    fontSize: 12,
  },
  eventList: {
    maxHeight: 150,
    overflowY: "auto",
    border: "1px solid #334155",
    borderRadius: 6,
    background: "#1e293b",
  },
  eventItem: {
    padding: "8px 12px",
    borderBottom: "1px solid #334155",
    cursor: "pointer",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    fontSize: 11,
  },
  eventItemActive: {
    background: "#312e81",
    borderLeft: "3px solid #6366f1",
  },
  eventItemInactive: {
    background: "transparent",
    borderLeft: "3px solid transparent",
  },
  eventTime: {
    color: "#94a3b8",
  },
  eventPersona: {
    color: "#c7d2fe",
    fontWeight: 600,
  },
};

const HarnessGovernanceHUD: React.FC = () => {
  const [events, setEvents] = useState<GovernanceEvent[]>([]);
  const [selectedEventIndex, setSelectedEventIndex] = useState<number>(-1);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    setStatus("connecting");

    try {
      const es = new EventSource(TELEMETRY_URL);

      es.onopen = () => {
        setStatus("connected");
      };

      es.onmessage = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data) as GovernanceEvent;
          setEvents((prev) => {
            const next = [...prev, data];
            return next.length > 100 ? next.slice(-100) : next;
          });
          setSelectedEventIndex((prev) => (prev === -1 ? 0 : prev));
        } catch (e) {
          console.error("Failed to parse telemetry event", e);
        }
      };

      es.onerror = () => {
        setStatus("disconnected");
        es.close();
        eventSourceRef.current = null;

        if (reconnectTimeoutRef.current) {
          clearTimeout(reconnectTimeoutRef.current);
        }
        reconnectTimeoutRef.current = setTimeout(() => {
          connect();
        }, 3000);
      };

      eventSourceRef.current = es;
    } catch {
      setStatus("disconnected");
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        connect();
      }, 3000);
    }
  }, []);

  useEffect(() => {
    connect();

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
    };
  }, [connect]);

  const selectedEvent = useMemo(() => {
    if (events.length === 0) return null;
    const idx = selectedEventIndex >= 0 && selectedEventIndex < events.length
      ? selectedEventIndex
      : events.length - 1;
    return events[idx];
  }, [events, selectedEventIndex]);

  const tokenReductionPct = useMemo(() => {
    if (!selectedEvent || selectedEvent.tokens_raw === 0) return 0;
    const reduction = (selectedEvent.tokens_raw - selectedEvent.tokens_trimmed) / selectedEvent.tokens_raw;
    return Math.max(0, Math.min(100, reduction * 100));
  }, [selectedEvent]);

  const statusColor = status === "connected" ? "#10b981" : status === "connecting" ? "#f59e0b" : "#ef4444";
  const statusText = status === "connected" ? "Live" : status === "connecting" ? "Connecting" : "Offline";

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.title}>Copernicus Governance HUD</div>
        <div style={styles.statusBadge}>
          <div style={{ ...styles.statusDot, background: statusColor }} />
          <span style={{ color: statusColor }}>{statusText}</span>
        </div>
      </div>

      {status === "disconnected" && (
        <div style={{ color: "#fca5a5", fontSize: 12, padding: "8px 0" }}>
          Telemetry stream offline. Retrying...
        </div>
      )}

      {selectedEvent ? (
        <>
          <div style={styles.metricsRow}>
            <div style={styles.metricCard}>
              <div style={styles.metricLabel}>Active Persona</div>
              <div style={styles.personaBadge}>
                <span>{selectedEvent.active_persona}</span>
              </div>
            </div>
            <div style={styles.metricCard}>
              <div style={styles.metricLabel}>Token Reduction</div>
              <div style={{ ...styles.metricValue, color: tokenReductionPct > 0 ? "#6ee7b7" : "#94a3b8" }}>
                {tokenReductionPct.toFixed(1)}%
              </div>
              <div style={{ fontSize: 10, color: "#64748b" }}>
                {selectedEvent.tokens_raw} → {selectedEvent.tokens_trimmed}
              </div>
            </div>
            <div style={styles.metricCard}>
              <div style={styles.metricLabel}>Cache Prefix</div>
              <div style={selectedEvent.cache_prefix_hit ? styles.cacheHit : styles.cacheMiss}>
                {selectedEvent.cache_prefix_hit ? "✓ HIT" : "✗ MISS"}
              </div>
            </div>
          </div>

          <div style={styles.graphWalkContainer}>
            <div style={styles.graphWalkTitle}>Persona Graph Walk</div>
            <div style={styles.graphWalkPath}>
              {selectedEvent.graph_walk.length === 0 ? (
                <span style={{ color: "#64748b" }}>No walk data</span>
              ) : (
                selectedEvent.graph_walk.map((node, i) => (
                  <React.Fragment key={`${node}-${i}`}>
                    <span style={styles.graphNode}>{node}</span>
                    {i < selectedEvent.graph_walk.length - 1 && (
                      <span style={styles.graphArrow}>→</span>
                    )}
                  </React.Fragment>
                ))
              )}
            </div>
          </div>

          <div style={styles.diffViewer}>
            <div style={styles.diffPane}>
              <div style={{ ...styles.diffHeader, ...styles.diffHeaderRaw }}>
                Raw Preview {selectedEvent.tool_name ? `(${selectedEvent.tool_name})` : ""}
              </div>
              <div style={styles.diffContent}>
                {selectedEvent.raw_preview || (
                  <div style={styles.emptyState}>No raw preview available</div>
                )}
              </div>
            </div>
            <div style={styles.diffPane}>
              <div style={{ ...styles.diffHeader, ...styles.diffHeaderTrimmed }}>
                Trimmed Preview
              </div>
              <div style={styles.diffContent}>
                {selectedEvent.trimmed_preview || (
                  <div style={styles.emptyState}>No trimmed preview available</div>
                )}
              </div>
            </div>
          </div>

          <div>
            <div style={{ ...styles.graphWalkTitle, marginBottom: 4 }}>
              Event History ({events.length})
            </div>
            <div style={styles.eventList}>
              {events.map((ev, i) => {
                const isActive = i === (selectedEventIndex >= 0 && selectedEventIndex < events.length
                  ? selectedEventIndex
                  : events.length - 1);
                return (
                  <div
                    key={`${ev.timestamp}-${i}`}
                    style={{
                      ...styles.eventItem,
                      ...(isActive ? styles.eventItemActive : styles.eventItemInactive),
                    }}
                    onClick={() => setSelectedEventIndex(i)}
                  >
                    <span style={styles.eventTime}>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                    <span style={styles.eventPersona}>{ev.active_persona}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div style={{ ...styles.emptyState, height: 300 }}>
          {status === "connected" ? "Waiting for first telemetry event..." : "No data available"}
        </div>
      )}
    </div>
  );
};

export default HarnessGovernanceHUD;
