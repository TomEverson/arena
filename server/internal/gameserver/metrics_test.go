package gameserver

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMetricsReportRoomsPlayersAndTicks(t *testing.T) {
	ticks := NewTickMetrics()
	ticks.Observe(200 * time.Microsecond)
	room := &Room{capacity: 2}
	room.reserve()
	s := &Server{Rooms: &Rooms{rooms: map[string]*Room{"ABCDE": room}}}
	s.snapshotCount.Store(3)

	rec := httptest.NewRecorder()
	s.MetricsHandler(ticks).ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	for _, want := range []string{
		"arena_rooms 1\n", "arena_players 1\n", "arena_snapshots_sent_total 3\n",
		"arena_tick_duration_seconds_count 1\n",
	} {
		if !strings.Contains(rec.Body.String(), want) {
			t.Errorf("metrics are missing %q", want)
		}
	}
}

func TestObservingATickDoesNotAllocate(t *testing.T) {
	ticks := NewTickMetrics()
	if n := testing.AllocsPerRun(1000, func() { ticks.Observe(time.Millisecond) }); n != 0 {
		t.Errorf("Observe allocates %v times", n)
	}
}
