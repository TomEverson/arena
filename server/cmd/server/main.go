// Command server runs the authoritative game server.
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"arena/server/internal/game"
	"arena/server/internal/gameserver"
	"arena/server/internal/level"
	"arena/server/internal/netsim"
	"arena/server/internal/wire"
)

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	latency := flag.Duration("fake-latency", 0, "added one-way latency on every packet, both directions (e.g. 80ms)")
	loss := flag.String("loss", "0%", "random packet loss, both directions (e.g. 3%)")
	levelPath := flag.String("level", "../levels/ffa.json", "level JSON for FFA rooms (relative to the working directory)")
	practiceLevelPath := flag.String("practice-level", "../levels/greybox.json", "level JSON for practice ranges")
	duelLevelPath := flag.String("duel-level", "../levels/yard.json", "level JSON for 1v1 duel rooms")
	noMatch := flag.Bool("no-match", false, "FFA rooms are always live: no waiting, countdown, timer or results")
	countdown := flag.Duration("countdown", time.Duration(game.MatchCountdownSeconds*float64(time.Second)), "countdown before a match")
	length := flag.Duration("match-length", time.Duration(game.MatchLengthSeconds*float64(time.Second)), "length of a match")
	results := flag.Duration("results", time.Duration(game.MatchResultsSeconds*float64(time.Second)), "how long the results show before the next match")
	roomIdle := flag.Duration("room-idle", time.Minute, "how long an empty room is kept")
	wtAddr := flag.String("wt-addr", "", "UDP address for WebTransport, what browsers play over (default: the same port as --addr; \"off\" turns it off)")
	wtCert := flag.String("wt-cert", "", "certificate file (PEM) for WebTransport: the real certificate of the host name players connect to. Without it a self-signed development certificate is made, which browsers accept by its hash")
	wtKey := flag.String("wt-key", "", "private key file (PEM) for --wt-cert")
	allowedOrigins := flag.String("allowed-origins", "", "comma-separated host names the client may be served from besides localhost (e.g. arena.example.com,*.example.com)")
	metricsAddr := flag.String("metrics-addr", "", "listen address for Prometheus metrics at /metrics (e.g. :9090); empty turns them off")
	flag.Parse()

	lossFrac, err := netsim.ParseLoss(*loss)
	if err != nil {
		log.Fatal(err)
	}
	link := netsim.Link{Latency: *latency, Loss: lossFrac}
	if link.Active() {
		log.Printf("fake network: latency=%v loss=%.1f%%", link.Latency, link.Loss*100)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Levels are read once, here: a changed level file takes effect only after a server restart.
	lv, err := level.Load(*levelPath)
	if err != nil {
		log.Fatalf("loading level %q: %v (pass --level=<path>)", *levelPath, err)
	}
	log.Printf("level %s: %d boxes, %d ramps, %d spawns", *levelPath, len(lv.Collision.Boxes), len(lv.Collision.Ramps), len(lv.Spawns))

	cfg := game.DefaultMatchConfig()
	cfg.Enabled = !*noMatch
	cfg.Countdown, cfg.Length, cfg.Results = countdown.Seconds(), length.Seconds(), results.Seconds()
	if cfg.Enabled {
		log.Printf("match: %v countdown, %v long, %v results, %d to %d players", *countdown, *length, *results, cfg.MinPlayers, cfg.Capacity)
	} else {
		log.Printf("no match cycle: FFA rooms are always live")
	}

	practiceLevel := lv
	if *practiceLevelPath != *levelPath {
		if practiceLevel, err = level.Load(*practiceLevelPath); err != nil {
			log.Fatalf("loading practice level %q: %v", *practiceLevelPath, err)
		}
	}
	duelLevel, err := level.Load(*duelLevelPath)
	if err != nil {
		log.Fatalf("loading duel level %q: %v", *duelLevelPath, err)
	}
	duelCfg := cfg // a duel is the same match, for two
	duelCfg.MinPlayers, duelCfg.Capacity = 2, 2
	rangeCfg := cfg // a practice range is always live, with the same room size
	rangeCfg.Enabled = false
	ticks := gameserver.NewTickMetrics()
	rooms := gameserver.NewRooms(ctx, gameserver.RoomsConfig{
		Modes: map[string]gameserver.ModeConfig{
			gameserver.ModeFFA:      {Level: lv, Match: cfg},
			gameserver.ModePractice: {Level: practiceLevel, Match: rangeCfg, Practice: true},
			gameserver.ModeDuel:     {Level: duelLevel, Match: duelCfg},
		},
		EmptyTimeout: *roomIdle,
		ObserveTick:  ticks.Observe,
	})
	srv := &gameserver.Server{
		Rooms:     rooms,
		Codec:     wire.MsgPack{},
		Link:      link,
		LevelName: strings.TrimSuffix(filepath.Base(*levelPath), ".json"),
	}
	for _, host := range strings.Split(*allowedOrigins, ",") {
		if host = strings.TrimSpace(host); host != "" {
			srv.AllowedOrigins = append(srv.AllowedOrigins, host)
		}
	}
	if len(srv.AllowedOrigins) > 0 {
		log.Printf("allowed origins: %s (and localhost)", strings.Join(srv.AllowedOrigins, ", "))
	}
	if *wtAddr != "off" {
		udpAddr := *wtAddr
		if udpAddr == "" {
			udpAddr = *addr
		}
		conn, err := net.ListenPacket("udp", udpAddr)
		if err != nil {
			log.Fatalf("webtransport: listening on udp %s: %v", udpAddr, err)
		}
		var cert tls.Certificate
		selfSigned := *wtCert == ""
		if selfSigned {
			cert, err = gameserver.DevCertificate()
		} else {
			cert, err = tls.LoadX509KeyPair(*wtCert, *wtKey)
		}
		if err != nil {
			log.Fatalf("webtransport certificate: %v", err)
		}
		run := srv.ServeWebTransport(conn, cert, selfSigned)
		log.Printf("webtransport on udp %s (self-signed development certificate: %v)", conn.LocalAddr(), selfSigned)
		go func() {
			if err := run(ctx); err != nil {
				log.Fatalf("webtransport: %v", err)
			}
		}()
	}
	if *metricsAddr != "" {
		metricsSrv := &http.Server{Addr: *metricsAddr, Handler: srv.MetricsHandler(ticks), ReadHeaderTimeout: 5 * time.Second}
		go func() {
			if err := metricsSrv.ListenAndServe(); err != nil {
				log.Fatalf("metrics: %v", err)
			}
		}()
		log.Printf("metrics on %s/metrics", *metricsAddr)
	}
	httpSrv := &http.Server{Addr: *addr, Handler: srv.Handler()}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdownCtx)
	}()

	log.Printf("listening on %s (tick %d Hz, snapshots %d Hz)", *addr, game.TickRate, game.SnapshotRate)
	if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
