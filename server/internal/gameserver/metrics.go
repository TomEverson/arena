package gameserver

import (
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"arena/server/internal/game"
)

// TickMetrics times World.Step across all rooms. It is made before the rooms, which report to it.
type TickMetrics struct{ duration prometheus.Histogram }

// NewTickMetrics makes the tick histogram. A tick has 1/60 s (16.7 ms) to finish in.
func NewTickMetrics() *TickMetrics {
	const budget = 1.0 / game.TickRate
	return &TickMetrics{duration: prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "arena_tick_duration_seconds",
		Help:    "Time one room takes to simulate one tick.",
		Buckets: []float64{0.00001, 0.000025, 0.00005, 0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, budget, 2 * budget},
	})}
}

// Observe records one tick. It does not allocate, so the tick loop may call it.
func (m *TickMetrics) Observe(d time.Duration) { m.duration.Observe(d.Seconds()) }

// MetricsHandler serves Prometheus metrics. It belongs on its own port, away from players.
func (s *Server) MetricsHandler(ticks *TickMetrics) http.Handler {
	reg := prometheus.NewRegistry()
	reg.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		ticks.duration,
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{
			Name: "arena_players", Help: "Connected players, across all rooms.",
		}, func() float64 { return float64(s.Rooms.Players()) }),
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{
			Name: "arena_rooms", Help: "Rooms running, empty ones included until they time out.",
		}, func() float64 { return float64(s.Rooms.Count()) }),
		prometheus.NewCounterFunc(prometheus.CounterOpts{
			Name: "arena_snapshots_sent_total", Help: "World snapshots sent to players.",
		}, func() float64 { return float64(s.snapshotCount.Load()) }),
		prometheus.NewCounterFunc(prometheus.CounterOpts{
			Name: "arena_snapshot_bytes_total", Help: "Encoded size of the snapshots sent.",
		}, func() float64 { return float64(s.snapshotBytes.Load()) }),
	)
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	return mux
}
